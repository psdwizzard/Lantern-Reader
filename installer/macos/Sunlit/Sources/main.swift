import SwiftUI
import AppKit
import Combine

// Sunlit menu-bar app.
//   (no flags)                 normal app: menu-bar icon, first-run setup window
//   --setup-cli                headless setup + self-test (SUNLIT_HOME, SUNLIT_PORT, SUNLIT_LANGUAGES=en,es)
//   --render-assets <dir>      writes icon PNGs and the DMG background (used by build.sh)
//   --render-shots <dir>       renders every setup screen to PNG (design review)
//   --hf-verify                reads a Hugging Face token on stdin, prints the verdict only

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.run()
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSWindowDelegate {
    private lazy var model = AppModel.shared
    private var statusItem: NSStatusItem!
    private var windows: [String: NSWindow] = [:]
    private var bag = Set<AnyCancellable>()
    private var sigterm: DispatchSourceSignal?

    func applicationDidFinishLaunching(_ note: Notification) {
        Brand.registerFonts()
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "--render-assets"), i + 1 < args.count {
            NSApp.setActivationPolicy(.prohibited)
            Tools.renderAssets(to: URL(fileURLWithPath: args[i + 1])); exit(0)
        }
        if let i = args.firstIndex(of: "--render-shots"), i + 1 < args.count {
            NSApp.setActivationPolicy(.accessory)
            Task { await Tools.renderShots(model: model, to: URL(fileURLWithPath: args[i + 1])); exit(0) }
            return
        }
        if args.contains("--hf-verify") {
            // Reads a token from stdin and prints only the verdict (never the token).
            NSApp.setActivationPolicy(.prohibited)
            let token = readLine() ?? ""
            Task { print("Hugging Face check: \(await HuggingFace.verify(token: token))"); exit(0) }
            return
        }
        Paths.migrateLegacyHome()
        if args.contains("--setup-cli") {
            NSApp.setActivationPolicy(.prohibited)
            Task { exit(await Tools.setupCLI(model: model)) }
            return
        }

        NSApp.setActivationPolicy(.accessory)
        // Logout, shutdown or `kill`: quit properly so the reading engine stops with us.
        signal(SIGTERM, SIG_IGN)
        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        term.setEventHandler { NSApp.terminate(nil) }
        term.resume()
        sigterm = term
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.setAccessibilityLabel("Sunlit")
        let menu = NSMenu(); menu.delegate = self; menu.autoenablesItems = false
        statusItem.menu = menu
        model.server.$state.receive(on: RunLoop.main).sink { [weak self] s in self?.updateIcon(s) }.store(in: &bag)

        model.launch()
        if !model.setupComplete { showSetup() }
    }

    func applicationWillTerminate(_ note: Notification) { model.server.stop() }

    // MARK: Menu-bar icon

    private func updateIcon(_ s: ServerController.State) {
        let lit = s == .running || s == .external
        statusItem.button?.image = SunlitArt.image(lit ? .menuLit : .menuDim, size: 18)
        statusItem.button?.toolTip = StatusText.title(s)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let s = model.server.state
        let status = NSMenuItem(title: StatusText.title(s), action: nil, keyEquivalent: "")
        // Template glyph, so it reads in light and dark menus. Filled = running, outlined = stopped.
        status.image = SunlitArt.image(model.server.isUp ? .menuLit : .menuDim, size: 16)
        status.isEnabled = false
        menu.addItem(status)
        if case .failed = s {
            menu.addItem(item("Try again", #selector(relight)))
        } else if !model.setupComplete {
            menu.addItem(item("Finish setting up…", #selector(showSetupAction)))
        }
        menu.addItem(.separator())
        menu.addItem(item("Open Voice Library", #selector(openLibrary), enabled: model.setupComplete))
        menu.addItem(item("Settings…", #selector(showSettings), key: ","))
        if model.setupComplete {
            if s == .paused || s == .stopped {
                menu.addItem(item("Resume", #selector(resume)))
            } else if case .failed = s {
            } else {
                menu.addItem(item("Pause", #selector(pause), enabled: s != .external))
            }
        }
        let login = item("Start at login", #selector(toggleLogin))
        login.state = model.startsAtLogin ? .on : .off
        menu.addItem(login)
        menu.addItem(.separator())
        menu.addItem(item("Languages…", #selector(showLanguages), enabled: model.setupComplete))
        menu.addItem(item(HuggingFace.hasToken ? "Hugging Face setup…" : "Finish voice setup…", #selector(showHuggingFace), enabled: model.setupComplete))
        menu.addItem(.separator())
        menu.addItem(item("Check for updates…", #selector(checkUpdates)))
        menu.addItem(item("About Sunlit", #selector(showAbout)))
        menu.addItem(item("Uninstall Sunlit…", #selector(uninstall)))
        menu.addItem(.separator())
        menu.addItem(item("Quit Sunlit", #selector(quit), key: "q"))
    }

    private func item(_ title: String, _ sel: Selector, key: String = "", enabled: Bool = true) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: sel, keyEquivalent: key)
        i.target = self; i.isEnabled = enabled
        return i
    }

    // MARK: Actions

    @objc private func relight() { model.server.relight() }
    @objc private func pause() { model.server.stop(paused: true) }
    @objc private func resume() { model.server.relight() }
    @objc private func openLibrary() { model.openVoiceLibrary() }
    @objc private func toggleLogin() { model.setStartAtLogin(!model.startsAtLogin) }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func showSetupAction() { showSetup() }

    func showSetup() {
        let page: SetupView.Page = model.installer.finished ? .languages : model.installer.running ? .install : .welcome
        show("setup", title: "Set up Sunlit") { [weak self] in
            SetupView(model: AppModel.shared, page: page) { self?.close("setup") }
        }
    }

    @objc func showSettings() {
        show("settings", title: "Sunlit Settings") { [weak self] in
            SettingsView(model: AppModel.shared,
                         openVoiceSetup: { self?.showHuggingFace() },
                         openLanguages: { self?.showLanguages() })
        }
    }

    @objc func showLanguages() {
        show("languages", title: "Languages") { [weak self] in
            LanguagesWindowView(model: AppModel.shared) { self?.close("languages") }
        }
    }

    @objc func showHuggingFace() {
        show("hf", title: "Voice setup") { [weak self] in
            ZStack {
                BrandBackground()
                HuggingFacePage(model: AppModel.shared, onDone: { self?.close("hf") }, onSkip: { self?.close("hf") }, embedded: true)
                    .padding(.top, 40)
            }
            .frame(width: 680, height: 720).preferredColorScheme(.dark)
        }
    }

    @objc func showAbout() { show("about", title: "About Sunlit") { AboutView() } }

    @objc private func checkUpdates() {
        // TODO(updates): check a version feed on the website (or adopt Sparkle) once releases are hosted.
        let a = NSAlert()
        a.messageText = "You have Sunlit \(Config.version)"
        a.informativeText = "Automatic updates are coming soon. Until then, new versions are on the Sunlit website."
        a.addButton(withTitle: "Visit the website"); a.addButton(withTitle: "Close")
        a.icon = SunlitArt.image(.tile, size: 64)
        NSApp.activate(ignoringOtherApps: true)
        if a.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(Config.websiteBase) }
    }

    @objc private func uninstall() {
        let size = Format.bytes(DiskUsage.size(of: Paths.home))
        let a = NSAlert()
        a.messageText = "Uninstall Sunlit?"
        a.informativeText = "This removes Sunlit from your Mac, with everything it downloaded (\(size)). The Sunlit add-on in Chrome is separate: remove it from Chrome's Extensions page."
        a.alertStyle = .warning
        a.icon = SunlitArt.image(.tile, size: 64)
        a.showsSuppressionButton = true
        a.suppressionButton?.title = "Keep a copy of my voices in my Documents folder"
        a.suppressionButton?.state = hasOwnVoices ? .on : .off
        a.suppressionButton?.isHidden = !hasOwnVoices
        let remove = a.addButton(withTitle: "Uninstall")
        remove.hasDestructiveAction = true
        a.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        guard a.runModal() == .alertFirstButtonReturn else { return }
        if hasOwnVoices && a.suppressionButton?.state == .on {
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("Sunlit voices")
            try? FileManager.default.copyItem(at: Paths.voices, to: docs)
        }
        model.uninstall()
    }

    private var hasOwnVoices: Bool {
        ((try? FileManager.default.contentsOfDirectory(atPath: Paths.voices.path)) ?? []).contains { $0.hasSuffix(".wav") }
    }

    // MARK: Windows

    private func show<V: View>(_ key: String, title: String, @ViewBuilder _ view: @escaping () -> V) {
        if let w = windows[key] {
            w.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true); return
        }
        let host = NSHostingController(rootView: view())
        let w = NSWindow(contentViewController: host)
        w.title = title
        w.styleMask = [.titled, .closable, .miniaturizable, .fullSizeContentView]
        w.titlebarAppearsTransparent = true
        w.titleVisibility = .hidden
        w.isMovableByWindowBackground = true
        w.appearance = NSAppearance(named: .darkAqua)
        w.backgroundColor = NSColor(hex: Hex.ink)
        w.isReleasedWhenClosed = false
        w.delegate = self
        w.identifier = NSUserInterfaceItemIdentifier(key)
        w.center()
        windows[key] = w
        w.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func close(_ key: String) { windows[key]?.close() }

    func windowWillClose(_ note: Notification) {
        guard let w = note.object as? NSWindow, let key = w.identifier?.rawValue else { return }
        windows[key] = nil
        // Closing setup after the engine is ready counts as finishing it, with the defaults.
        if key == "setup", model.installer.finished, !model.setupComplete {
            model.finishSetup(startAtLogin: true)
        }
    }
}
