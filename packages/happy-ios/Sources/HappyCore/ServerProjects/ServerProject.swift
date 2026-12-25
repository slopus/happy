import Foundation
import HappyWire

/// A Happy Cloud server's project (prototype): a name and an avatar, owned
/// by the member whose agent made it, listed for everyone on the server
/// while its `projects` feature flag is on (`GET /v0/config`'s
/// `featureFlags`). Agents make them; the app only lists and opens them.
///
/// Not Happy Agent's projects (a local folder or a cloned repository,
/// `DesktopSnapshot.Project`, home's "project" rows): this is the server's
/// own entity, so its names say `ServerProject` and its rows are
/// `serverProject`, though both kinds link as `happy://projects/<id>`.
public struct ServerProject: Equatable, Sendable, Identifiable, Decodable {
    public var id: String
    public var name: String
    /// The shared entity avatar, as tasks, Spaces and channels wear it;
    /// its bytes at `avatarPath`.
    public var avatar: AgentWire.Avatar?
    public var ownerUserId: String?
    public var creatorAgentId: String?
    public var createdAt: Double?
    public var updatedAt: Double?
    public var version: Int?

    public init(id: String, name: String, avatar: AgentWire.Avatar? = nil, ownerUserId: String? = nil, creatorAgentId: String? = nil,
                createdAt: Double? = nil, updatedAt: Double? = nil, version: Int? = nil) {
        self.id = id
        self.name = name
        self.avatar = avatar
        self.ownerUserId = ownerUserId
        self.creatorAgentId = creatorAgentId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.version = version
    }

    /// The `GET /v0/config` feature flag that turns projects on.
    public static let featureFlag = "projects"
    /// Said after a project is made or its avatar changes: the list is read again.
    public static let event = "projects.changed"
    /// A project's row's `targetKind`, apart from Happy Agent's `project`.
    public static let rowKind = "serverProject"
    /// The Projects heading over their rows.
    public static let headingId = "direct:serverProjects"

    public var avatarPath: String { "/v0/projects/\(AgentClient.escape(id))/avatar" }

    /// Its avatar as rows draw it: a picture, an icon, art or an emoji,
    /// else the placeholder its ID picks, as a task's.
    public var mark: Row.Mark {
        AgentWire.Avatar.icon(avatar, path: avatarPath) ?? .placeholder(seed: id)
    }

    var row: Row {
        let key = "serverProject:" + id
        var row = Row(id: key, nodeId: key, kind: .space, label: name, mark: mark, targetKind: Self.rowKind)
        row.titled = !name.isEmpty
        row.targetId = id
        return row
    }

    /// The Projects section home lists, newest first as the server keeps
    /// them; nothing at all while there are none.
    static func section(_ projects: [ServerProject], title: String) -> [Row] {
        guard !projects.isEmpty else { return [] }
        return [Row(id: headingId, nodeId: headingId, kind: .section, label: title)] + projects.map(\.row)
    }

    /// Whether `GET /v0/config`'s answer turns projects on: its
    /// `featureFlags` (at the top or under `config`) holds `projects`.
    public static func flagOn(config: JSONValue?) -> Bool {
        let flags = config?["featureFlags"]?.arrayValue ?? config?["config"]?["featureFlags"]?.arrayValue ?? []
        return flags.contains(.string(featureFlag))
    }
}

extension AgentClient {
    private struct ServerProjectList: Decodable { let projects: [ServerProject] }
    private struct ServerProjectOne: Decodable { let project: ServerProject }

    /// Whether the server has projects on for this account (`projects`
    /// among `GET /v0/config`'s `featureFlags`).
    public func serverProjectsOffered() async throws -> Bool {
        ServerProject.flagOn(config: try await decode(JSONValue.self, "GET", "/v0/config"))
    }

    /// Every project on the server, newest first (`GET /v0/projects`).
    public func serverProjects() async throws -> [ServerProject] {
        try await decode(ServerProjectList.self, "GET", "/v0/projects").projects
    }

    /// One project (`GET /v0/projects/:id`).
    public func serverProject(_ id: String) async throws -> ServerProject {
        try await decode(ServerProjectOne.self, "GET", "/v0/projects/\(Self.escape(id))").project
    }
}
