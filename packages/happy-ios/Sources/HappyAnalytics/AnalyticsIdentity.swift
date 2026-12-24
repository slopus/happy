import Foundation
import HappyCore
import HappyCrypto
import HappyWire

/// Who an event is about: the catalog's `identity` section, as the common
/// `happy_identity`, `account_kind`, `connection_hash` and `member_role`.
/// Made on the phone from the account's own ids, never sent as they are:
/// a Happy Cloud server and its member, or a computer's agent, go hashed
/// (`hash`); a Happy relay account's `anonId` goes as it is, as it already
/// can't be matched to the account; a team server sends nothing of itself.
/// A nil `identity` is the install id, which only the engine holds.
public struct AnalyticsIdentity: Equatable, Sendable {
    public var kind: AnalyticsEvent.AccountKind
    /// Nil while the account has nothing of its own to send: the install id.
    public var identity: String?
    public var connectionHash: String?
    public var role: AnalyticsEvent.MemberRole?

    public static let none = AnalyticsIdentity(kind: .none)
    /// A self-hosted team server: its operator didn't agree to Happy seeing
    /// it, so nothing of it is hashed or sent.
    public static let teamServer = AnalyticsIdentity(kind: .teamServer)

    init(kind: AnalyticsEvent.AccountKind, identity: String? = nil, connectionHash: String? = nil, role: AnalyticsEvent.MemberRole? = nil) {
        self.kind = kind; self.identity = identity; self.connectionHash = connectionHash; self.role = role
    }

    /// A Happy Cloud server, by its health `instanceId` and the server's
    /// user id for the person (none until they save a profile there), and
    /// whether `GET /v0/permissions` says they own it (nil until read).
    /// With no server id it is no server's: no hash and no role.
    public static func cloud(serverId: String?, userId: String?, owner: Bool?) -> AnalyticsIdentity {
        let server = serverId.flatMap { isId($0) ? $0 : nil }
        let user = userId.flatMap { isId($0) ? $0 : nil }
        return AnalyticsIdentity(
            kind: .happyCloud,
            identity: server.flatMap { server in user.map { hash("happy-identity:cloud:\(server):\($0)") } },
            connectionHash: server.map { hash("happy-connection:cloud:\($0)") },
            role: server == nil ? nil : owner.map { $0 ? .owner : .member })
    }

    /// A Happy relay account, by its `anonId`, sent as it is; none (a
    /// relay flow that failed) is the install id.
    public static func relay(anonId: String?) -> AnalyticsIdentity {
        AnalyticsIdentity(kind: .happyRelay, identity: anonId.flatMap { $0.wholeMatch(of: /[0-9a-f]{16}/) != nil ? $0 : nil })
    }

    /// An account-making flow's event whose account isn't known by its ids
    /// (catalog `identity.flow_accounts`): its kind, with the install id
    /// and nothing else.
    public static func flow(_ kind: AnalyticsEvent.AccountKind) -> AnalyticsIdentity {
        AnalyticsIdentity(kind: kind)
    }

    /// A Happy Agent reached with no account, by its health `instanceId`
    /// (none from an older one).
    public static func computer(agentId: String?) -> AnalyticsIdentity {
        let agent = agentId.flatMap { isId($0) ? $0 : nil }
        return AnalyticsIdentity(kind: .myComputer, identity: agent.map { hash("happy-identity:agent:\($0)") },
                                 connectionHash: agent.map { hash("happy-connection:agent:\($0)") })
    }

    /// `H(x)`: the lowercase hex SHA-256 of `text`'s UTF-8 bytes, its first
    /// 32 characters.
    public static func hash(_ text: String) -> String {
        String(Hashing.sha256(Data(text.utf8)).hexString.prefix(32))
    }

    /// A server's, user's or agent's id as the catalog's `identity.ids`
    /// define them; any other is unknown.
    static func isId(_ id: String) -> Bool {
        id.wholeMatch(of: /[a-z][a-z0-9]{23}/) != nil
    }

    /// The common properties; `happy_identity` left for the engine to fill
    /// with the install id when the account has none of its own.
    var properties: [String: JSONValue] {
        var out: [String: JSONValue] = [
            "account_kind": .word(kind), "connection_hash": connectionHash.map(JSONValue.string) ?? .null, "member_role": .word(role),
        ]
        if let identity { out["happy_identity"] = .string(identity) }
        return out
    }
}

/// Which account an event belongs to (catalog `identity.event_account`):
/// the one the action happened in, else the one on screen.
public enum EventAccount: Equatable, Sendable {
    /// The account on screen, or none.
    case shown
    /// An agent connection, by its id on this phone: a server or a computer.
    case connection(String)
    /// A flow's account known by its kind alone (`identity.flow_accounts`):
    /// the Happy Cloud account on no server, a relay account that wasn't
    /// made, a team server not kept.
    case flow(AnalyticsEvent.AccountKind)
    case none

    /// The Happy Cloud account, signed in to but on no server here.
    public static let cloudAccount = EventAccount.flow(.happyCloud)
}
