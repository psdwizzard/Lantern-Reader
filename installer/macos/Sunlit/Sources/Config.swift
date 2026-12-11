import Foundation

/// Everything that changes per build or per machine lives here, so placeholders are easy to find.
enum Config {
    static let appName = "Sunlit"
    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
    }

    // MARK: Server
    /// The extension's Direct mode always talks to 8020. `SUNLIT_PORT` overrides it for testing only.
    static var port: Int { Int(ProcessInfo.processInfo.environment["SUNLIT_PORT"] ?? "") ?? 8020 }
    static var serverURL: URL { URL(string: "http://127.0.0.1:\(port)")! }

    // MARK: Python runtime (python-build-standalone, Astral). Pinned + checksummed.
    // To bump: pick a release at https://github.com/astral-sh/python-build-standalone/releases,
    // copy the two install_only asset names and their sha256 digests.
    static let pbsRelease = "20261208"
    static let pbsPython = "3.12.16"
    static let pbsAssets: [String: (file: String, sha256: String, mb: Int)] = [
        "arm64": ("cpython-3.12.16+20261208-aarch64-apple-darwin-install_only.tar.gz",
                  "2489be68bae32f9537f3eea1942f975db9dde5d7b75da35e94adca97657e3c90", 22),
        "x86_64": ("cpython-3.12.16+20261208-x86_64-apple-darwin-install_only.tar.gz",
                   "dcac14758f65167cd67741ac7e1ee0b4b280970fed327a4ee79f66e372ff90c0", 22),
    ]
    static func pbsURL(_ file: String) -> URL {
        URL(string: "https://github.com/astral-sh/python-build-standalone/releases/download/\(pbsRelease)/\(file)")!
    }

    // MARK: Website, store, extension (placeholders until launch)
    // TODO(founder): set the real website once it is hosted.
    static let websiteBase = URL(string: "https://lanternreader.net")!
    static var faqHuggingFace: URL { URL(string: websiteBase.absoluteString + "/faq.html#hugging-face")! }
    static var installExtensionPage: URL { URL(string: websiteBase.absoluteString + "/#install")! }
    // TODO(founder): the Chrome Web Store listing URL once the extension is published.
    static let chromeWebStore = URL(string: "https://chromewebstore.google.com/detail/sunlit-reader/EXTENSION_ID_TODO")!
    // TODO(founder): the published extension id (from the Web Store). Used to detect the extension
    // and open its Voice Library page directly.
    static let extensionID = "EXTENSION_ID_TODO"

    // MARK: Hugging Face
    static let hfModelRepo = "kyutai/pocket-tts"
    static let hfSignUp = URL(string: "https://huggingface.co/join")!
    static let hfModelPage = URL(string: "https://huggingface.co/kyutai/pocket-tts")!
    static let hfTokenPage = URL(string: "https://huggingface.co/settings/tokens/new?tokenType=read&description=Sunlit%20Reader")!
    /// A small gated file: 200/302 with access, 401/403 without.
    static let hfGatedProbe = URL(string: "https://huggingface.co/kyutai/pocket-tts/resolve/main/languages/english/tokenizer.model")!
    /// Set at build time (`HF_OAUTH_CLIENT_ID=... ./build.sh`), stored in Info.plist. Empty = paste-a-token flow.
    // TODO(founder): register a public OAuth app on huggingface.co (Settings → Connected apps → Developer
    // applications), enable the device flow, scopes: openid profile read-repos gated-repos.
    static var hfOAuthClientID: String {
        let v = ProcessInfo.processInfo.environment["HF_OAUTH_CLIENT_ID"]
            ?? (Bundle.main.object(forInfoDictionaryKey: "LRHFOAuthClientID") as? String) ?? ""
        return v.trimmingCharacters(in: .whitespaces)
    }
}

/// One place for every folder Sunlit touches. Uninstall = delete `home` + the app.
enum Paths {
    static var home: URL = {
        if let o = ProcessInfo.processInfo.environment["SUNLIT_HOME"], !o.isEmpty {
            return URL(fileURLWithPath: (o as NSString).expandingTildeInPath, isDirectory: true)
        }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Sunlit", isDirectory: true)
    }()
    /// Keep the installed engine and voices when an existing user gets the renamed app.
    static func migrateLegacyHome() {
        if ProcessInfo.processInfo.environment["SUNLIT_HOME"] != nil { return }
        let old = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Lantern Reader", isDirectory: true)
        let fm = FileManager.default
        guard fm.fileExists(atPath: old.path), !fm.fileExists(atPath: home.path) else { return }
        do {
            try fm.moveItem(at: old, to: home)
        } catch {
            NSLog("Sunlit: could not move existing files: \(error.localizedDescription)")
            home = old // Use the existing install if the move fails.
        }
    }
    static var python: URL { home.appendingPathComponent("python") }
    static var pythonExe: URL { python.appendingPathComponent("bin/python3") }
    /// Developer testing only: build the venv from this interpreter instead of downloading
    /// python-build-standalone (e.g. on a connection too slow to test the download).
    static var devPython: URL? {
        ProcessInfo.processInfo.environment["SUNLIT_DEV_PYTHON"].map { URL(fileURLWithPath: $0) }
    }
    static var venv: URL { home.appendingPathComponent("venv") }
    static var venvPython: URL { venv.appendingPathComponent("bin/python") }
    static var pipCache: URL { home.appendingPathComponent("cache/pip") }
    static var downloads: URL { home.appendingPathComponent("cache/downloads") }
    static var hfHome: URL { home.appendingPathComponent("huggingface") }
    static var hfToken: URL { hfHome.appendingPathComponent("token") }
    static var voices: URL { home.appendingPathComponent("voices") }
    static var logs: URL { home.appendingPathComponent("logs") }
    static var serverLog: URL { logs.appendingPathComponent("server.log") }
    static var setupLog: URL { logs.appendingPathComponent("setup.log") }
    /// A writable copy of the bundled server (the server writes `.voice_cache/` next to app.py).
    static var server: URL { home.appendingPathComponent("server") }
    static var state: URL { home.appendingPathComponent("setup-state.json") }
    static var pidFile: URL { home.appendingPathComponent("server.pid") }
    static var bundledServer: URL { Bundle.main.resourceURL!.appendingPathComponent("server") }

    static func ensure(_ urls: URL...) {
        for u in urls { try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true) }
    }
}
