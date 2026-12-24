import Foundation
import HappyWire

/// One device signed in to the person's Happy account, as
/// `GET /v0/me/devices` lists it (desktop's Settings › Devices): an
/// install or a family of sessions, with when it last used the account,
/// to the server's 15 minutes.
public struct AccountDevice: Equatable, Sendable {
    public enum Kind: String, Sendable { case phone, tablet, desktop, web }

    /// `i-<install id>` or `f-<family id>`: opaque, stable.
    public var id: String
    /// The device making the request: this phone.
    public var current: Bool
    public var name: String?
    public var kind: Kind?
    /// `macos`, `windows`, `linux`, `ios`, `android`, or another the server names.
    public var platform: String?
    public var model: String?
    public var osVersion: String?
    public var appVersion: String?
    /// The Happy Cloud servers it is signed in to, by name.
    public var servers: [String]
    /// It holds an account-level session too.
    public var account: Bool
    public var lastUsedAt: Date?

    public init(id: String, current: Bool = false, name: String? = nil, kind: Kind? = nil, platform: String? = nil, model: String? = nil,
                osVersion: String? = nil, appVersion: String? = nil, servers: [String] = [], account: Bool = false, lastUsedAt: Date? = nil) {
        self.id = id
        self.current = current
        self.name = name
        self.kind = kind
        self.platform = platform
        self.model = model
        self.osVersion = osVersion
        self.appVersion = appVersion
        self.servers = servers
        self.account = account
        self.lastUsedAt = lastUsedAt
    }

    /// The server keeps last use to this; anything newer reads "Active now".
    public static let precision: TimeInterval = 15 * 60

    /// `{ devices: [{ id, current, name, kind, platform, model, osVersion,
    /// appVersion, servers: [{ id, name }], account, lastUsedAt }] }`, in the
    /// server's order (most recently used first); nil for an answer with no list.
    public static func read(_ answer: JSONValue) -> [AccountDevice]? {
        guard let devices = answer["devices"]?.arrayValue else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        return devices.compactMap { device in
            guard let id = device["id"]?.stringValue, !id.isEmpty else { return nil }
            func text(_ key: String) -> String? {
                guard let value = device[key]?.stringValue?.trimmingCharacters(in: .whitespaces), !value.isEmpty else { return nil }
                return value
            }
            return AccountDevice(
                id: id,
                current: device["current"]?.boolValue == true,
                name: text("name"),
                kind: text("kind").flatMap(Kind.init(rawValue:)),
                platform: text("platform"),
                model: text("model"),
                osVersion: text("osVersion"),
                appVersion: text("appVersion"),
                servers: (device["servers"]?.arrayValue ?? []).compactMap { server in
                    guard let name = server["name"]?.stringValue, !name.isEmpty else { return nil }
                    return name
                },
                account: device["account"]?.boolValue == true,
                lastUsedAt: text("lastUsedAt").flatMap { iso.date(from: $0) ?? plain.date(from: $0) }
            )
        }
    }

    /// How desktop names a platform; nil for one it doesn't know, whose own word is shown.
    public static func platformName(_ platform: String) -> String? {
        switch platform.lowercased() {
        case "macos", "darwin": "macOS"
        case "windows", "win32": "Windows"
        case "linux": "Linux"
        case "ios": "iOS"
        case "ipados": "iPadOS"
        case "android": "Android"
        default: nil
        }
    }
}

/// What reading the devices came to.
public enum AccountDevicesRead: Equatable, Sendable {
    case loaded([AccountDevice])
    /// 503 `unavailable`: the server's directory is kept elsewhere.
    case unavailable
    /// 404: a server from before the list.
    case unsupported
    case failed
}

/// Where Settings › Devices reads the account's devices.
public protocol AccountDevicesSource: Sendable {
    func read() async -> AccountDevicesRead
}

public struct LiveAccountDevices: AccountDevicesSource {
    let client: AgentClient

    public init(client: AgentClient) { self.client = client }

    public func read() async -> AccountDevicesRead {
        do {
            guard let devices = AccountDevice.read(try await client.accountDevices()) else { return .failed }
            return .loaded(devices)
        } catch AgentClientError.status(503, _, _) {
            return .unavailable
        } catch AgentClientError.status(404, _, _) {
            return .unsupported
        } catch {
            return .failed
        }
    }
}

/// A fixed answer, for tests and screenshots.
public struct FixtureAccountDevices: AccountDevicesSource {
    public var answer: AccountDevicesRead

    public init(_ answer: AccountDevicesRead) { self.answer = answer }

    public func read() async -> AccountDevicesRead { answer }
}

extension AgentClient {
    /// Whether the server lists the account's devices (`capabilities.accountDevices`).
    public func servesAccountDevices() async -> Bool {
        (try? await served())?["capabilities"]?["accountDevices"]?.boolValue == true
    }

    /// `GET /v0/me/devices`: everywhere the person's Happy account is signed in.
    public func accountDevices() async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/me/devices")
    }
}
