import SwiftUI
import AppKit

/// First-run setup: Welcome → Getting ready → Languages → Hugging Face → Lantern is lit.
struct SetupView: View {
    enum Page: Int, CaseIterable { case welcome, install, languages, huggingFace, done }

    @ObservedObject var model: AppModel
    @ObservedObject var installer: Installer
    @State var page: Page
    var onClose: () -> Void = {}

    init(model: AppModel, page: Page = .welcome, onClose: @escaping () -> Void = {}) {
        self.model = model
        self.installer = model.installer
        _page = State(initialValue: page)
        self.onClose = onClose
    }

    var body: some View {
        ZStack {
            BrandBackground()
            VStack(spacing: 0) {
                header
                Group {
                    switch page {
                    case .welcome: WelcomePage(model: model) { go(.install) }
                    case .install: InstallPage(model: model, installer: installer) { go(.languages) }
                    case .languages: LanguagesPage(model: model) { go(.huggingFace) }
                    case .huggingFace: HuggingFacePage(model: model, onDone: { go(.done) }, onSkip: { go(.done) })
                    case .done: DonePage(model: model, onClose: onClose)
                    }
                }
                .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity),
                                        removal: .move(edge: .leading).combined(with: .opacity)))
                .id(page)
            }
        }
        .frame(width: 680, height: 720)
        .preferredColorScheme(.dark)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Image(nsImage: LanternArt.image(.markLit, size: 26)).resizable().frame(width: 26, height: 26)
            Text("Lantern Reader").font(Brand.font(17, .semibold)).foregroundStyle(Brand.text)
            Spacer()
            if page != .welcome {
                HStack(spacing: 6) {
                    ForEach(Page.allCases.dropFirst(), id: \.self) { p in
                        Capsule().fill(p.rawValue <= page.rawValue ? Brand.accent : Brand.surface3)
                            .frame(width: p == page ? 22 : 8, height: 8)
                    }
                }
                .accessibilityElement()
                .accessibilityLabel("Step \(page.rawValue) of \(Page.allCases.count - 1)")
            }
        }
        .padding(.horizontal, 32)
        .padding(.top, 40)      // clear of the window's close/minimise buttons
        .padding(.bottom, 6)
        .animation(.easeOut(duration: 0.2), value: page)
    }

    private func go(_ p: Page) {
        withAnimation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.32)) { page = p }
    }
}

// MARK: - Shared pieces

struct PageTitle: View {
    var title: String
    var subtitle: String
    var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(Brand.font(28, .semibold)).foregroundStyle(Brand.text)
                .fixedSize(horizontal: false, vertical: true)
            Text(subtitle).font(Brand.font(17)).foregroundStyle(Brand.text2).lineSpacing(5)
                .fixedSize(horizontal: false, vertical: true)
            HearButton(text: "\(title). \(subtitle)", model: model)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "Read this to me", on every screen.
struct HearButton: View {
    var text: String
    var model: AppModel
    var body: some View {
        Button { model.speak(text) } label: {
            Label("Read this to me", systemImage: "speaker.wave.2.fill")
                .font(Brand.font(15, .medium))
                .foregroundStyle(Brand.accent)
                .padding(.horizontal, 12).frame(height: 34)
                .background(Capsule().fill(Brand.accentWash))
        }
        .buttonStyle(.plain)
        .help("Hear this screen read aloud")
    }
}

struct Footer<Leading: View, Trailing: View>: View {
    @ViewBuilder var leading: Leading
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack(spacing: 12) { leading; Spacer(); trailing }
            .padding(.horizontal, 32).padding(.vertical, 22)
            .background(Brand.ink.opacity(0.6).overlay(Rectangle().fill(Brand.border).frame(height: 1), alignment: .top))
    }
}

// MARK: - 1. Welcome

struct WelcomePage: View {
    var model: AppModel
    var next: () -> Void
    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 8)
            LanternView(lit: true, size: 112, breathing: true)
            Text("Welcome to Lantern Reader").font(Brand.font(32, .semibold)).foregroundStyle(Brand.text)
                .padding(.top, 4)
            Text("Light the way to reading.").font(Brand.font(19)).foregroundStyle(Brand.accent).padding(.top, 6)
            Text("Lantern reads web pages aloud in a warm, natural voice. It runs on this Mac, so what you read stays private.")
                .font(Brand.font(17)).foregroundStyle(Brand.text2).multilineTextAlignment(.center).lineSpacing(5)
                .frame(maxWidth: 470).padding(.top, 14)
            HStack(spacing: 12) {
                Fact(icon: "lock.fill", title: "Private", line: "Reading stays on your Mac")
                Fact(icon: "gift.fill", title: "Free", line: "No subscription, ever")
                Fact(icon: "clock.fill", title: "About 5 minutes", line: "A one-time setup")
            }
            .padding(.top, 24).padding(.horizontal, 40)
            HearButton(text: "Welcome to Lantern Reader. Lantern reads web pages aloud in a warm, natural voice. It runs on this Mac, so what you read stays private. Setup takes about 5 minutes. Press Set up Lantern to begin.", model: model)
                .padding(.top, 18)
            Spacer(minLength: 8)
            Button("Set up Lantern", action: next).buttonStyle(PrimaryButtonStyle(large: true))
                .keyboardShortcut(.defaultAction)
                .padding(.bottom, 34)
        }
        .frame(maxWidth: .infinity)
    }
}

struct Fact: View {
    var icon: String, title: String, line: String
    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(Brand.accent)
            Text(title).font(Brand.font(16, .semibold)).foregroundStyle(Brand.text)
            Text(line).font(Brand.font(14)).foregroundStyle(Brand.text3).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 14)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Brand.surface))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Brand.border, lineWidth: 1))
    }
}

// MARK: - 2. Getting Lantern ready

struct InstallPage: View {
    @ObservedObject var model: AppModel
    @ObservedObject var installer: Installer
    var next: () -> Void
    @State private var showDetails = false

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(alignment: .center, spacing: 18) {
                        LanternView(lit: installer.finished, size: 64, breathing: true)
                        PageTitle(title: "Getting Lantern ready",
                                  subtitle: "This happens once and downloads about \(Int(installer.totalMB.rounded(.up) / 10) * 10) MB. You can keep using your Mac while it works.",
                                  model: model)
                    }
                    progress
                    if let p = installer.problem { problem(p) }
                    if installer.slowConnection && installer.problem == nil && !installer.finished {
                        Notice(kind: .warn, title: "This connection is slow",
                               message: "Setup will take longer than usual. It's fine to leave it running, and it picks up where it left off if it stops.")
                    }
                    steps
                }
                .padding(.horizontal, 32).padding(.top, 18)
            }
            Footer {
                Text(installer.problem == nil ? "Setup keeps going if this window is closed." : " ")
                    .font(Brand.font(14)).foregroundStyle(Brand.text3)
            } trailing: {
                if installer.problem != nil {
                    Button("Try again") { start() }.buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
                } else if installer.finished {
                    Button("Continue", action: next).buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
                }
            }
        }
        .onAppear { if !installer.finished && !installer.running { start() } }
        .onChange(of: installer.finished) { done in if done { next() } }
    }

    private func start() { Task { _ = await installer.run(server: model.server, state: model.state); model.state = SetupState.load() } }

    private var progress: some View {
        VStack(alignment: .leading, spacing: 8) {
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Brand.surface2)
                    Capsule().fill(LinearGradient(colors: [Brand.accentPress, Brand.accent], startPoint: .leading, endPoint: .trailing))
                        .frame(width: max(14, g.size.width * installer.fraction))
                        .shadow(color: Brand.accent.opacity(0.45), radius: 8)
                        .animation(.easeOut(duration: 0.4), value: installer.fraction)
                }
            }
            .frame(height: 14)
            .accessibilityElement()
            .accessibilityLabel("Setup progress")
            .accessibilityValue("\(Int(installer.fraction * 100)) percent")
            HStack {
                Text("\(Int(installer.fraction * 100))%").font(Brand.font(15, .semibold)).foregroundStyle(Brand.text)
                    .monospacedDigit()
                Spacer()
                Text(installer.finished ? "Done" : installer.problem != nil ? "Paused" : installer.eta)
                    .font(Brand.font(15)).foregroundStyle(Brand.text2)
            }
        }
    }

    private var steps: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Installer.Step.allCases) { s in
                let done = installer.completed.contains(s)
                let active = installer.current == s && !done
                HStack(alignment: .top, spacing: 14) {
                    ZStack {
                        if done {
                            Circle().fill(Brand.ok.opacity(0.16))
                            Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Brand.ok)
                        } else if active && installer.problem != nil {
                            Circle().fill(Brand.danger.opacity(0.16))
                            Image(systemName: "exclamationmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Brand.danger)
                        } else if active {
                            ProgressView().controlSize(.small).tint(Brand.accent)
                        } else {
                            Circle().strokeBorder(Brand.border, lineWidth: 1.5)
                        }
                    }
                    .frame(width: 28, height: 28)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(s.title).font(Brand.font(17, active ? .semibold : .regular))
                            .foregroundStyle(done || active ? Brand.text : Brand.text3)
                        if active, !installer.detail.isEmpty {
                            Text(installer.detail).font(Brand.font(14)).foregroundStyle(Brand.text3).lineLimit(1)
                        }
                    }
                    Spacer()
                }
                .padding(.vertical, 10)
                .accessibilityElement(children: .combine)
                .accessibilityValue(done ? "Done" : active ? "Working" : "Waiting")
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Brand.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Brand.border, lineWidth: 1))
    }

    private func problem(_ p: SetupProblem) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Notice(kind: .danger, title: p.title, message: p.message)
            HStack(spacing: 18) {
                if !p.details.isEmpty {
                    Button(showDetails ? "Hide details" : "Show details") { showDetails.toggle() }.buttonStyle(LinkButtonStyle())
                }
                Button("Open the setup log") { NSWorkspace.shared.open(Paths.setupLog) }.buttonStyle(LinkButtonStyle())
            }
            if showDetails {
                Text(p.details).font(.system(size: 12, design: .monospaced)).foregroundStyle(Brand.text2)
                    .textSelection(.enabled).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Brand.surface2))
            }
        }
    }
}

// MARK: - 3. Languages

struct LanguagesPage: View {
    @ObservedObject var model: AppModel
    var next: () -> Void
    @State private var picked: Set<String> = []

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    PageTitle(title: "Want Lantern to read in other languages too?",
                              subtitle: "English is always included. Pick any others now, or add them later from the Lantern menu. Nothing downloads unless you pick it.",
                              model: model)
                    LanguageChecklist(picked: $picked, status: model.languageStatus)
                }
                .padding(.horizontal, 32).padding(.top, 18).padding(.bottom, 12)
            }
            Footer {
                let mb = picked.compactMap { LanguageOption.named($0)?.downloadMB }.reduce(0, +)
                Text(mb == 0 ? "English only. Nothing extra to download." : "Adds about \(Format.size(mb: mb)), downloaded in the background.")
                    .font(Brand.font(15)).foregroundStyle(Brand.text2)
            } trailing: {
                Button(picked.isEmpty ? "Continue" : "Continue with \(picked.count + 1) languages") {
                    model.state.languages = ["en"] + picked.sorted()
                    model.state.save()
                    next()
                }
                .buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
            }
        }
        .onAppear { picked = Set(model.state.languages.filter { $0 != "en" }) }
    }
}

/// The checklist used by setup and by the Languages window.
struct LanguageChecklist: View {
    @Binding var picked: Set<String>
    var status: [String: AppModel.LanguageInfo] = [:]

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(LanguageOption.all) { lang in row(lang) }
        }
    }

    @ViewBuilder private func row(_ lang: LanguageOption) -> some View {
        let installed = lang.code == "en" || status[lang.code]?.installed == true
        let downloading = status[lang.code]?.downloading == true
        let on = installed || picked.contains(lang.code)
        Button {
            guard !installed else { return }
            if picked.contains(lang.code) { picked.remove(lang.code) } else { picked.insert(lang.code) }
        } label: {
            HStack(spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(on ? Brand.accent : Color.clear)
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .strokeBorder(on ? Brand.accent : Brand.borderStrong, lineWidth: 1.5)
                    if on { Image(systemName: "checkmark").font(.system(size: 13, weight: .heavy)).foregroundStyle(Brand.onAccent) }
                }
                .frame(width: 26, height: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text(lang.native).font(Brand.font(18, .semibold)).foregroundStyle(Brand.text)
                    Text(lang.native == lang.name ? subtitle(lang, installed, downloading) : "\(lang.name) · \(subtitle(lang, installed, downloading))")
                        .font(Brand.font(14)).foregroundStyle(Brand.text3)
                }
                Spacer(minLength: 0)
                if downloading { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, 16).frame(height: 68)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(on ? Brand.accentWash : Brand.surface))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(on ? Brand.accent.opacity(0.7) : Brand.border, lineWidth: on ? 1.5 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(lang.name))
        .accessibilityValue(on ? "Selected" : "Not selected")
        .accessibilityAddTraits(.isButton)
        .animation(.easeOut(duration: 0.2), value: on)
    }

    private func subtitle(_ l: LanguageOption, _ installed: Bool, _ downloading: Bool) -> String {
        if l.code == "en" { return "Always included" }
        if downloading { return "Downloading" }
        if installed { return "Ready" }
        return Format.size(mb: l.downloadMB)
    }
}

// MARK: - 4. Hugging Face

struct HuggingFacePage: View {
    @ObservedObject var model: AppModel
    var onDone: () -> Void
    var onSkip: () -> Void
    var embedded = false   // inside the "Finish voice setup" window
    var previewResult: HuggingFace.Check? = nil

    @State private var token = ""
    @State private var checking = false
    @State private var result: HuggingFace.Check?
    @State private var device: HuggingFace.DeviceCode?
    @State private var deviceError: String?
    @State private var openedSignUp = false
    @State private var openedTerms = false

    static let founderWording = "As part of the installation you'll need a free Hugging Face account. If you provide the following information we will fill this out for you during installation. If you want to learn more about why, click here."

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("Copy any voice, even your own").font(Brand.font(28, .semibold)).foregroundStyle(Brand.text)
                            Spacer(minLength: 12)
                            HearButton(text: "Copy any voice, even your own. " + Self.founderWording.replacingOccurrences(of: " click here.", with: " use the link on this screen.") + " Starter voices work without it.", model: model)
                        }
                        intro
                    }
                    stepCard(1, "Make a free Hugging Face account",
                             "Already have one? Go to step 2.", button: openedSignUp ? "Opened" : "Sign up") {
                        NSWorkspace.shared.open(Config.hfSignUp); openedSignUp = true
                    }
                    stepCard(2, "Agree to the voice model's terms",
                             "On the page that opens, press \u{201C}Agree and access repository.\u{201D} It takes a second.",
                             button: openedTerms ? "Opened" : "Open terms") {
                        NSWorkspace.shared.open(Config.hfModelPage); openedTerms = true
                    }
                    connectCard
                    if let r = result { resultNotice(r) }
                }
                .padding(.horizontal, 32).padding(.top, 14).padding(.bottom, 12)
            }
            .onAppear { if let p = previewResult { result = p } }
            Footer {
                if !connected {
                    Button(embedded ? "Not now" : "Skip for now") {
                        if !embedded { model.state.huggingFace = .skipped; model.state.save() }
                        onSkip()
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    Text("Starter voices work without it. You can finish later from the Lantern menu.")
                        .font(Brand.font(14)).foregroundStyle(Brand.text3).frame(maxWidth: 230, alignment: .leading)
                }
            } trailing: {
                Button(embedded ? "Done" : "Continue", action: onDone).buttonStyle(PrimaryButtonStyle())
                    .disabled(!connected).keyboardShortcut(.defaultAction)
            }
        }
    }

    private var connected: Bool { if case .ok = result { return true }; return false }

    private var intro: some View {
        // The founder's wording, with "click here" as the link to the FAQ.
        let body = Self.founderWording.replacingOccurrences(of: " click here.", with: "")
        return VStack(alignment: .leading, spacing: 8) {
            (Text(body + " ").foregroundColor(Brand.text2)
             + Text("[click here](\(Config.faqHuggingFace.absoluteString))").foregroundColor(Brand.accent) + Text("."))
                .font(Brand.font(16)).lineSpacing(4).tint(Brand.accent)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func stepCard(_ n: Int, _ title: String, _ line: String, button: String, action: @escaping () -> Void) -> some View {
        HStack(spacing: 16) {
            number(n)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Brand.font(18, .semibold)).foregroundStyle(Brand.text)
                Text(line).font(Brand.font(15)).foregroundStyle(Brand.text2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Button(action: action) { Label(button, systemImage: "arrow.up.right.square").fixedSize() }.buttonStyle(SecondaryButtonStyle())
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Brand.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Brand.border, lineWidth: 1))
    }

    private func number(_ n: Int) -> some View {
        Text("\(n)").font(Brand.font(17, .semibold)).foregroundStyle(Brand.accent)
            .frame(width: 34, height: 34).background(Circle().fill(Brand.accentWash))
    }

    @ViewBuilder private var connectCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 16) {
                number(3)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Connect Lantern").font(Brand.font(18, .semibold)).foregroundStyle(Brand.text)
                    Text(HuggingFace.deviceFlowAvailable
                         ? "Approve Lantern in your browser. We fill in the rest."
                         : "Make a free read key on Hugging Face, copy it, and paste it here. We fill in the rest.")
                        .font(Brand.font(15)).foregroundStyle(Brand.text2).fixedSize(horizontal: false, vertical: true)
                }
            }
            if HuggingFace.deviceFlowAvailable {
                deviceFlow
            } else {
                HStack(spacing: 10) {
                    Button { NSWorkspace.shared.open(Config.hfTokenPage) } label: { Label("Make a key", systemImage: "key.fill").fixedSize() }
                        .buttonStyle(SecondaryButtonStyle())
                    SecureField("Paste your key here", text: $token)
                        .textFieldStyle(.plain).font(Brand.font(17)).foregroundStyle(Brand.text)
                        .padding(.horizontal, 14).frame(height: 48)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Brand.surface2))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Brand.borderStrong, lineWidth: 1.5))
                        .onSubmit(check)
                    Button(checking ? "Checking" : "Check", action: check).buttonStyle(PrimaryButtonStyle())
                        .disabled(token.trimmingCharacters(in: .whitespaces).isEmpty || checking)
                }
            }
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Brand.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Brand.border, lineWidth: 1))
    }

    @ViewBuilder private var deviceFlow: some View {
        if let d = device {
            HStack(spacing: 14) {
                Text(d.userCode).font(.system(size: 26, weight: .bold, design: .monospaced)).foregroundStyle(Brand.accent)
                    .textSelection(.enabled)
                Text("Check this code matches the one in your browser, then press Allow.")
                    .font(Brand.font(15)).foregroundStyle(Brand.text2)
                Spacer()
                ProgressView().controlSize(.small)
            }
        } else {
            Button { startDevice() } label: { Label("Connect with Hugging Face", systemImage: "link") }
                .buttonStyle(PrimaryButtonStyle())
            if let e = deviceError { Text(e).font(Brand.font(15)).foregroundStyle(Brand.danger) }
        }
    }

    private func startDevice() {
        deviceError = nil
        Task {
            do {
                let d = try await HuggingFace.startDeviceFlow()
                device = d
                NSWorkspace.shared.open(d.verificationURL)
                let t = try await HuggingFace.pollDeviceFlow(d)
                device = nil
                token = t
                check()
            } catch {
                device = nil
                deviceError = "We couldn't connect. Press Connect with Hugging Face to try again."
            }
        }
    }

    private func check() {
        let t = token
        guard !t.isEmpty else { return }
        checking = true
        Task {
            let r = await HuggingFace.verify(token: t)
            if case .ok = r {
                try? HuggingFace.save(token: t)
                model.connectedHuggingFace()
            }
            result = r
            checking = false
        }
    }

    @ViewBuilder private func resultNotice(_ r: HuggingFace.Check) -> some View {
        switch r {
        case .ok(let user):
            Notice(kind: .ok, title: "Voice copying is unlocked",
                   message: "Connected as \(user). Lantern will fetch the voice-copying model in the background.")
        case .needsAgreement:
            Notice(kind: .warn, title: "Almost there",
                   message: "Your key works. Open the model page in step 2, press Agree, then press Check again.")
        case .badToken:
            Notice(kind: .danger, title: "That key didn't work",
                   message: "Copy the whole key from Hugging Face (it starts with hf_) and paste it again.")
        case .offline:
            Notice(kind: .danger, title: "We couldn't reach Hugging Face", message: "Check that your Mac is online, then press Check again.")
        case .other(let why):
            Notice(kind: .danger, title: "Something went wrong", message: "\(why) Press Check to try again.")
        }
    }
}

// MARK: - 5. Lantern is lit

struct DonePage: View {
    @ObservedObject var model: AppModel
    var onClose: () -> Void
    @State private var lit = false
    @State private var startAtLogin = true

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 0) {
                    LanternView(lit: lit, size: 80, breathing: true)
                    Text("Lantern is lit").font(Brand.font(32, .semibold)).foregroundStyle(Brand.text)
                    Text("Lantern is on, up in your menu bar, and ready to read. One last step: add Lantern to Chrome.")
                        .font(Brand.font(17)).foregroundStyle(Brand.text2).multilineTextAlignment(.center)
                        .frame(maxWidth: 460).padding(.top, 8)
                    HStack(spacing: 12) {
                        Button { model.playHello() } label: { Label("Hear Lantern", systemImage: "play.fill") }
                            .buttonStyle(SecondaryButtonStyle())
                        HearButton(text: "Lantern is lit. Lantern is on, up in your menu bar, and ready to read. One last step: add Lantern to Chrome. Then select some words on any web page, right-click, and choose Read aloud with Lantern.", model: model)
                    }
                    .padding(.top, 16)
                    Button { NSWorkspace.shared.open(Config.chromeWebStore) } label: {
                        Label("Add Lantern to Chrome", systemImage: "plus.circle.fill")
                    }
                    .buttonStyle(PrimaryButtonStyle(large: true)).padding(.top, 22)

                    Card {
                        Text("How to use it").font(Brand.font(18, .semibold)).foregroundStyle(Brand.text)
                        tip("hand.point.up.left.fill", "Select some words on any web page.")
                        tip("cursorarrow.click.2", "Right-click and choose \u{201C}Read aloud with Lantern.\u{201D}")
                        tip("keyboard", "Or press Command-Shift-S. Press it again to stop.")
                    }
                    .padding(.top, 20)

                    if !pendingLanguages.isEmpty {
                        Text("\(pendingLanguages) will finish downloading in the background.")
                            .font(Brand.font(15)).foregroundStyle(Brand.text3).padding(.top, 12)
                    }
                }
                .padding(.horizontal, 40).padding(.top, 8).padding(.bottom, 12)
            }
            Footer {
                Toggle(isOn: $startAtLogin) { Text("Start Lantern when I log in").font(Brand.font(16)).foregroundStyle(Brand.text) }
                    .toggleStyle(.switch).tint(Brand.accent)
            } trailing: {
                Button("Done") { model.finishSetup(startAtLogin: startAtLogin); onClose() }
                    .buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
            }
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 0.9).delay(0.25)) { lit = true }
        }
    }

    private var pendingLanguages: String {
        let names = model.state.languages.filter { $0 != "en" }.compactMap { LanguageOption.named($0)?.name }
        return ListFormatter.localizedString(byJoining: names)
    }

    private func tip(_ icon: String, _ text: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 16, weight: .semibold)).foregroundStyle(Brand.accent).frame(width: 24)
            Text(text).font(Brand.font(16)).foregroundStyle(Brand.text2)
        }
    }
}
