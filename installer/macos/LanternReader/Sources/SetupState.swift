import Foundation
import CryptoKit

/// What setup has finished, saved in `setup-state.json`. Every step checks it, so setup resumes.
struct SetupState: Codable {
    var pythonVersion: String?          // python-build-standalone version on disk
    var requirementsHash: String?       // sha256 of the requirements.txt pip last installed
    var serverHash: String?             // sha256 of the server copy in `home/server`
    var languages: [String] = ["en"]    // languages the person said yes to
    var huggingFace: HFStatus = .notAsked
    var setupComplete = false
    var setupSeconds: Double?

    enum HFStatus: String, Codable { case notAsked, skipped, connected }

    static func load() -> SetupState {
        guard let d = try? Data(contentsOf: Paths.state),
              let s = try? JSONDecoder().decode(SetupState.self, from: d) else { return SetupState() }
        return s
    }

    func save() {
        Paths.ensure(Paths.home)
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        try? enc.encode(self).write(to: Paths.state, options: .atomic)
    }
}

enum Hashing {
    static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
    static func sha256(file: URL) -> String? {
        guard let h = FileHandle(forReadingAtPath: file.path) else { return nil }
        defer { try? h.close() }
        var hasher = SHA256()
        while let chunk = try? h.read(upToCount: 1 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
    /// One hash over every top-level file of a folder (name + contents), for "did the server change?".
    static func sha256(folder: URL) -> String {
        let files = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [])
            .filter { !$0.hasPrefix(".") }.sorted()
        var hasher = SHA256()
        for f in files {
            hasher.update(data: Data(f.utf8))
            if let d = try? Data(contentsOf: folder.appendingPathComponent(f)) { hasher.update(data: d) }
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}

/// The languages Lantern can read in, with honest download sizes (voice model + starter voices
/// + the English translator), matching the server's own numbers.
struct LanguageOption: Identifiable, Hashable {
    let code: String
    let name: String
    let native: String
    let downloadMB: Int
    var id: String { code }

    static let all: [LanguageOption] = [
        .init(code: "en", name: "English", native: "English", downloadMB: 0),
        .init(code: "es", name: "Spanish", native: "Español", downloadMB: 640),
        .init(code: "fr", name: "French", native: "Français", downloadMB: 640),
        .init(code: "de", name: "German", native: "Deutsch", downloadMB: 640),
        .init(code: "it", name: "Italian", native: "Italiano", downloadMB: 640),
        .init(code: "nl", name: "Dutch", native: "Nederlands", downloadMB: 640),
        .init(code: "pt", name: "Portuguese", native: "Português", downloadMB: 1255),
    ]
    static func named(_ code: String) -> LanguageOption? { all.first { $0.code == code } }
}

enum Format {
    static func size(mb: Int) -> String {
        mb >= 1000 ? String(format: "%.1f GB", Double(mb) / 1000) : "\(mb) MB"
    }
    static func bytes(_ b: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: b, countStyle: .file)
    }
    static func minutes(_ seconds: Double) -> String {
        if seconds < 50 { return "Less than a minute left" }
        let m = Int((seconds / 60).rounded())
        return m <= 1 ? "About a minute left" : "About \(m) minutes left"
    }
}
