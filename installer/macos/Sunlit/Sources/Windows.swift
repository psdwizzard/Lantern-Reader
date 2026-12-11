import SwiftUI
import AppKit

// MARK: - Settings

struct SettingsView: View {
    @ObservedObject var model: AppModel
    @ObservedObject var server: ServerController
    var openVoiceSetup: () -> Void
    var openLanguages: () -> Void
    @State private var loginOn = false
    @State private var storage = "Measuring"

    init(model: AppModel, openVoiceSetup: @escaping () -> Void, openLanguages: @escaping () -> Void) {
        self.model = model; self.server = model.server
        self.openVoiceSetup = openVoiceSetup; self.openLanguages = openLanguages
    }

    var body: some View {
        ZStack {
            BrandBackground()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Settings").font(Brand.display(30)).foregroundStyle(Brand.text)
                    StatusCard(server: server)
                    Card {
                        row("Start Sunlit when I log in", "Sunlit stays in the menu bar, ready when you are.") {
                            Toggle("", isOn: $loginOn).labelsHidden().toggleStyle(.switch).tint(Brand.accent)
                                .onChange(of: loginOn) { on in
                                    if on != model.startsAtLogin { if !model.setStartAtLogin(on) { loginOn = model.startsAtLogin } }
                                }
                        }
                    }
                    Card {
                        row("Copying voices", model.state.huggingFace == .connected || HuggingFace.hasToken
                            ? "Connected to Hugging Face. You can add your own voices." : "Not set up yet. Starter voices work without it.") {
                            Button(HuggingFace.hasToken ? "Change" : "Finish voice setup", action: openVoiceSetup).buttonStyle(SecondaryButtonStyle())
                        }
                        Divider().overlay(Brand.border)
                        row("Languages", model.state.languages.compactMap { LanguageOption.named($0)?.name }.joined(separator: ", ")) {
                            Button("Languages…", action: openLanguages).buttonStyle(SecondaryButtonStyle())
                        }
                    }
                    Card {
                        row("Your voices", "The voices you add are saved here.") {
                            Button("Show in Finder") { Paths.ensure(Paths.voices); NSWorkspace.shared.activateFileViewerSelecting([Paths.voices]) }
                                .buttonStyle(SecondaryButtonStyle())
                        }
                        Divider().overlay(Brand.border)
                        row("Sunlit's files", "\(storage) in \(Paths.home.path.replacingOccurrences(of: NSHomeDirectory(), with: "~"))") {
                            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([Paths.home]) }
                                .buttonStyle(SecondaryButtonStyle())
                        }
                        Divider().overlay(Brand.border)
                        row("Help us fix a problem", "The log shows what the reading engine was doing.") {
                            Button("Open log") { NSWorkspace.shared.open(Paths.serverLog) }.buttonStyle(SecondaryButtonStyle())
                        }
                    }
                    Text("Sunlit \(Config.version) · Reading engine at \(Config.serverURL.absoluteString)")
                        .font(Brand.font(14)).foregroundStyle(Brand.text3)
                }
                .padding(.horizontal, 28).padding(.top, 40).padding(.bottom, 28)
            }
        }
        .frame(width: 600, height: 700)
        .preferredColorScheme(.dark)
        .onAppear {
            loginOn = model.startsAtLogin
            Task.detached { let s = DiskUsage.size(of: Paths.home); await MainActor.run { storage = Format.bytes(s) } }
        }
    }

    private func row<C: View>(_ title: String, _ line: String, @ViewBuilder control: () -> C) -> some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Brand.font(17, .semibold)).foregroundStyle(Brand.text)
                Text(line).font(Brand.font(14)).foregroundStyle(Brand.text2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            control()
        }
    }
}

struct StatusCard: View {
    @ObservedObject var server: ServerController
    var body: some View {
        HStack(spacing: 16) {
            Image(nsImage: SunlitArt.image(server.isUp ? .markLit : .markDim, size: 48)).resizable().frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 3) {
                Text(StatusText.title(server.state)).font(Brand.font(20, .semibold)).foregroundStyle(Brand.text)
                Text(StatusText.line(server.state, cloning: server.cloning)).font(Brand.font(15)).foregroundStyle(Brand.text2)
            }
            Spacer()
            switch server.state {
            case .failed, .paused, .stopped:
                Button("Try again") { server.relight() }.buttonStyle(PrimaryButtonStyle())
            case .running:
                Button("Pause") { server.stop(paused: true) }.buttonStyle(SecondaryButtonStyle())
            default: EmptyView()
            }
        }
        .padding(20)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(server.isUp ? Brand.surface2 : Brand.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(server.isUp ? Brand.accent : Brand.border, lineWidth: 1))
    }
}

enum StatusText {
    static func title(_ s: ServerController.State) -> String {
        switch s {
        case .running, .external: "Sunlit is running"
        case .starting: "Sunlit is starting"
        case .restarting: "Sunlit is restarting"
        case .paused: "Sunlit is paused"
        case .stopped: "Sunlit is stopped"
        case .failed: "Sunlit isn’t running"
        }
    }
    static func line(_ s: ServerController.State, cloning: Bool) -> String {
        switch s {
        case .running: cloning ? "Ready to read, in any voice." : "Ready to read with the starter voices."
        case .external: "Another copy of the reading engine is running on this Mac."
        case .starting: "This takes a few seconds."
        case .restarting(let n): "It stopped unexpectedly. Trying again in \(n) seconds."
        case .paused: "Reading is paused until you turn it back on."
        case .stopped: "The reading engine isn't running."
        case .failed: "It stopped a few times in a row. Try again, or open the log."
        }
    }
}

// MARK: - Languages window

struct LanguagesWindowView: View {
    @ObservedObject var model: AppModel
    var onClose: () -> Void
    @State private var picked: Set<String> = []

    var body: some View {
        ZStack {
            BrandBackground()
            VStack(spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        PageTitle(title: "Languages",
                                  subtitle: "Sunlit can read in these languages, and translate English pages into them. Pick a language to download it. Nothing downloads unless you pick it.",
                                  model: model)
                        if !model.server.isUp {
                            Notice(kind: .warn, title: "Sunlit is stopped", message: "Start Sunlit to download languages.")
                        }
                        LanguageChecklist(picked: $picked, status: model.languageStatus)
                    }
                    .padding(.horizontal, 32).padding(.top, 44).padding(.bottom, 12)
                }
                Footer {
                    let mb = picked.compactMap { model.languageStatus[$0]?.downloadMB ?? LanguageOption.named($0)?.downloadMB }.reduce(0, +)
                    Text(picked.isEmpty ? "Pick a language to add it." : "Downloads about \(Format.size(mb: mb)), only once.")
                        .font(Brand.font(15)).foregroundStyle(Brand.text2)
                } trailing: {
                    Button(picked.isEmpty ? "Close" : "Download \(picked.count == 1 ? "1 language" : "\(picked.count) languages")") {
                        if !picked.isEmpty { model.addLanguages(picked); picked = [] } else { onClose() }
                    }
                    .buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
                    .disabled(!picked.isEmpty && !model.server.isUp)
                }
            }
        }
        .frame(width: 640, height: 600)
        .preferredColorScheme(.dark)
        .task {
            while !Task.isCancelled {
                await model.refreshLanguages()
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }
}

// MARK: - About

struct AboutView: View {
    var body: some View {
        ZStack {
            BrandBackground()
            VStack(spacing: 10) {
                Image(nsImage: SunlitArt.image(.tile, size: 96)).resizable().frame(width: 96, height: 96)
                    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Brand.border, lineWidth: 1))
                Text("Sunlit").font(Brand.display(34)).foregroundStyle(Brand.text).padding(.top, 6)
                Text("Read with ease.").font(Brand.font(17)).foregroundStyle(Brand.accentText)
                Text("Version \(Config.version)").font(Brand.font(14)).foregroundStyle(Brand.text3)
                Text("Free and private. Sunlit reads on your own Mac with Kyutai Pocket TTS. Translation uses Helsinki-NLP Opus-MT models. Fonts: Atkinson Hyperlegible and Young Serif.")
                    .font(Brand.font(14)).foregroundStyle(Brand.text2).multilineTextAlignment(.center)
                    .frame(maxWidth: 380).padding(.top, 8)
                Button("Visit the website") { NSWorkspace.shared.open(Config.websiteBase) }.buttonStyle(LinkButtonStyle()).padding(.top, 6)
            }
            .padding(32)
        }
        .frame(width: 460, height: 420)
        .preferredColorScheme(.dark)
    }
}
