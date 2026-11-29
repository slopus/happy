import Foundation

/// A Happy Cloud server's people as Members shows them: by name, the
/// reader first, each with their picture's ThumbHash where they have one
/// and what they are (an owner, the custom teams they are directly in, or
/// a member).
public struct MemberRow: Equatable, Sendable {
    public var accountId: String
    public var userId: String?
    public var name: String?
    public var photo: String?
    public var owner: Bool
    /// Their direct custom teams, by name, in the server's order.
    public var teams: [String]
    public var isMe: Bool
    /// Not on the cluster yet: what their invite gives them is shown.
    public var arrived: Bool { userId != nil }

    public init(accountId: String, userId: String? = nil, name: String? = nil, photo: String? = nil, owner: Bool = false, teams: [String] = [], isMe: Bool = false) {
        self.accountId = accountId
        self.userId = userId
        self.name = name
        self.photo = photo
        self.owner = owner
        self.teams = teams
        self.isMe = isMe
    }

    /// The rows for `members`, the reader (`me`, a user ID) first, then by
    /// name, the nameless last.
    public static func rows(_ members: [ServerMember], teams: [Team], users: [String: TeamUser], me: String?) -> [MemberRow] {
        let names = Dictionary(teams.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let order = Dictionary(teams.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        let rows = members.map { member -> MemberRow in
            let user = member.userId.flatMap { users[$0] }
            let name = [user?.name, member.name].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
            let direct = member.teams.filter { $0 != Team.owners && $0 != Team.members }
                .sorted { (order[$0] ?? .max, $0) < (order[$1] ?? .max, $1) }
                .map { names[$0]?.name ?? $0 }
            return MemberRow(accountId: member.accountId, userId: member.userId, name: name, photo: user?.photo?.thumbhash, owner: member.owner,
                             teams: direct, isMe: me != nil && member.userId == me)
        }
        return rows.sorted { a, b in
            if a.isMe != b.isMe { return a.isMe }
            switch (a.name, b.name) {
            case (let x?, let y?):
                let order = x.localizedStandardCompare(y)
                return order == .orderedSame ? a.accountId < b.accountId : order == .orderedAscending
            case (.some, nil): return true
            case (nil, .some): return false
            case (nil, nil): return a.accountId < b.accountId
            }
        }
    }
}

/// What Members, Teams, a team's page and the invites sheet read, one
/// page at a time, while it is shown: on appearing, again on each `team.`,
/// `member.` and `invite.` event (`refreshEvents`), and after each change
/// the page makes. Overlapping reads become one follow-up read; a read
/// that fails keeps what was shown, marked stale.
@MainActor
public final class TeamDirectory {
    public enum Page: Equatable, Sendable {
        case members
        case teams
        case team(String)
        case invites
    }
    public enum Failure: Equatable, Sendable { case unavailable, forbidden, missing, signedOut }

    public let page: Page
    public private(set) var members: [ServerMember]?
    public private(set) var teams: [Team]?
    public private(set) var team: TeamPage?
    public private(set) var invites: [ServerInvite]?
    /// Pictures and names by user ID (`GET /v0/users`), kept for the page's life.
    public private(set) var users: [String: TeamUser] = [:]
    public private(set) var failure: Failure?
    public private(set) var reading: Task<Void, Never>?
    public var changed: (() -> Void)?
    /// Members reads the invites too, for its Invites button's count,
    /// where the reader may see them (`members.manage`).
    public var readsInvites = false
    private let client: AgentClient
    private var visible = false
    private var again = false
    private var poll: Task<Void, Never>?

    /// What the server says of teams, people and invites. Nothing is said
    /// when someone joins or an invite is accepted, so a shown page is
    /// also read again every `interval` (`appear`).
    public static let refreshEvents = ["team.", "member.", "invite."]

    public init(client: AgentClient, page: Page, users: [String: TeamUser] = [:]) {
        self.client = client
        self.page = page
        self.users = users
    }

    deinit { reading?.cancel(); poll?.cancel() }

    /// Whether anything has been read yet.
    public var loaded: Bool {
        switch page {
        case .members: members != nil && teams != nil
        case .teams: teams != nil
        case .team: team != nil
        case .invites: invites != nil && teams != nil
        }
    }

    public func appear(interval: Duration = .seconds(15)) {
        visible = true
        refresh()
        guard poll == nil else { return }
        poll = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: interval) } catch { return }
                self?.refresh()
            }
        }
    }

    public func disappear() {
        visible = false
        reading?.cancel(); reading = nil
        poll?.cancel(); poll = nil
        again = false
    }

    /// A team page as a change answered with it, shown at once.
    public func settle(_ page: TeamPage) {
        guard visible, self.page == .team(page.team.id) else { return }
        team = page
        changed?()
    }

    public func refresh() {
        guard visible, failure != .forbidden, failure != .signedOut, failure != .missing else { return }
        guard reading == nil else { again = true; return }
        let client = client, page = page, known = users, readsInvites = readsInvites
        reading = Task { [weak self] in
            do {
                var members: [ServerMember]?, teams: [Team]?, team: TeamPage?, invites: [ServerInvite]?
                switch page {
                case .members:
                    async let listed = client.members()
                    async let all = client.teams()
                    (members, teams) = try await (listed, all)
                    if readsInvites { invites = try? await client.invites() }
                case .teams:
                    teams = try await client.teams()
                case .team(let id):
                    async let read = client.teamPage(id)
                    async let listed = client.members()
                    async let all = client.teams()
                    team = try await read
                    // Who could be added, and the names of the teams people
                    // are in it through: a failed read only hides those.
                    members = try? await listed
                    teams = try? await all
                case .invites:
                    async let listed = client.invites()
                    async let all = client.teams()
                    (invites, teams) = try await (listed, all)
                }
                let ids = (members?.compactMap(\.userId) ?? []) + (team?.members.compactMap(\.userId) ?? [])
                let named = await Self.users(ids, known: known, client: client)
                guard !Task.isCancelled, let self, visible else { return }
                users = named
                if let members { self.members = members }
                if let teams { self.teams = teams }
                if let team { self.team = team }
                if let invites { self.invites = invites }
                failure = nil
            } catch {
                guard !Task.isCancelled, let self, visible else { return }
                switch error {
                case AgentClientError.revoked:
                    failure = .signedOut
                case AgentClientError.status(403, _, _), TeamChangeRefusal.notAllowed:
                    failure = .forbidden
                case AgentClientError.status(404, _, _), TeamChangeRefusal.notFound:
                    failure = .missing
                default:
                    failure = .unavailable
                }
            }
            guard !Task.isCancelled, let self, visible else { return }
            reading = nil
            changed?()
            if again { again = false; refresh() }
        }
    }

    /// Pictures for the user IDs not yet known, 100 a read; a failed read
    /// leaves them without, not the page.
    private nonisolated static func users(_ ids: [String], known: [String: TeamUser], client: AgentClient) async -> [String: TeamUser] {
        let missing = Array(Set(ids).subtracting(known.keys)).sorted()
        guard !missing.isEmpty else { return known }
        var users = known
        var start = 0
        while start < missing.count {
            let chunk = Array(missing[start..<min(start + 100, missing.count)])
            start += 100
            guard let read = try? await client.teamUsers(chunk) else { continue }
            for user in read { users[user.id] = user }
        }
        return users
    }
}
