import Foundation
import HappyWire

/// The phone asking Happy Cloud for credentials. Only a hardware model,
/// never the person's device name, and the same optional installation ID
/// that already identifies this phone in its environment reports.
struct CloudDevice: Encodable, Sendable {
    let platform = "ios"
    let deviceKind: String
    let model, osVersion, appVersion: String
    let deviceId: String?

    init(tablet: Bool, model: String, osVersion: String, appVersion: String, deviceId: String?) {
        func field(_ text: String, _ limit: Int, fallback: String) -> String {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, trimmed.utf16.count <= limit,
                  !trimmed.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return fallback }
            return trimmed
        }
        self.deviceKind = tablet ? "tablet" : "phone"
        self.model = field(model, 100, fallback: tablet ? "iPad" : "iPhone")
        self.osVersion = field(osVersion, 64, fallback: "unknown")
        self.appVersion = field(appVersion, 40, fallback: "unknown")
        self.deviceId = deviceId.flatMap { id in
            let value = id.trimmingCharacters(in: .whitespacesAndNewlines)
            guard (1...64).contains(value.utf8.count), value.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
            return value
        }
    }

    var header: String? { (try? JSONEncoder().encode(self)).map(CanonicalBase64URL.encode) }

    /// The hardware model (`iPhone17,1`), the simulated one in a
    /// simulator; nil off iOS.
    static var machine: String? {
        #if os(iOS)
        #if targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"]
        #else
        var system = utsname()
        guard uname(&system) == 0 else { return nil }
        return withUnsafeBytes(of: system.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        #endif
        #else
        return nil
        #endif
    }

    static var current: CloudDevice {
        let model = machine ?? "iPhone"
        var deviceId: String?
        #if os(iOS)
        deviceId = ExpoInstallationID.existing()?.lowercased()
        #endif
        let os = ProcessInfo.processInfo.operatingSystemVersion
        return CloudDevice(tablet: model.hasPrefix("iPad"), model: model, osVersion: "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
                           appVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "", deviceId: deviceId)
    }
}

extension HTTPRequest {
    /// Called only by the sign-in clients, whose transport refuses redirects.
    /// In particular, a server's own OAuth token URL and the accounts relay
    /// must never get either of these headers.
    func cloudCredentials(onboarding: ComputerSignIn.Intent? = nil) -> HTTPRequest {
        guard method == "POST", let origin = OAuthOrigin(url.absoluteString), origin == OAuthOrigin(HappyCloud.api),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return self }
        let path = url.path
        guard path == "/token" || path == "/v1/session" || path == "/v1/phone-pairing/redeem" || path == "/v1/device-grants"
                || (path.hasPrefix("/v1/servers/") && path.hasSuffix("/token") && path.split(separator: "/").count == 4) else { return self }
        var request = self
        request.headers["Happy-Device"] = CloudDevice.current.header
        if path == "/v1/device-grants" { request.headers["Happy-Onboarding"] = onboarding?.rawValue }
        return request
    }
}
