import Foundation

/// Runs a command, streams its output line by line, and appends everything to a log file.
final class ProcessRunner: @unchecked Sendable {
    private let lock = NSLock()
    private var process: Process?

    /// The environment every Python process gets: only what it needs, all paths inside Lantern's
    /// folder, and no stray tokens or virtualenvs from the person's shell.
    static func pythonEnvironment(extra: [String: String] = [:]) -> [String: String] {
        let inherited = ProcessInfo.processInfo.environment
        var env: [String: String] = [
            "PATH": "\(Paths.venv.path)/bin:\(Paths.python.path)/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            "HOME": inherited["HOME"] ?? NSHomeDirectory(),
            "LANG": "en_US.UTF-8",
            "LC_ALL": "en_US.UTF-8",
            "TMPDIR": inherited["TMPDIR"] ?? NSTemporaryDirectory(),
            "PYTHONUNBUFFERED": "1",
            "PYTHONNOUSERSITE": "1",
            "PIP_CACHE_DIR": Paths.pipCache.path,
            "PIP_DISABLE_PIP_VERSION_CHECK": "1",
            "HF_HOME": Paths.hfHome.path,
            "HF_HUB_DISABLE_TELEMETRY": "1",
            "HF_HUB_DISABLE_PROGRESS_BARS": "1",
            "TOKENIZERS_PARALLELISM": "false",
        ]
        if let user = inherited["USER"] { env["USER"] = user }
        // School and office networks: keep proxy, certificate and package-mirror settings.
        for key in ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
                    "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "PIP_INDEX_URL", "PIP_EXTRA_INDEX_URL",
                    "PIP_FIND_LINKS", "PIP_CONSTRAINT", "HF_ENDPOINT"] {
            if let v = inherited[key] { env[key] = v }
        }
        extra.forEach { env[$0] = $1 }
        return env
    }

    @discardableResult
    func run(_ exe: URL, _ args: [String], cwd: URL? = nil, env: [String: String]? = nil,
             log: URL, onLine: @escaping @Sendable (String) -> Void = { _ in }) async throws -> Int32 {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Int32, Error>) in
                let p = Process()
                p.executableURL = exe
                p.arguments = args
                if let cwd { p.currentDirectoryURL = cwd }
                p.environment = env ?? Self.pythonEnvironment()
                let pipe = Pipe()
                p.standardOutput = pipe
                p.standardError = pipe
                p.standardInput = FileHandle.nullDevice
                let logHandle = Self.openLog(log)
                logHandle?.write(Data("\n$ \(exe.lastPathComponent) \(args.joined(separator: " "))\n".utf8))
                let buffer = LineBuffer()
                pipe.fileHandleForReading.readabilityHandler = { h in
                    let chunk = h.availableData
                    guard !chunk.isEmpty else { return }
                    logHandle?.write(chunk)
                    buffer.feed(chunk).forEach(onLine)
                }
                p.terminationHandler = { proc in
                    pipe.fileHandleForReading.readabilityHandler = nil
                    if let rest = try? pipe.fileHandleForReading.readToEnd() { logHandle?.write(rest) }
                    try? logHandle?.close()
                    cont.resume(returning: proc.terminationStatus)
                }
                lock.withLock { process = p }
                do { try p.run() } catch { cont.resume(throwing: error) }
            }
        } onCancel: { self.cancel() }
    }

    func cancel() { lock.withLock { process }?.terminate() }

    static func openLog(_ url: URL) -> FileHandle? {
        Paths.ensure(url.deletingLastPathComponent())
        if !FileManager.default.fileExists(atPath: url.path) {
            FileManager.default.createFile(atPath: url.path, contents: nil)
        }
        let h = FileHandle(forWritingAtPath: url.path)
        h?.seekToEndOfFile()
        return h
    }

    /// Last few lines of a log, for "Show details".
    static func tail(_ url: URL, lines: Int = 12) -> String {
        guard let s = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return s.split(separator: "\n", omittingEmptySubsequences: true).suffix(lines).joined(separator: "\n")
    }
}

/// Splits output on \n and \r, so progress lines arrive as they are printed.
final class LineBuffer: @unchecked Sendable {
    private var data = Data()
    func feed(_ chunk: Data) -> [String] {
        data.append(chunk)
        var lines: [String] = []
        while let i = data.firstIndex(where: { $0 == 10 || $0 == 13 }) {
            let line = String(decoding: data[data.startIndex..<i], as: UTF8.self)
            data.removeSubrange(data.startIndex...i)
            if !line.isEmpty { lines.append(line) }
        }
        return lines
    }
}

enum DiskUsage {
    /// Size of a folder on disk (allocated bytes), walked off the main thread.
    static func size(of url: URL) -> Int64 {
        guard let e = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.totalFileAllocatedSizeKey, .isRegularFileKey]) else { return 0 }
        var total: Int64 = 0
        for case let f as URL in e {
            let v = try? f.resourceValues(forKeys: [.totalFileAllocatedSizeKey, .isRegularFileKey])
            if v?.isRegularFile == true { total += Int64(v?.totalFileAllocatedSize ?? 0) }
        }
        return total
    }
    static func freeBytes(near url: URL) -> Int64 {
        var probe = url
        while !FileManager.default.fileExists(atPath: probe.path) && probe.path != "/" { probe.deleteLastPathComponent() }
        let v = try? probe.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return v?.volumeAvailableCapacityForImportantUsage ?? Int64.max
    }
}
