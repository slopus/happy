import Foundation

/// A team on a Happy Cloud server (`GET /v0/teams`, happy-cluster
/// docs/teams.md): a named group of the server's people holding
/// permissions. `owners` (everyone with the owner flag) and `members`
/// (everyone) are derived; the rest are the server's own, and may hold
/// other teams, whose people are then in them too.
public struct Team: Decodable, Equatable, Sendable {
    public enum Kind: String, Sendable { case owners, members, custom }

    public static let owners = "owners"
    public static let members = "members"

    public var id: String
    public var kind: Kind
    public var name: String
    /// The teams directly inside it.
    public var teams: [String]
    public var description: String
    /// Its colour name (`gray` when unset).
    public var color: String
    /// The accounts directly in it: the owners for `owners`, nil for
    /// `members` (everyone) and from a server that doesn't say.
    public var people: [String]?
    /// Everyone in it, through the teams inside it too; nil where the
    /// server doesn't say.
    public var memberCount: Int?
    /// The permissions it gives on its own; owners hold every one anyway.
    public var permissions: [String]
    /// What a rename or deletion names (`If-Match`); nil from a server
    /// before teams, whose roles can't be changed here.
    public var version: String?
    /// Its picture's digest; nil without one.
    public var imageDigest: String?
    /// The server keeps pictures for teams: it says `image`, null or not.
    public var servesImage: Bool

    public init(id: String, kind: Kind = .custom, name: String, teams: [String] = [], description: String = "", color: String = "gray",
                people: [String]? = nil, memberCount: Int? = nil, permissions: [String] = [], version: String? = nil,
                imageDigest: String? = nil, servesImage: Bool = false) {
        self.id = id
        self.kind = kind
        self.name = name
        self.teams = teams
        self.description = description
        self.color = color
        self.people = people
        self.memberCount = memberCount
        self.permissions = permissions
        self.version = version
        self.imageDigest = imageDigest
        self.servesImage = servesImage
    }

    enum CodingKeys: String, CodingKey { case id, kind, name, teams, description, color, people, memberCount, permissions, version, image }
    private struct Picture: Decodable { var digest: String }

    /// A kind it doesn't know is the server's own; a name it can't read is
    /// the ID.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        kind = (try? container.decodeIfPresent(String.self, forKey: .kind)).flatMap { $0.flatMap(Kind.init(rawValue:)) }
            ?? (id == Self.owners ? .owners : id == Self.members ? .members : .custom)
        name = (try? container.decodeIfPresent(String.self, forKey: .name)).flatMap { $0 } ?? id
        teams = ((try? container.decodeIfPresent([Lossy<String>].self, forKey: .teams)) ?? nil)?.compactMap(\.value) ?? []
        description = (try? container.decodeIfPresent(String.self, forKey: .description)).flatMap { $0 } ?? ""
        color = (try? container.decodeIfPresent(String.self, forKey: .color)).flatMap { $0 } ?? "gray"
        people = ((try? container.decodeIfPresent([Lossy<String>].self, forKey: .people)) ?? nil)?.compactMap(\.value)
        memberCount = (try? container.decodeIfPresent(Int.self, forKey: .memberCount)) ?? nil
        permissions = ((try? container.decodeIfPresent([Lossy<String>].self, forKey: .permissions)) ?? nil)?.compactMap(\.value) ?? []
        version = (try? container.decodeIfPresent(String.self, forKey: .version)) ?? nil
        imageDigest = ((try? container.decodeIfPresent(Picture.self, forKey: .image)) ?? nil)?.digest
        servesImage = container.contains(.image)
    }

    /// Its picture as its rows draw it, read again when it changes (its
    /// digest is in the path); nil for its glyph.
    public var mark: Row.Mark? {
        imageDigest.map { .image(path: EntityIconTarget.team(id).path + "?v=" + AgentClient.escape($0), thumbhash: nil) }
    }

    /// `owners` or `members`: made from the server's people, so nobody
    /// renames, deletes or changes who is in them.
    public var builtIn: Bool { kind != .custom }

    /// The custom teams `teamId` is directly inside.
    public static func outside(_ teamId: String, in teams: [Team]) -> [Team] {
        teams.filter { $0.kind == .custom && $0.teams.contains(teamId) }
    }

    /// What being in `teamId` gives (docs/teams.md 3.5, hc-core `gives`):
    /// its own permissions and those of every custom team holding it,
    /// transitively; nil for `owners`, which gives everything. Only custom
    /// teams hold others.
    public static func gives(_ teamId: String, in teams: [Team]) -> Set<String>? {
        if teamId == owners { return nil }
        var gives: Set<String> = []
        var seen: Set<String> = []
        var queue = [teamId]
        while let id = queue.popLast() {
            guard seen.insert(id).inserted, let team = teams.first(where: { $0.id == id }) else { continue }
            gives.formUnion(team.permissions)
            queue += teams.filter { $0.kind == .custom && $0.teams.contains(id) }.map(\.id)
        }
        return gives
    }
}

extension Permissions {
    /// Whether they may put someone in `teamId`: the server refuses a
    /// team giving what they don't hold themselves (`not_held`), except
    /// to an owner.
    public func mayGive(_ teamId: String, in teams: [Team]) -> Bool {
        if owner { return true }
        guard var gives = Team.gives(teamId, in: teams) else { return false }
        // The server reads only the permissions its catalog has.
        if !known.isEmpty { gives.formIntersection(known) }
        return gives.isSubset(of: granted)
    }
}

/// Someone on a Happy Cloud server as `GET /v0/members` lists them: the
/// custom teams they are directly in and their owner flag. A server from
/// before teams says only `role` (`owner`, `admin`, `member`, `viewer`
/// or a role it made), read as the same two: an owner, and a role of the
/// server's own as the team it became.
public struct ServerMember: Decodable, Equatable, Sendable {
    public var accountId: String
    public var userId: String?
    public var name: String?
    public var teams: [String]
    public var owner: Bool
    /// When they joined, as the server writes it (ISO 8601); nil where it
    /// doesn't know.
    public var joinedAt: String?

    public init(accountId: String, userId: String? = nil, name: String? = nil, teams: [String] = [], owner: Bool = false, joinedAt: String? = nil) {
        self.accountId = accountId
        self.userId = userId
        self.name = name
        self.teams = teams
        self.owner = owner
        self.joinedAt = joinedAt
    }

    enum CodingKeys: String, CodingKey { case accountId, userId, name, teams, owner, role, joinedAt }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        accountId = try container.decode(String.self, forKey: .accountId)
        userId = (try? container.decodeIfPresent(String.self, forKey: .userId)) ?? nil
        name = (try? container.decodeIfPresent(String.self, forKey: .name)) ?? nil
        let role = (try? container.decodeIfPresent(String.self, forKey: .role)) ?? nil
        owner = ((try? container.decodeIfPresent(Bool.self, forKey: .owner)) ?? nil) ?? (role == "owner")
        teams = ((try? container.decodeIfPresent([Lossy<String>].self, forKey: .teams)) ?? nil)?.compactMap(\.value)
            ?? role.map { ["owner", "member", "viewer"].contains($0) ? [] : [$0] } ?? []
        joinedAt = (try? container.decodeIfPresent(String.self, forKey: .joinedAt)) ?? nil
    }
}

/// What someone is on a server, for showing: an owner or not, and the
/// custom teams they are in, by name.
public struct TeamStanding: Equatable, Sendable {
    public var owner: Bool
    /// Every custom team they are in, directly or because a team they are
    /// in (`owners` and `members` among them) is inside it, in the
    /// server's order (by name). One the list doesn't have, made or
    /// deleted since, comes last by its ID.
    public var teams: [String]

    public init(owner: Bool, teams: [String] = []) {
        self.owner = owner
        self.teams = teams
    }

    /// `member`'s standing among `teams`, flattened as the server does
    /// (`hc_core::team::effective`): only custom teams hold teams, and a
    /// cycle ends.
    public init(_ member: ServerMember, teams: [Team]) {
        var inside: Set<String> = Set(member.teams).union([Team.members])
        if member.owner { inside.insert(Team.owners) }
        var grew = true
        while grew {
            grew = false
            for team in teams where team.kind == .custom && !inside.contains(team.id) && team.teams.contains(where: inside.contains) {
                inside.insert(team.id)
                grew = true
            }
        }
        let known = teams.filter { $0.kind == .custom && inside.contains($0.id) }
        let ids = Set(teams.map(\.id))
        let unknown = member.teams.filter { !ids.contains($0) && $0 != Team.owners && $0 != Team.members }
        self.init(owner: member.owner, teams: known.map(\.name) + unknown)
    }
}

extension AgentClient {
    /// The server's teams: `owners`, `members`, then its own by name. A
    /// server from before teams has its roles instead (`GET /v0/roles`,
    /// deprecated), read as the teams they became; drop that once every
    /// server has teams. A team it can't read is left out.
    public func teams() async throws -> [Team] {
        struct Response: Decodable { let teams: [Lossy<Team>] }
        do {
            return try await decode(Response.self, "GET", "/v0/teams").teams.compactMap(\.value)
        } catch AgentClientError.status(404, _, _), AgentClientError.status(405, _, _) {
            struct Role: Decodable { let id: String; let name: String }
            struct Roles: Decodable { let roles: [Lossy<Role>] }
            return try await decode(Roles.self, "GET", "/v0/roles").roles.compactMap(\.value).map { role in
                Team(id: role.id, kind: role.id == "owner" ? .owners : role.id == "member" ? .members : .custom, name: role.name)
            }
        }
    }

    /// Everyone on the server (`GET /v0/members`, any member); someone it
    /// can't read is left out.
    public func members() async throws -> [ServerMember] {
        try await membersAndFaces().members
    }

    /// The same, with the faces of its shared bots and automata (`bots`,
    /// `automata`) by their user ID and their own: their union avatar, an
    /// icon, art or emoji on its tile, a picture, else their placeholder.
    public func membersAndFaces() async throws -> (members: [ServerMember], faces: [String: Row.Mark]) {
        struct Face: Decodable {
            let botId: String?
            let automatonId: String?
            let userId: String?
            let avatar: AgentWire.Avatar?
        }
        struct Response: Decodable {
            let members: [Lossy<ServerMember>]
            let bots: [Lossy<Face>]?
            let automata: [Lossy<Face>]?
        }
        let answer = try await decode(Response.self, "GET", "/v0/members")
        var faces: [String: Row.Mark] = [:]
        for face in ((answer.bots ?? []) + (answer.automata ?? [])).compactMap(\.value) {
            let target: EntityIconTarget? = face.botId.map(EntityIconTarget.bot) ?? face.automatonId.map(EntityIconTarget.automaton)
            guard let target, let id = face.botId ?? face.automatonId else { continue }
            let mark = AgentWire.Avatar.icon(face.avatar, path: target.path) ?? .placeholder(seed: id)
            faces[id] = mark
            if let userId = face.userId { faces[userId] = mark }
        }
        return (answer.members.compactMap(\.value), faces)
    }
}
