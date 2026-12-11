import SwiftUI
import AppKit
import Combine

/// Build-time and test-time helpers that run inside the real app binary.
@MainActor
enum Tools {
    // MARK: --render-assets: app icon PNGs + DMG background

    static func renderAssets(to dir: URL) {
        let iconset = dir.appendingPathComponent("AppIcon.iconset")
        Paths.ensure(iconset)
        for (pts, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
            let name = "icon_\(pts)x\(pts)\(scale == 2 ? "@2x" : "").png"
            try? SunlitArt.png(.tile, pixels: pts * scale)?.write(to: iconset.appendingPathComponent(name))
        }
        for scale in [1, 2] {
            let r = ImageRenderer(content: DMGBackground())
            r.scale = CGFloat(scale)
            if let cg = r.cgImage {
                let rep = NSBitmapImageRep(cgImage: cg)
                try? rep.representation(using: .png, properties: [:])?
                    .write(to: dir.appendingPathComponent(scale == 1 ? "dmg-background.png" : "dmg-background@2x.png"))
            }
        }
        print("Assets written to \(dir.path)")
    }

    // MARK: --render-shots: every setup screen as a PNG, for design review

    static func renderShots(model: AppModel, to dir: URL) async {
        Paths.ensure(dir)
        let i = model.installer
        typealias Shot = (name: String, setup: () -> Void, view: () -> AnyView)
        let shots: [Shot] = [
            ("installer-1-welcome", {}, { AnyView(SetupView(model: model, page: .welcome)) }),
            ("installer-2-getting-ready", {
                i.preview(current: .engine, completed: [.python], detail: "Getting torch · 41.2 MB of 74.5 MB", fraction: 0.38, eta: "About 3 minutes left")
            }, { AnyView(SetupView(model: model, page: .install)) }),
            ("installer-2b-problem", {
                i.preview(current: .engine, completed: [.python], detail: "", fraction: 0.31, eta: "",
                          problem: .offline)
            }, { AnyView(SetupView(model: model, page: .install)) }),
            ("installer-3-languages", { model.state.languages = ["en", "es", "fr"] },
             { AnyView(SetupView(model: model, page: .languages)) }),
            ("installer-4-hugging-face", {}, { AnyView(SetupView(model: model, page: .huggingFace)) }),
            ("installer-4b-hugging-face-almost", {}, {
                AnyView(ZStack { BrandBackground(); HuggingFacePage(model: model, onDone: {}, onSkip: {}, previewResult: .needsAgreement).padding(.top, 40) }
                    .frame(width: 680, height: 720).preferredColorScheme(.dark))
            }),
            ("installer-5-sunlit-is-lit", { model.state.languages = ["en", "es"] }, { AnyView(SetupView(model: model, page: .done)) }),
            ("installer-6-settings", { model.server.previewState(.running, cloning: false) }, {
                AnyView(SettingsView(model: model, openVoiceSetup: {}, openLanguages: {}))
            }),
            ("installer-6b-gone-out", { model.server.previewState(.failed("Sunlit isn’t running")) }, {
                AnyView(SettingsView(model: model, openVoiceSetup: {}, openLanguages: {}))
            }),
            ("installer-7-languages-window", {
                model.server.previewState(.running)
                model.languageStatus = ["en": .init(installed: true, downloading: false, downloadMB: 0),
                                        "es": .init(installed: true, downloading: false, downloadMB: 0),
                                        "fr": .init(installed: false, downloading: true, downloadMB: 640)]
            }, { AnyView(LanguagesWindowView(model: model, onClose: {})) }),
            ("installer-8-about", {}, { AnyView(AboutView()) }),
            ("installer-9-menu-icons", {}, { AnyView(MenuIconPreview()) }),
        ]
        // Menu-bar glyphs at real pixel sizes (black template), plus the marks.
        for (style, name) in [(SunlitArt.Style.menuLit, "menu-running"), (.menuDim, "menu-stopped")] {
            try? SunlitArt.png(style, pixels: 18)?.write(to: dir.appendingPathComponent("\(name)@1x.png"))
            try? SunlitArt.png(style, pixels: 36)?.write(to: dir.appendingPathComponent("\(name)@2x.png"))
        }
        for (style, name) in [(SunlitArt.Style.markLit, "mark-lit"), (.markDim, "mark-dim"), (.paperTile, "tile-paper")] {
            try? SunlitArt.png(style, pixels: 256)?.write(to: dir.appendingPathComponent("\(name).png"))
        }
        for s in shots {
            s.setup()
            let host = NSHostingView(rootView: s.view())
            host.frame = NSRect(origin: .zero, size: host.fittingSize)
            let w = NSWindow(contentRect: host.frame, styleMask: [.borderless], backing: .buffered, defer: false)
            w.appearance = NSAppearance(named: .darkAqua)
            w.contentView = host
            w.setFrameOrigin(NSPoint(x: 40, y: 40))
            w.orderFront(nil)
            try? await Task.sleep(nanoseconds: 1_600_000_000)   // let fonts, layout and the lighting animation settle
            host.layoutSubtreeIfNeeded()
            if let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) {
                host.cacheDisplay(in: host.bounds, to: rep)
                try? rep.representation(using: .png, properties: [:])?.write(to: dir.appendingPathComponent(s.name + ".png"))
                print("Wrote \(s.name).png")
            }
            w.orderOut(nil)
        }
    }

    // MARK: --setup-cli: headless end-to-end setup + self-test

    static func setupCLI(model: AppModel) async -> Int32 {
        let env = ProcessInfo.processInfo.environment
        let t0 = Date()
        func say(_ s: String) { print("[\(Int(Date().timeIntervalSince(t0)))s] \(s)"); fflush(stdout) }
        say("Sunlit \(Config.version) setup. Home: \(Paths.home.path). Port: \(Config.port)")
        if Paths.home.path.hasPrefix(FileManager.default.homeDirectoryForCurrentUser.path + "/Library/Application Support"),
           env["SUNLIT_ALLOW_REAL_HOME"] != "1" {
            say("Refusing to test in the real Application Support folder. Set SUNLIT_HOME (or SUNLIT_ALLOW_REAL_HOME=1)."); return 2
        }
        let i = model.installer
        var bag = Set<AnyCancellable>()
        var lastPct = -10
        i.$current.removeDuplicates().sink { s in if let s { say("Step: \(s.title)") } }.store(in: &bag)
        i.$detail.removeDuplicates().sink { d in if !d.isEmpty && !d.contains(" of ") { say("  \(d)") } }.store(in: &bag)
        i.$fraction.sink { f in let p = Int(f * 100); if p >= lastPct + 10 { lastPct = p; say("  \(p)% · \(i.eta)") } }.store(in: &bag)

        guard await i.run(server: model.server, state: model.state) else {
            say("SETUP FAILED: \(i.problem?.title ?? "?") — \(i.problem?.message ?? "")\n\(i.problem?.details ?? "")")
            model.server.stop(); return 1
        }
        let setupTime = Date().timeIntervalSince(t0)
        say(String(format: "Core setup done in %.0f s", setupTime))
        model.state = SetupState.load()

        // Opt-in languages (only those asked for).
        let langs = (env["SUNLIT_LANGUAGES"] ?? "en").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        model.state.languages = Array(Set(["en"] + langs)).sorted()
        model.state.setupComplete = true
        model.state.save()
        for code in model.state.languages where code != "en" {
            say("Downloading language \(code)…")
            await model.server.prepareLanguage(code)
            let lt = Date()
            while Date().timeIntervalSince(lt) < 1800 {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                await model.refreshLanguages()
                if let st = model.languageStatus[code], st.installed, !st.downloading { break }
            }
            say("  \(code): \(model.languageStatus[code]?.installed == true ? "installed" : "NOT installed") in \(Int(Date().timeIntervalSince(lt))) s")
        }

        // Self-test.
        var ok = true
        let health = await model.server.fetchHealth() ?? [:]
        say("health: \(health)")
        let cloning = health["cloning"] as? Bool
        say("cloning reported: \(cloning.map(String.init) ?? "missing") (expected false without a Hugging Face token)")
        if HuggingFace.hasToken == false && cloning != false { ok = false }
        if let (d, _) = try? await URLSession.shared.data(from: Config.serverURL.appendingPathComponent("voices")),
           let v = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
            say("/voices: cloning=\(v["cloning"] ?? "?"), \((v["voices"] as? [Any])?.count ?? 0) voices")
        }
        var req = URLRequest(url: Config.serverURL.appendingPathComponent("tts_to_audio/"), timeoutInterval: 60)
        req.httpMethod = "POST"; req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.setValue("1", forHTTPHeaderField: "X-Sunlit")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["text": "Sunlit is ready. This is the starter voice Alba, reading on this Mac.", "speaker_wav": "starter-alba", "language": "en"])
        let st = Date()
        if let (d, r) = try? await URLSession.shared.data(for: req), (r as? HTTPURLResponse)?.statusCode == 200, d.count > 1000 {
            let out = Paths.home.appendingPathComponent("selftest-alba.wav"); try? d.write(to: out)
            say(String(format: "TTS starter-alba: %d bytes in %.2f s → %@", d.count, Date().timeIntervalSince(st), out.path))
        } else { say("TTS starter-alba FAILED"); ok = false }

        // Crash recovery: kill the server and expect it back.
        if env["SUNLIT_SELFTEST_CRASH"] != "0", let pid = model.server.pid {
            say("Killing server pid \(pid) to test the restart…")
            kill(pid, SIGKILL)
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            let back = Date()
            if await model.server.waitUntilUp(timeout: 120), model.server.pid != pid {
                say(String(format: "Server restarted on its own in %.1f s (new pid %d)", Date().timeIntervalSince(back), model.server.pid ?? 0))
            } else { say("Server did NOT come back"); ok = false }
        }

        model.server.stop()
        for (name, url) in [("python", Paths.python), ("venv", Paths.venv), ("huggingface", Paths.hfHome), ("cache", Paths.home.appendingPathComponent("cache")), ("total", Paths.home)] {
            say("size \(name): \(Format.bytes(DiskUsage.size(of: url)))")
        }
        say(ok ? "SELF-TEST PASSED" : "SELF-TEST FAILED")
        _ = bag
        return ok ? 0 : 1
    }
}

/// The DMG window art: flat paper, the mark and wordmark, and one plain instruction. No glow.
/// Finder draws icon names in dark text on light backgrounds, so paper keeps them readable.
struct DMGBackground: View {
    var body: some View {
        ZStack {
            Brand.paper
            VStack(spacing: 14) {
                HStack(spacing: 12) {
                    Image(nsImage: SunlitArt.image(.paperTile, size: 44)).resizable().frame(width: 44, height: 44)
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Brand.forest.opacity(0.18), lineWidth: 1))
                    Text("Sunlit").font(Brand.display(36)).foregroundStyle(Brand.forest)
                }
                Text("Drag Sunlit into Applications")
                    .font(Brand.font(17, .semibold)).foregroundStyle(Brand.forest)
            }
            .position(x: 330, y: 74)
            // Arrow between the two icons (icon centres at x 170 and 490, y 200).
            Path { p in
                p.move(to: CGPoint(x: 268, y: 200)); p.addLine(to: CGPoint(x: 390, y: 200))
                p.move(to: CGPoint(x: 377, y: 187)); p.addLine(to: CGPoint(x: 391, y: 200)); p.addLine(to: CGPoint(x: 377, y: 213))
            }
            .stroke(Brand.quietInk, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
            Text("Then open it from your Applications folder.")
                .font(Brand.font(14)).foregroundStyle(Brand.quietInk)
                .position(x: 330, y: 368)
        }
        .frame(width: 660, height: 420)
    }
}

/// Menu-bar icon states on dark and light menu bars, for review. Both are template images.
struct MenuIconPreview: View {
    var body: some View {
        HStack(spacing: 28) {
            ForEach([(true, "Running (filled sun)"), (false, "Stopped (outlined sun)")], id: \.1) { lit, label in
                VStack(spacing: 10) {
                    ForEach([true, false], id: \.self) { dark in
                        HStack(spacing: 10) {
                            Image(nsImage: SunlitArt.image(lit ? .menuLit : .menuDim, size: 18))
                                .renderingMode(.template).foregroundStyle(dark ? .white : .black)
                            Text("12:41").font(.system(size: 13)).foregroundStyle(dark ? .white : .black)
                        }
                        .padding(.horizontal, 12).frame(height: 26).background(Color(white: dark ? 0.16 : 0.93))
                    }
                    Text(label).font(Brand.font(13)).foregroundStyle(Brand.text2)
                }
            }
        }
        .padding(24).background(Brand.ink)
    }
}
