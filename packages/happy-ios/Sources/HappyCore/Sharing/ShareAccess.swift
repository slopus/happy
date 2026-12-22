import Foundation
import HappyWire

/// What the share extension sends with: one signed-in server's address
/// and the app's current access token there.
/// Never a refresh token: the extension can't renew it, so it can't end the
/// app's sign-in either.
public struct ShareAccess: Codable, Equatable, Sendable {
    public var origin: String
    public var token: String
    public var expiresAt: Date?
    /// For CLI only. Session IDs and unwrapped data keys, no account keys.
    var sessions: [String: Data]?

    /// Paired route material, including any private Tailcat address, stays
    /// with the token. It never passes through the picker snapshot.
    struct Device: Codable, Equatable, Sendable {
        var address: String
        var port: UInt16
        var tunnel: Bool
    }
    var device: Device?

    init(paired value: AgentConnectionCredentials) {
        self.init(origin: value.publicUrl ?? "", token: value.deviceToken, expiresAt: nil)
        device = Device(address: value.address, port: value.port, tunnel: value.tailcatAvailable != false)
    }

    public func transport() -> any AgentTransport {
        AgentHTTPTransport(address: device?.address ?? "", port: device?.port ?? 0,
                           publicUrl: origin.isEmpty ? nil : origin, tailcatAvailable: device?.tunnel == true)
    }

    static let relayPrefix = "cli:"
    func valid(for id: String) -> Bool {
        guard id.hasPrefix(Self.relayPrefix) == (sessions != nil) else { return false }
        if let device {
            guard sessions == nil else { return false }
            if !origin.isEmpty { return (try? AgentOrigin(origin)) != nil }
            return device.tunnel && !device.address.isEmpty && device.port > 0
        }
        if sessions != nil {
            guard let url = URL(string: origin), url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return false }
            return true
        }
        return (try? AgentOrigin(origin)) != nil
    }

    public init(origin: String, token: String, expiresAt: Date?) {
        self.origin = origin; self.token = token; self.expiresAt = expiresAt
    }

    /// How long a token must still have for a send to start.
    static let margin: TimeInterval = 60

    public func isLive(at now: Date) -> Bool { !token.isEmpty && (expiresAt.map { $0.timeIntervalSince(now) > Self.margin } ?? true) }
}

/// Where the extension's credential comes from. The one piece to replace
/// for another way of signing the extension in.
public protocol ShareAccessSource: Sendable {
    /// What to send to the connection `id` with now. Throws `ShareError.openHappy`
    /// when there is none that still works.
    func access(for id: String) async throws -> ShareAccess
}

/// The app's side: it writes what the source reads.
public protocol ShareAccessStore: Sendable {
    func save(_ access: ShareAccess, for id: String)
    func remove(_ id: String)
    /// Removes every one but these connections'.
    func keep(_ ids: Set<String>)
}

public enum ShareError: Error, Equatable, Sendable {
    /// The access token is missing, over or refused: the app gets another
    /// as it opens.
    case openHappy
}

/// The access tokens in a Keychain group the app and its extension share:
/// on this device only, never in iCloud Keychain or a backup restored
/// elsewhere, readable once the phone was unlocked.
public struct KeychainShareAccessStore: ShareAccessStore, ShareAccessSource {
    static let service = "happy-ios:share-access"
    private let backend: any AccountKeychainBackend
    private let now: @Sendable () -> Date

    public init(backend: any AccountKeychainBackend, now: @escaping @Sendable () -> Date = Date.init) {
        self.backend = backend; self.now = now
    }

    private func query(_ id: String) -> KeychainItemQuery {
        KeychainItemQuery(service: Self.service, account: Data(id.utf8), generic: Data(id.utf8))
    }

    /// One that can't be written is removed: an old token is worse than none.
    public func save(_ access: ShareAccess, for id: String) {
        guard access.valid(for: id), let data = try? JSONEncoder().encode(access) else { return remove(id) }
        do {
            if try backend.add(query(id), data: data, accessibility: .afterFirstUnlockThisDeviceOnly) == .duplicate {
                try backend.update(query(id), data: data, accessibility: .afterFirstUnlockThisDeviceOnly)
            }
        } catch { remove(id) }
    }

    public func remove(_ id: String) { try? backend.removeAccount(query(id)) }

    public func keep(_ ids: Set<String>) {
        for id in (try? backend.accounts(service: Self.service)) ?? [] where !id.hasPrefix(ShareAccess.relayPrefix) && !ids.contains(id) { remove(id) }
    }

    public func keepCLI(_ ids: Set<String>) {
        for id in (try? backend.accounts(service: Self.service)) ?? [] where id.hasPrefix(ShareAccess.relayPrefix) && !ids.contains(id) { remove(id) }
    }

    public func access(for id: String) async throws -> ShareAccess {
        guard let data = try? backend.copyData(query(id)), let access = try? JSONDecoder().decode(ShareAccess.self, from: data),
              // Only to the canonical HTTPS origin recorded with the token.
              access.valid(for: id), access.isLive(at: now()) else { throw ShareError.openHappy }
        return access
    }
}

/// One server while the share sheet's picker stands: its list as it is
/// now, and its avatars.
public final class ShareConnection: Sendable {
    public let client: AgentClient
    private let transport: any AgentTransport

    public init(_ access: ShareAccess, makeTransport: @Sendable (ShareAccess) -> any AgentTransport) {
        transport = makeTransport(access)
        client = AgentClient(transport: transport, token: access.token, signsIn: access.device == nil)
    }

    /// `server`'s chats, brought up to date; nil where it can't be reached.
    public func chats(of server: ShareSnapshot.Server) async -> ChatPicker? {
        guard let list = try? await client.joinedChannels() else { return nil }
        let members = (try? await client.members()) ?? []
        let people = members.compactMap { member in member.userId.flatMap { id in member.name.map { TeamUser(id: id, name: $0) } } }
        return server.picker.updated(channels: list.channels, members: people, me: server.userId) {
            HappyReferences.plain($0, server: server.origin, view: References().view)
        }
    }

    public func close() { Task { [transport] in await transport.close() } }
}
