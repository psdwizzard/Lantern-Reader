import SwiftUI
import AppKit
import AVFoundation
import ServiceManagement

/// The app's shared state: setup progress, the server, Hugging Face, languages, login item.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    @Published var state = SetupState.load()
    let server = ServerController()
    let installer = Installer()
    @Published var languageStatus: [String: LanguageInfo] = [:]
    @Published var updatingEngine = false

    struct LanguageInfo { var installed: Bool; var downloading: Bool; var downloadMB: Int }

    var setupComplete: Bool { state.setupComplete }

    // MARK: Launch

    func launch() {
        if state.setupComplete {
            server.syncServerCode(state: &state)
            server.start()
            refreshEngineIfNeeded()
        }
    }

    /// App update: the bundled requirements changed since the last setup → re-run pip quietly,
    /// then restart the server on the new code.
    func refreshEngineIfNeeded() {
        let reqs = Paths.bundledServer.appendingPathComponent("requirements.txt")
        guard state.setupComplete, Hashing.sha256(file: reqs) != state.requirementsHash, !updatingEngine else { return }
        updatingEngine = true
        Task {
            let runner = ProcessRunner()
            let code = try? await runner.run(Paths.venvPython, ["-m", "pip", "install", "-r", reqs.path], log: Paths.setupLog)
            if code == 0 {
                state.requirementsHash = Hashing.sha256(file: reqs)
                state.save()
                server.restart()
            }
            updatingEngine = false
        }
    }

    func finishSetup(startAtLogin: Bool) {
        state.setupComplete = true
        state.save()
        if startAtLogin { setStartAtLogin(true) }
        // Hugging Face was connected during setup: the server only looks for the
        // voice-copying model when it starts, so restart it once.
        if state.huggingFace == .connected && !server.cloning { server.restart() }
        downloadChosenLanguages()
    }

    // MARK: Languages (opt-in only: nothing downloads without a yes)

    func refreshLanguages() async {
        guard server.isUp else { return }
        var out: [String: LanguageInfo] = [:]
        for l in await server.languages() {
            guard let code = l["code"] as? String else { continue }
            out[code] = LanguageInfo(installed: l["installed"] as? Bool ?? false,
                                     downloading: l["downloading"] as? Bool ?? false,
                                     downloadMB: l["download_mb"] as? Int ?? 0)
        }
        languageStatus = out
    }

    /// Download what the person ticked. Called after setup and from the Languages window.
    func downloadChosenLanguages() {
        let wanted = state.languages.filter { $0 != "en" }
        guard !wanted.isEmpty else { return }
        Task {
            guard await server.waitUntilUp(timeout: 600) else { return }
            await refreshLanguages()
            for code in wanted where languageStatus[code]?.installed != true {
                await server.prepareLanguage(code)
            }
            // Keep the status fresh while downloads run.
            for _ in 0..<720 {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                await refreshLanguages()
                if !languageStatus.values.contains(where: { $0.downloading }) { break }
            }
        }
    }

    func addLanguages(_ codes: Set<String>) {
        state.languages = Array(Set(state.languages).union(codes)).sorted()
        state.save()
        downloadChosenLanguages()
    }

    // MARK: Hugging Face

    func connectedHuggingFace() {
        state.huggingFace = .connected
        state.save()
        // The server checks for the voice-copying model when it starts.
        if setupComplete { server.restart() }
    }

    // MARK: Start at login

    var startsAtLogin: Bool { SMAppService.mainApp.status == .enabled }

    @discardableResult
    func setStartAtLogin(_ on: Bool) -> Bool {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            objectWillChange.send()
            if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            return true
        } catch {
            NSLog("Lantern: login item change failed: \(error.localizedDescription)")
            return false
        }
    }

    // MARK: Chrome extension

    /// TODO(founder): fill Config.extensionID once the extension is on the Web Store.
    var extensionInstalled: Bool {
        guard Config.extensionID != "EXTENSION_ID_TODO" else { return false }
        let chrome = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Google/Chrome")
        let profiles = (try? FileManager.default.contentsOfDirectory(atPath: chrome.path)) ?? []
        return profiles.contains { FileManager.default.fileExists(atPath: chrome.appendingPathComponent("\($0)/Extensions/\(Config.extensionID)").path) }
    }

    func openVoiceLibrary() {
        if extensionInstalled, let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome"),
           let url = URL(string: "chrome-extension://\(Config.extensionID)/library.html") {
            NSWorkspace.shared.open([url], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration())
        } else {
            NSWorkspace.shared.open(Config.installExtensionPage)
        }
    }

    // MARK: Uninstall

    func uninstall() {
        server.stop()
        _ = setStartAtLogin(false)
        try? FileManager.default.removeItem(at: Paths.home)
        // Move the app itself to the Trash (recoverable), then quit.
        NSWorkspace.shared.recycle([Bundle.main.bundleURL]) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    // MARK: Sound

    private var player: AVAudioPlayer?
    private let speech = AVSpeechSynthesizer()

    func playHello() {
        guard let d = HelloAudio.shared.data else { return }
        player = try? AVAudioPlayer(data: d)
        player?.play()
    }

    /// "Read this to me": every setup screen can be heard, for people who read slowly.
    /// Uses Lantern's own voice once it is running, the Mac's voice before that.
    func speak(_ text: String) {
        if speech.isSpeaking { speech.stopSpeaking(at: .immediate); return }
        if player?.isPlaying == true { player?.stop(); return }
        guard server.isUp else { return speakWithMac(text) }
        Task {
            var req = URLRequest(url: Config.serverURL.appendingPathComponent("tts_to_audio/"), timeoutInterval: 30)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("1", forHTTPHeaderField: "X-Lantern")   // the server rejects writes without it
            req.httpBody = try? JSONSerialization.data(withJSONObject: ["text": text, "speaker_wav": "starter-alba", "language": "en"])
            if let (d, r) = try? await URLSession.shared.data(for: req), (r as? HTTPURLResponse)?.statusCode == 200,
               let p = try? AVAudioPlayer(data: d) {
                player = p; p.play()
            } else { speakWithMac(text) }
        }
    }

    private func speakWithMac(_ text: String) {
        let u = AVSpeechUtterance(string: text)
        u.voice = AVSpeechSynthesisVoice(language: "en-US")
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.92
        speech.speak(u)
    }
}
