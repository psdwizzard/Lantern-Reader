import Foundation
import Darwin

/// Starts, watches and stops the local reading server (uvicorn), and restarts it if it crashes.
@MainActor
final class ServerController: ObservableObject {
    enum State: Equatable {
        case stopped        // not started yet (setup not finished)
        case starting       // process up, waiting for /health
        case running        // /health answers
        case external       // something else (e.g. ./run.sh) already serves this port
        case paused         // the person paused it
        case restarting(in: Int)
        case failed(String) // gave up after repeated crashes: "Your lantern has gone out"
    }

    @Published private(set) var state: State = .stopped
    @Published private(set) var health: [String: Any] = [:]
    var isUp: Bool { state == .running || state == .external }
    var cloning: Bool { health["cloning"] as? Bool ?? false }

    private var process: Process?
    private var wantRunning = false
    private var crashes: [Date] = []
    private var healthTask: Task<Void, Never>?
    private var restartTask: Task<Void, Never>?
    /// When an outside server (e.g. the developer's ./run.sh or login item) stopped answering.
    private var externalMissingSince: Date?
    /// How long an outside server may be quiet (restarting, loading its model) before we start our own.
    private let externalGrace: TimeInterval = 90

    /// Screenshots only.
    func previewState(_ s: State, cloning: Bool = false) { state = s; health = ["ok": true, "cloning": cloning] }
    var pid: pid_t? { process?.processIdentifier }

    // MARK: Server files

    /// Copy the bundled server into Lantern's folder when it changed (an app update).
    /// The server writes its voice cache next to app.py, and the app bundle must stay read-only.
    func syncServerCode(state: inout SetupState) {
        let bundled = Paths.bundledServer
        let hash = Hashing.sha256(folder: bundled)
        let installed = Paths.server.appendingPathComponent("app.py")
        if state.serverHash == hash, FileManager.default.fileExists(atPath: installed.path) { return }
        Paths.ensure(Paths.server)
        let files = (try? FileManager.default.contentsOfDirectory(atPath: bundled.path)) ?? []
        for f in files where !f.hasPrefix(".") {
            let dst = Paths.server.appendingPathComponent(f)
            try? FileManager.default.removeItem(at: dst)
            try? FileManager.default.copyItem(at: bundled.appendingPathComponent(f), to: dst)
        }
        state.serverHash = hash
        state.save()
    }

    // MARK: Lifecycle

    func start() {
        wantRunning = true
        restartTask?.cancel()
        guard process == nil else { return }
        killOrphan()
        state = .starting
        Task {
            // Someone else (a developer's ./run.sh or login item) may already serve this port,
            // or be starting up on it. Don't fight it: use it.
            if process == nil, await fetchHealth() != nil || Self.portInUse() {
                useExternal()
                return
            }
            spawn()
        }
    }

    func stop(paused: Bool = false) {
        wantRunning = false
        restartTask?.cancel()
        healthTask?.cancel()
        if let p = process {
            process = nil
            p.terminationHandler = nil
            p.terminate()
            p.waitUntilExitWithTimeout(4)
            if p.isRunning { kill(p.processIdentifier, SIGKILL) }
        }
        try? FileManager.default.removeItem(at: Paths.pidFile)
        state = paused ? .paused : .stopped
    }

    func restart() {
        stop()
        crashes.removeAll()
        start()
    }

    /// "Light it again": clear the crash history and try once more.
    func relight() {
        crashes.removeAll()
        start()
    }

    private func spawn() {
        let p = Process()
        p.executableURL = Paths.venvPython
        p.arguments = ["-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", "\(Config.port)",
                       "--log-level", "warning"]
        p.currentDirectoryURL = Paths.server
        p.environment = ProcessRunner.pythonEnvironment(extra: [
            "VOICES_DIR": Paths.voices.path,
            "HOST": "127.0.0.1",
            "PORT": "\(Config.port)",
            "PREPARE_VOICES": "1",
        ])
        Paths.ensure(Paths.voices, Paths.logs)
        rotateLog()
        let log = ProcessRunner.openLog(Paths.serverLog)
        log?.write(Data("\n=== Lantern server starting \(Date()) on port \(Config.port) ===\n".utf8))
        p.standardOutput = log
        p.standardError = log
        p.standardInput = FileHandle.nullDevice
        p.terminationHandler = { [weak self] proc in
            let status = proc.terminationStatus
            Task { @MainActor in self?.handleExit(proc, status: status) }
        }
        do {
            try p.run()
            process = p
            try? "\(p.processIdentifier)".write(to: Paths.pidFile, atomically: true, encoding: .utf8)
            state = .starting
            pollHealth()
        } catch {
            state = .failed("We couldn't start the reading engine. Try Light it again, or run setup again from Settings.")
        }
    }

    private func handleExit(_ proc: Process, status: Int32) {
        guard proc === process else { return }
        process = nil
        healthTask?.cancel()
        try? FileManager.default.removeItem(at: Paths.pidFile)
        guard wantRunning else { return }
        // Lost a race for the port to another Lantern server: that's not a crash. Use that one.
        if Self.portInUse() {
            useExternal()
            return
        }
        // Crashed. Back off 2, 4, 8, 16, 32 s; after 5 crashes in 10 minutes, stop and say so.
        let now = Date()
        crashes = crashes.filter { now.timeIntervalSince($0) < 600 } + [now]
        if crashes.count > 5 {
            state = .failed("Your lantern has gone out")
            return
        }
        let delay = min(60, 1 << crashes.count)
        state = .restarting(in: delay)
        restartTask = Task {
            try? await Task.sleep(nanoseconds: UInt64(delay) * 1_000_000_000)
            guard !Task.isCancelled, wantRunning else { return }
            spawn()
        }
    }

    /// If Lantern itself crashed earlier, its server may still be running. Stop it first.
    private func killOrphan() {
        guard let s = try? String(contentsOf: Paths.pidFile, encoding: .utf8),
              let pid = pid_t(s.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 0 else { return }
        if kill(pid, 0) == 0 && Self.commandLine(of: pid).contains(Paths.venv.path) {
            kill(pid, SIGTERM)
            for _ in 0..<30 where kill(pid, 0) == 0 { usleep(100_000) }
            if kill(pid, 0) == 0 { kill(pid, SIGKILL) }
        }
        try? FileManager.default.removeItem(at: Paths.pidFile)
    }

    private static func commandLine(of pid: pid_t) -> String {
        var size = 0
        var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
        guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > 0 else { return "" }
        var buf = [CChar](repeating: 0, count: size)
        guard sysctl(&mib, 3, &buf, &size, nil, 0) == 0 else { return "" }
        return String(decoding: buf.prefix(size).map { UInt8(bitPattern: $0 == 0 ? 32 : $0) }, as: UTF8.self)
    }

    private func rotateLog() {
        let size = (try? FileManager.default.attributesOfItem(atPath: Paths.serverLog.path)[.size] as? Int) ?? 0
        if size > 5_000_000 {
            let old = Paths.logs.appendingPathComponent("server.old.log")
            try? FileManager.default.removeItem(at: old)
            try? FileManager.default.moveItem(at: Paths.serverLog, to: old)
        }
    }

    // MARK: Health

    private func pollHealth() {
        healthTask?.cancel()
        healthTask = Task {
            while !Task.isCancelled {
                if let h = await fetchHealth() {
                    health = h
                    externalMissingSince = nil
                    if state == .starting { crashes.removeAll() }
                    if state != .external { state = .running }
                } else if state == .running {
                    state = .starting
                } else if state == .external {
                    // The other server is quiet. It may only be restarting or loading its model,
                    // so wait while it holds the port, and start our own only after a grace period.
                    let since = externalMissingSince ?? Date()
                    externalMissingSince = since
                    if !Self.portInUse(), Date().timeIntervalSince(since) > externalGrace {
                        externalMissingSince = nil
                        state = .stopped
                        if wantRunning { spawn() }
                        return
                    }
                }
                try? await Task.sleep(nanoseconds: (state == .starting ? 1 : 5) * 1_000_000_000)
            }
        }
    }

    private func useExternal() {
        externalMissingSince = nil
        state = .external
        pollHealth()
    }

    /// True when something is listening on Lantern's port (even if it isn't answering yet).
    nonisolated static func portInUse() -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(Config.port)).bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        return result == 0
    }

    func fetchHealth() async -> [String: Any]? {
        var req = URLRequest(url: Config.serverURL.appendingPathComponent("health"), timeoutInterval: 2)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              obj["ok"] as? Bool == true else { return nil }
        return obj
    }

    /// During setup: two crashes in a row means something is wrong, not a hiccup.
    var hasFailed: Bool {
        if case .failed = state { return true }
        return crashes.count >= 2
    }

    /// Waits until the server answers, or until it fails for good. Returns true when it is up.
    func waitUntilUp(timeout: TimeInterval) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if isUp { return true }
            if case .failed = state { return false }
            if crashes.count >= 2 { return false }   // during setup, two crashes means something is wrong
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        return isUp
    }

    // MARK: API helpers used by the app

    func languages() async -> [[String: Any]] {
        var c = URLComponents(url: Config.serverURL.appendingPathComponent("languages"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "source", value: "en")]
        guard let (data, _) = try? await URLSession.shared.data(from: c.url!),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return arr
    }

    func prepareLanguage(_ code: String) async {
        var req = URLRequest(url: Config.serverURL.appendingPathComponent("languages/\(code)/prepare"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("1", forHTTPHeaderField: "X-Lantern")   // the server rejects writes without it
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["source": "en"])
        _ = try? await URLSession.shared.data(for: req)
    }
}

extension Process {
    func waitUntilExitWithTimeout(_ seconds: TimeInterval) {
        let deadline = Date().addingTimeInterval(seconds)
        while isRunning && Date() < deadline { usleep(50_000) }
    }
}
