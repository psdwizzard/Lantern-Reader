import Foundation

/// The free Hugging Face step that unlocks voice copying (the cloning weights are gated).
/// The token lives only in Lantern's own HF_HOME (`huggingface/token`, mode 600), where
/// huggingface_hub in the server finds it. It is never printed or logged.
enum HuggingFace {
    enum Check: Equatable {
        case ok(user: String)
        case badToken          // not a working token
        case needsAgreement    // token works, but the terms on the model page aren't accepted yet
        case offline
        case other(String)
    }

    static var hasToken: Bool { (try? String(contentsOf: Paths.hfToken, encoding: .utf8))?.isEmpty == false }

    static func savedToken() -> String? {
        (try? String(contentsOf: Paths.hfToken, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func save(token: String) throws {
        Paths.ensure(Paths.hfHome)
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
        try? FileManager.default.removeItem(at: Paths.hfToken)
        guard FileManager.default.createFile(atPath: Paths.hfToken.path, contents: Data(t.utf8),
                                             attributes: [.posixPermissions: 0o600]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Paths.hfToken.path)
    }

    static func forget() { try? FileManager.default.removeItem(at: Paths.hfToken) }

    /// Is this a token, and can it download the gated voice-copying model?
    static func verify(token: String) async -> Check {
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count >= 8 else { return .badToken }
        var who = URLRequest(url: URL(string: "https://huggingface.co/api/whoami-v2")!, timeoutInterval: 15)
        who.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        let user: String
        do {
            let (data, resp) = try await URLSession.shared.data(for: who)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if code == 401 { return .badToken }
            guard code == 200 else { return .other("Hugging Face answered \(code).") }
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            user = obj?["name"] as? String ?? "you"
        } catch { return isOffline(error) ? .offline : .other(error.localizedDescription) }

        var probe = URLRequest(url: Config.hfGatedProbe, timeoutInterval: 20)
        probe.httpMethod = "HEAD"
        probe.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        do {
            let (_, resp) = try await URLSession.shared.data(for: probe)
            switch (resp as? HTTPURLResponse)?.statusCode ?? 0 {
            case 200...399: return .ok(user: user)
            case 401, 403: return .needsAgreement
            case let c: return .other("Hugging Face answered \(c).")
            }
        } catch { return isOffline(error) ? .offline : .other(error.localizedDescription) }
    }

    private static func isOffline(_ e: Error) -> Bool {
        guard let u = e as? URLError else { return false }
        return [.notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost,
                .timedOut, .dnsLookupFailed].contains(u.code)
    }

    // MARK: OAuth device flow (used when HF_OAUTH_CLIENT_ID was set at build time)

    struct DeviceCode {
        let deviceCode: String
        let userCode: String
        let verificationURL: URL
        let interval: Int
        let expires: Date
    }

    enum DeviceError: Error { case denied, expired, failed(String) }

    static var deviceFlowAvailable: Bool { !Config.hfOAuthClientID.isEmpty }

    static func startDeviceFlow() async throws -> DeviceCode {
        let obj = try await postForm("https://huggingface.co/oauth/device", [
            "client_id": Config.hfOAuthClientID,
            "scope": "openid profile read-repos gated-repos",
        ])
        guard let device = obj["device_code"] as? String, let user = obj["user_code"] as? String else {
            throw DeviceError.failed((obj["error_description"] ?? obj["error"]) as? String ?? "No code")
        }
        let uri = (obj["verification_uri_complete"] ?? obj["verification_uri"]) as? String ?? "https://huggingface.co/oauth/device"
        return DeviceCode(deviceCode: device, userCode: user, verificationURL: URL(string: uri)!,
                          interval: obj["interval"] as? Int ?? 5,
                          expires: Date().addingTimeInterval(Double(obj["expires_in"] as? Int ?? 900)))
    }

    /// Polls until the person approves in the browser. Returns the access token.
    static func pollDeviceFlow(_ code: DeviceCode) async throws -> String {
        var interval = code.interval
        while Date() < code.expires {
            try await Task.sleep(nanoseconds: UInt64(interval) * 1_000_000_000)
            let obj = try await postForm("https://huggingface.co/oauth/token", [
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                "device_code": code.deviceCode,
                "client_id": Config.hfOAuthClientID,
            ])
            if let token = obj["access_token"] as? String { return token }
            switch obj["error"] as? String {
            case "authorization_pending": continue
            case "slow_down": interval += 5
            case "access_denied": throw DeviceError.denied
            case "expired_token": throw DeviceError.expired
            case let e: throw DeviceError.failed(e ?? "unknown")
            }
        }
        throw DeviceError.expired
    }

    private static func postForm(_ url: String, _ fields: [String: String]) async throws -> [String: Any] {
        var req = URLRequest(url: URL(string: url)!, timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        var allowed = CharacterSet.alphanumerics; allowed.insert(charactersIn: "-._~")
        req.httpBody = Data(fields.map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: allowed) ?? $1)" }
            .joined(separator: "&").utf8)
        let (data, _) = try await URLSession.shared.data(for: req)
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}
