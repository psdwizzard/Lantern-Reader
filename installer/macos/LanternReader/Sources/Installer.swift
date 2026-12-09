import Foundation

/// A problem told in plain English, with the one thing to do about it.
struct SetupProblem: Error, Equatable {
    var title: String
    var message: String
    var details: String = ""

    static let offline = SetupProblem(
        title: "We couldn't reach the internet",
        message: "Check that your Mac is online, then press Try again. Lantern picks up where it left off.")
    static func disk(needGB: Int) -> SetupProblem {
        SetupProblem(title: "Your Mac is nearly full",
                     message: "Lantern needs about \(needGB) GB of free space. Free up some room, then press Try again.")
    }
    static let intel = SetupProblem(
        title: "This Mac can't run Lantern yet",
        message: "Lantern's voice engine needs a Mac with Apple silicon (M1 or newer). We're sorry.")
}

/// First-run setup: a private Python, the reading engine, and the English voice.
/// Each step checks what is already on disk, so "Try again" resumes rather than restarts.
@MainActor
final class Installer: ObservableObject {
    enum Step: Int, CaseIterable, Identifiable {
        case python, engine, voice, light
        var id: Int { rawValue }
        var title: String {
            switch self {
            case .python: "Getting a private copy of Python"
            case .engine: "Downloading the reading engine"
            case .voice: "Downloading the English voice"
            case .light: "Lighting the lantern"
            }
        }
        /// Rough download size, for the progress bar and the time estimate (measured 2026-12-10).
        var downloadMB: Double {
            switch self {
            case .python: 22
            case .engine: Installer.engineMB
            case .voice: Installer.voiceMB
            case .light: 0
            }
        }
        /// Seconds of work that isn't downloading (unpacking, installing, loading).
        var workSeconds: Double {
            switch self {
            case .python: 8
            case .engine: 45
            case .voice: 15
            case .light: 10
            }
        }
    }
    nonisolated static let engineMB: Double = 210   // 58 wheels, torch 139 MB of it (PyPI, 2026-12-10)
    nonisolated static let voiceMB: Double = 230    // English model 219 MB + first starter voice; the rest follow in the background

    @Published private(set) var current: Step?
    @Published private(set) var completed: Set<Step> = []
    @Published private(set) var detail = ""
    @Published private(set) var fraction: Double = 0
    @Published private(set) var eta = "About 5 minutes"
    @Published var problem: SetupProblem?
    @Published private(set) var finished = false
    @Published private(set) var running = false
    /// Under ~0.3 MB/s the honest estimate is long; the screen says so kindly.
    @Published private(set) var slowConnection = false

    private let runner = ProcessRunner()
    private var stepFraction: Double = 0
    private var startedAt = Date()
    private var downloadedBytes: Double = 0
    private var downloadStart: Date?

    /// Screenshots and tests: show a state without doing any work.
    var isPreview = false
    func preview(current: Step?, completed: Set<Step>, detail: String, fraction: Double, eta: String,
                 problem: SetupProblem? = nil, finished: Bool = false) {
        isPreview = true
        self.current = current; self.completed = completed; self.detail = detail
        self.fraction = fraction; self.eta = eta; self.problem = problem; self.finished = finished
    }

    var totalMB: Double { Step.allCases.reduce(0) { $0 + $1.downloadMB } }

    func run(server: ServerController, state: SetupState) async -> Bool {
        guard !running, !isPreview else { return false }
        running = true; problem = nil; startedAt = Date()
        defer { running = false }
        var st = state
        Paths.ensure(Paths.home, Paths.logs, Paths.downloads, Paths.pipCache, Paths.hfHome, Paths.voices)
        log("=== Setup started \(Date()) (Lantern \(Config.version), \(Self.arch)) ===")
        do {
            guard Self.arch == "arm64" else { throw SetupProblem.intel }
            let needGB = st.requirementsHash == nil ? 3 : 1
            if DiskUsage.freeBytes(near: Paths.home) < Int64(needGB) * 1_000_000_000 { throw SetupProblem.disk(needGB: needGB) }

            try await step(.python) { try await self.installPython(&st) }
            try await step(.engine) { try await self.installEngine(&st) }
            try await step(.voice) { try await self.startServer(server, &st) }
            try await step(.light) { try await self.checkVoice(server) }
            st.setupSeconds = Date().timeIntervalSince(startedAt)
            st.save()
            log("=== Setup finished in \(Int(Date().timeIntervalSince(startedAt))) s ===")
            fraction = 1; finished = true; current = nil
            // Downloads and pip's cache did their job; don't leave ~200 MB behind.
            try? FileManager.default.removeItem(at: Paths.downloads)
            try? FileManager.default.removeItem(at: Paths.pipCache)
            return true
        } catch let p as SetupProblem {
            problem = p
        } catch is CancellationError {
            problem = SetupProblem(title: "Setup paused", message: "Press Try again to carry on.")
        } catch {
            problem = Self.explain(error, during: current)
        }
        log("!!! \(problem?.title ?? ""): \(problem?.message ?? "") \(problem?.details ?? "")")
        return false
    }

    static var arch: String {
        var sysinfo = utsname(); uname(&sysinfo)
        let machine = withUnsafeBytes(of: &sysinfo.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        // A universal app running under Rosetta still reports x86_64; ask the kernel about the CPU.
        var translated: Int32 = 0; var size = MemoryLayout<Int32>.size
        if sysctlbyname("sysctl.proc_translated", &translated, &size, nil, 0) == 0, translated == 1 { return "arm64" }
        return machine
    }

    private func step(_ s: Step, _ work: () async throws -> Void) async throws {
        current = s; stepFraction = 0; detail = ""
        updateProgress()
        try await work()
        completed.insert(s); stepFraction = 0
        updateProgress()
    }

    // MARK: Steps

    private func installPython(_ st: inout SetupState) async throws {
        if Paths.devPython != nil { detail = "Using the developer's Python (LANTERN_DEV_PYTHON)"; return }
        if st.pythonVersion == Config.pbsPython, FileManager.default.isExecutableFile(atPath: Paths.pythonExe.path) {
            detail = "Already here"; return
        }
        guard let asset = Config.pbsAssets[Self.arch] else { throw SetupProblem.intel }
        let archive = Paths.downloads.appendingPathComponent(asset.file)
        if Hashing.sha256(file: archive) != asset.sha256 {
            detail = "Python \(Config.pbsPython)"
            try await download(Config.pbsURL(asset.file), to: archive, weight: 0.85)
            guard Hashing.sha256(file: archive) == asset.sha256 else {
                try? FileManager.default.removeItem(at: archive)
                throw SetupProblem(title: "The download didn't arrive in one piece",
                                   message: "Press Try again and we'll fetch it again.")
            }
        }
        detail = "Unpacking"
        let tmp = Paths.home.appendingPathComponent(".python-unpack")
        try? FileManager.default.removeItem(at: tmp)
        Paths.ensure(tmp)
        let code = try await runner.run(URL(fileURLWithPath: "/usr/bin/tar"), ["-xzf", archive.path, "-C", tmp.path], log: Paths.setupLog)
        guard code == 0 else { throw SetupProblem(title: "We couldn't unpack Python", message: "Press Try again.", details: ProcessRunner.tail(Paths.setupLog)) }
        try? FileManager.default.removeItem(at: Paths.python)
        try? FileManager.default.removeItem(at: Paths.venv)   // a venv is tied to the Python it was made from
        try FileManager.default.moveItem(at: tmp.appendingPathComponent("python"), to: Paths.python)
        try? FileManager.default.removeItem(at: tmp)
        st.pythonVersion = Config.pbsPython
        st.requirementsHash = nil
        st.save()
    }

    private func installEngine(_ st: inout SetupState) async throws {
        let reqs = Paths.bundledServer.appendingPathComponent("requirements.txt")
        let hash = Hashing.sha256(file: reqs)
        if st.requirementsHash == hash, FileManager.default.isExecutableFile(atPath: Paths.venvPython.path) {
            detail = "Already here"; return
        }
        if !FileManager.default.isExecutableFile(atPath: Paths.venvPython.path) {
            detail = "Making a private space for it"
            let code = try await runner.run(Paths.devPython ?? Paths.pythonExe, ["-m", "venv", "--clear", Paths.venv.path], log: Paths.setupLog)
            guard code == 0 else { throw SetupProblem(title: "We couldn't set up Python", message: "Press Try again.", details: ProcessRunner.tail(Paths.setupLog)) }
        }
        try await pip(["install", "--upgrade", "pip"], weight: 0.02)
        // macOS wheels of torch on PyPI are already CPU builds (no CUDA), which is what Pocket TTS
        // wants (it runs faster on the CPU than on Apple's GPU). No extra index needed.
        try await pip(["install", "--progress-bar", "raw", "-r", reqs.path], weight: 0.95)
        st.requirementsHash = hash
        st.save()
    }

    private func startServer(_ server: ServerController, _ st: inout SetupState) async throws {
        server.syncServerCode(state: &st)
        detail = "About \(Int(Self.voiceMB)) MB, only this once"
        let before = Double(DiskUsage.size(of: Paths.hfHome))
        server.start()
        // The server downloads the English voice model as it starts. Watch the folder grow.
        let watcher = Task {
            while !Task.isCancelled {
                let now = Double(await Task.detached { DiskUsage.size(of: Paths.hfHome) }.value)
                self.noteDownloaded(bytes: now - before, ofMB: Self.voiceMB, weight: 0.9)
                try? await Task.sleep(nanoseconds: 700_000_000)
            }
        }
        defer { watcher.cancel() }
        // No fixed time limit: a slow connection is fine while bytes keep arriving.
        // Give up only if the server crashes or nothing downloads for 5 minutes.
        var lastSize = before, lastGrowth = Date(), ok = false
        while !Task.isCancelled {
            if await server.waitUntilUp(timeout: 3) { ok = true; break }
            if server.hasFailed { break }
            let size = Double(await Task.detached { DiskUsage.size(of: Paths.hfHome) }.value)
            if size > lastSize + 100_000 { lastSize = size; lastGrowth = Date() }
            if Date().timeIntervalSince(lastGrowth) > 300 { break }
        }
        guard ok else {
            server.stop()
            throw SetupProblem(title: "The reading engine didn't start",
                               message: "This is usually a dropped connection while downloading the voice. Press Try again.",
                               details: ProcessRunner.tail(Paths.serverLog))
        }
    }

    private func checkVoice(_ server: ServerController) async throws {
        detail = "Saying hello"
        stepFraction = 0.3; updateProgress()
        var req = URLRequest(url: Config.serverURL.appendingPathComponent("tts_to_audio/"), timeoutInterval: 120)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("1", forHTTPHeaderField: "X-Lantern")   // the server rejects writes without it
        req.httpBody = try JSONSerialization.data(withJSONObject: ["text": "Hello. Lantern is ready to read.",
                                                                   "speaker_wav": "starter-alba", "language": "en"])
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200, data.count > 1000 else {
            throw SetupProblem(title: "Lantern couldn't speak yet", message: "Press Try again.",
                               details: String(decoding: data.prefix(400), as: UTF8.self))
        }
        log("Voice check: \(data.count) bytes of audio")
        HelloAudio.shared.data = data
    }

    // MARK: Helpers

    private func pip(_ args: [String], weight: Double) async throws {
        var lastPackage = ""
        let base = stepFraction
        var fileDone: Double = 0, fileCurrent: Double = 0
        let code = try await runner.run(Paths.venvPython, ["-m", "pip"] + args, log: Paths.setupLog) { line in
            Task { @MainActor in
                if line.hasPrefix("Collecting ") {
                    lastPackage = String(line.dropFirst(11)).components(separatedBy: CharacterSet(charactersIn: "<>=!~ ;[(")).first ?? ""
                    self.detail = "Getting \(lastPackage)"
                } else if line.hasPrefix("Progress "), args.contains("-r") {
                    // pip --progress-bar raw: "Progress <done> of <total>"
                    let n = line.split(separator: " ")
                    if n.count >= 4, let done = Double(n[1]), let total = Double(n[3]) {
                        if done < fileCurrent { fileDone += fileCurrent }  // next file started
                        fileCurrent = done
                        self.noteDownloaded(bytes: fileDone + fileCurrent, ofMB: Self.engineMB, weight: weight * 0.85, base: base)
                        if total > 5_000_000 { self.detail = "Getting \(lastPackage) · \(Format.bytes(Int64(done))) of \(Format.bytes(Int64(total)))" }
                    }
                } else if line.hasPrefix("Installing collected packages") {
                    self.detail = "Putting it all together"
                    self.stepFraction = max(self.stepFraction, base + weight * 0.88); self.updateProgress()
                }
            }
        }
        guard code == 0 else {
            let tail = ProcessRunner.tail(Paths.setupLog, lines: 20)
            if tail.contains("NewConnectionError") || tail.contains("Temporary failure") || tail.contains("nodename nor servname") || tail.contains("Network is unreachable") {
                throw SetupProblem(title: SetupProblem.offline.title, message: SetupProblem.offline.message, details: tail)
            }
            if tail.contains("No space left") { throw SetupProblem.disk(needGB: 3) }
            throw SetupProblem(title: "Something went wrong while downloading the reading engine",
                               message: "Press Try again. Lantern picks up where it left off.", details: tail)
        }
        stepFraction = base + weight; updateProgress()
    }

    private func download(_ url: URL, to dest: URL, weight: Double) async throws {
        let base = stepFraction
        let mb = current?.downloadMB ?? 1
        let label = detail
        let delegate = DownloadDelegate { [weak self] written, total in
            Task { @MainActor in
                guard let self else { return }
                self.noteDownloaded(bytes: Double(written), ofMB: mb, weight: weight, base: base)
                if total > 0 { self.detail = "\(label) · \(Format.bytes(written)) of \(Format.bytes(total))" }
            }
        }
        // Slow or flaky connections: keep what arrived and resume from there on Try again.
        let resumeFile = dest.appendingPathExtension("resume")
        let tmp: URL, resp: URLResponse
        do {
            if let rd = try? Data(contentsOf: resumeFile),
               let r = try? await URLSession.shared.download(resumeFrom: rd, delegate: delegate) {
                (tmp, resp) = r
            } else {
                (tmp, resp) = try await URLSession.shared.download(from: url, delegate: delegate)
            }
            try? FileManager.default.removeItem(at: resumeFile)
        } catch let e as URLError {
            if let rd = e.downloadTaskResumeData { try? rd.write(to: resumeFile) }
            throw e
        }
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else {
            throw SetupProblem(title: "We couldn't download Python", message: "The download server didn't answer. Press Try again in a minute.")
        }
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: tmp, to: dest)
    }

    private var stepDownloadBytes: Double = 0
    private func noteDownloaded(bytes: Double, ofMB mb: Double, weight: Double, base: Double = 0) {
        if downloadStart == nil, bytes > 0 { downloadStart = Date() }
        let delta = max(0, bytes - stepDownloadBytes)
        stepDownloadBytes = bytes
        downloadedBytes += delta
        stepFraction = max(stepFraction, base + weight * min(0.99, bytes / (mb * 1_000_000)))
        updateProgress()
    }

    private func updateProgress() {
        // Weight each step by its expected time at a typical 4 MB/s, so the bar moves evenly.
        let assumedRate = 4.0
        func cost(_ s: Step) -> Double { s.downloadMB / assumedRate + s.workSeconds }
        let total = Step.allCases.reduce(0) { $0 + cost($1) }
        var done = completed.reduce(0) { $0 + cost($1) }
        if let c = current, !completed.contains(c) { done += cost(c) * stepFraction }
        fraction = max(fraction, min(1, done / total))
        if current == nil || stepFraction == 0 { stepDownloadBytes = 0 }

        // Time left from the measured download speed once we have one.
        var rate = assumedRate * 1_000_000
        if let t0 = downloadStart, Date().timeIntervalSince(t0) > 4, downloadedBytes > 20_000 {
            rate = max(5_000, downloadedBytes / Date().timeIntervalSince(t0))
        }
        slowConnection = rate < 300_000
        var remaining = 0.0
        for s in Step.allCases where !completed.contains(s) {
            let part = s == current ? (1 - stepFraction) : 1
            remaining += part * (s.downloadMB * 1_000_000 / rate + s.workSeconds)
        }
        eta = Format.minutes(remaining)
    }

    private func log(_ s: String) {
        let h = ProcessRunner.openLog(Paths.setupLog)
        h?.write(Data((s + "\n").utf8)); try? h?.close()
    }

    static func explain(_ error: Error, during step: Step?) -> SetupProblem {
        if let u = error as? URLError {
            switch u.code {
            case .notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost,
                 .timedOut, .dnsLookupFailed, .internationalRoamingOff, .dataNotAllowed:
                return .offline
            default: break
            }
        }
        let what = step?.title.lowercased() ?? "setting up"
        return SetupProblem(title: "Something went wrong while \(what)",
                            message: "Press Try again. Lantern picks up where it left off.",
                            details: error.localizedDescription)
    }
}

private final class DownloadDelegate: NSObject, URLSessionDownloadDelegate {
    let progress: (Int64, Int64) -> Void
    init(progress: @escaping (Int64, Int64) -> Void) { self.progress = progress }
    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didWriteData _: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        progress(totalBytesWritten, totalBytesExpectedToWrite)
    }
    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {}
}

/// The "Hello. Lantern is ready to read." clip from the setup check, played on the Done screen.
final class HelloAudio { static let shared = HelloAudio(); var data: Data? }
