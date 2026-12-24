import Foundation
import HappyWire

/// An invite to a Happy Cloud server (`POST /v0/invites`), as made: its
/// link is shown once, to whoever made it. `deliveryStatus` says whether
/// an email invite's email went out ("failed" when it didn't); nil for a
/// link.
public struct TeamInvite: Decodable, Equatable, Sendable {
    public var id: String
    public var link: String?
    public var role: String?
    public var deliveryStatus: String?

    public init(id: String, link: String?, role: String? = nil, deliveryStatus: String? = nil) {
        self.id = id
        self.link = link
        self.role = role
        self.deliveryStatus = deliveryStatus
    }

    public var emailFailed: Bool { deliveryStatus == "failed" }
}

/// Why an invite wasn't made.
public enum TeamInviteRefusal: Error, Equatable, Sendable {
    /// The server can't send email (`503 email_not_configured`): a link
    /// invite, shared by hand, still works.
    case emailNotConfigured
    /// The server has no invite route.
    case unsupported
    /// Refused as it was asked: an address it won't take, a role.
    case refused(String?)
}

/// An invite as `GET /v0/invites` lists it (`members.manage`), newest
/// first: by email or a link, what it gives, and how it stands. Never its
/// link, which only its maker saw.
public struct ServerInvite: Decodable, Equatable, Sendable {
    public enum Status: String, Sendable { case pending, accepted, expired, exhausted, revoked }
    /// How the invites sheet groups them: waiting, used, or over.
    public enum Stage: Sendable { case pending, accepted, ended }

    public var id: String
    public var email: String?
    public var status: Status
    /// The custom teams it puts them in.
    public var teams: [String]
    public var owner: Bool
    /// When it was made and when it ends, as the server writes them (ISO 8601).
    public var createdAt: String?
    public var expiresAt: String?
    public var acceptedAt: String?
    public var uses: Int?
    public var maxUses: Int?
    /// `failed` when an email invite's email didn't go out.
    public var deliveryStatus: String?
    /// When its email last went out; nil for a link.
    public var lastSentAt: String?

    public init(id: String, email: String? = nil, status: Status = .pending, teams: [String] = [], owner: Bool = false, createdAt: String? = nil,
                expiresAt: String? = nil, acceptedAt: String? = nil, uses: Int? = nil, maxUses: Int? = nil, deliveryStatus: String? = nil,
                lastSentAt: String? = nil) {
        self.id = id
        self.email = email
        self.status = status
        self.teams = teams
        self.owner = owner
        self.createdAt = createdAt
        self.expiresAt = expiresAt
        self.acceptedAt = acceptedAt
        self.uses = uses
        self.maxUses = maxUses
        self.deliveryStatus = deliveryStatus
        self.lastSentAt = lastSentAt
    }

    enum CodingKeys: String, CodingKey { case id, email, status, teams, owner, createdAt, expiresAt, acceptedAt, uses, maxUses, deliveryStatus, lastSentAt }

    /// A status it doesn't know is over: nothing offers to revoke it.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        func optional<T: Decodable>(_ key: CodingKeys) -> T? { (try? container.decodeIfPresent(T.self, forKey: key)) ?? nil }
        id = try container.decode(String.self, forKey: .id)
        email = optional(.email).flatMap { (text: String) in text.isEmpty ? nil : text }
        status = optional(.status).flatMap(Status.init(rawValue:)) ?? .expired
        teams = (optional(.teams) as [Lossy<String>]?)?.compactMap(\.value) ?? []
        owner = optional(.owner) ?? false
        createdAt = optional(.createdAt)
        expiresAt = optional(.expiresAt)
        acceptedAt = optional(.acceptedAt)
        uses = optional(.uses)
        maxUses = optional(.maxUses)
        deliveryStatus = optional(.deliveryStatus)
        lastSentAt = optional(.lastSentAt)
    }

    public var stage: Stage {
        switch status {
        case .pending: .pending
        case .accepted: .accepted
        case .expired, .exhausted, .revoked: .ended
        }
    }

    public var isLink: Bool { email == nil }

    /// A time as the server writes it, with or without its milliseconds.
    public static func date(_ text: String?) -> Date? {
        guard let text else { return nil }
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }
    public var emailFailed: Bool { deliveryStatus == "failed" }

    /// The server sends an email again only a minute after the last one.
    public static let resendAfter: TimeInterval = 60

    /// Whether its email may go out again at `now`: a pending email
    /// invite whose last email is a minute old.
    public func resendable(at now: Date = Date()) -> Bool {
        guard stage == .pending, !isLink else { return false }
        guard let sent = Self.date(lastSentAt) else { return true }
        return now.timeIntervalSince(sent) >= Self.resendAfter
    }
}

public extension AgentClient {
    /// Invites `email`, or makes a link anyone may join by when nil, into
    /// `teams` (custom ones; none for `members` alone), as an owner when
    /// `owner`, which only an owner may.
    func invite(email: String?, teams: [String] = [], owner: Bool = false, mutationId: String = ClientID.make()) async throws -> TeamInvite {
        struct Response: Decodable { var invite: TeamInvite }
        var body: [String: JSONValue] = ["mutationId": .string(mutationId)]
        if let email { body["email"] = .string(email) }
        if !teams.isEmpty { body["teams"] = .array(teams.map(JSONValue.string)) }
        if owner { body["owner"] = .bool(true) }
        do {
            return try await decode(Response.self, "POST", "/v0/invites", json: .object(body)).invite
        } catch AgentClientError.status(503, "email_not_configured", _) {
            throw TeamInviteRefusal.emailNotConfigured
        } catch AgentClientError.status(404, _, _), AgentClientError.status(405, _, _) {
            throw TeamInviteRefusal.unsupported
        } catch AgentClientError.status(let status, _, let message) where (400..<500).contains(status) && status != 401 {
            throw TeamInviteRefusal.refused(message)
        }
    }

    /// The server's invites, whatever their status; one it can't read is
    /// left out.
    func invites() async throws -> [ServerInvite] {
        struct Response: Decodable { let invites: [Lossy<ServerInvite>] }
        return try await decode(Response.self, "GET", "/v0/invites").invites.compactMap(\.value)
    }

    /// Revokes an invite: its link stops working. Someone who joined by it
    /// stays.
    func revokeInvite(_ inviteId: String) async throws {
        _ = try await send("DELETE", "/v0/invites/\(Self.escape(inviteId))")
    }

    /// Emails a pending email invite again, under a fresh link.
    func resendInvite(_ inviteId: String) async throws -> TeamInvite {
        struct Response: Decodable { var invite: TeamInvite }
        return try await decode(Response.self, "POST", "/v0/invites/\(Self.escape(inviteId))/resend").invite
    }
}

/// An email address as far as it can be told while typing: something,
/// an @, and a domain with a dot in it.
public enum EmailAddress {
    public static func looksValid(_ text: String) -> Bool {
        let parts = text.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty, !text.contains(where: \.isWhitespace) else { return false }
        let domain = parts[1].split(separator: ".", omittingEmptySubsequences: false)
        return domain.count >= 2 && domain.allSatisfy { !$0.isEmpty }
    }
}
