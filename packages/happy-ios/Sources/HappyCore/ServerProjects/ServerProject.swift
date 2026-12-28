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
    /// A project's tab's `targetKind`, apart from Happy Agent's `project`:
    /// a `project:<id>` item of the server's sidebar layout.
    public static let rowKind = "serverProject"
    /// Its row's `targetKind` in the Projects section, which the person
    /// orders on this device.
    public static let sectionKind = "serverProjectSection"
    /// The Projects section's heading.
    public static let headingId = "direct:serverProjects"

    /// What search keys a project under, its tab's, its section row's and
    /// the server's result alike, so they are found once.
    public static func searchKey(_ id: String) -> String { "serverProject:" + id }

    /// The project a row opens, a tab's or the section's.
    public static func opened(_ row: Row) -> String? {
        row.targetKind == rowKind || row.targetKind == sectionKind ? row.targetId : nil
    }

    public var avatarPath: String { EntityIconTarget.project(id).path }

    /// Whether `userId` owns it: only the owner renames it or changes its icon.
    public func owned(by userId: String?) -> Bool { userId != nil && ownerUserId == userId }

    /// Its avatar as rows draw it: a picture, an icon, art or an emoji,
    /// else the placeholder its ID picks, as a task's.
    public var mark: Row.Mark {
        AgentWire.Avatar.icon(avatar, path: avatarPath) ?? .placeholder(seed: id)
    }

    /// Its tab, which only the sidebar layout draws, or its row in the
    /// Projects section.
    func row(inSection: Bool = false) -> Row {
        let key = (inSection ? "serverProjectSection:" : "serverProject:") + id
        var row = Row(id: key, nodeId: key, kind: .space, label: name, mark: mark, targetKind: inSection ? Self.sectionKind : Self.rowKind)
        row.titled = !name.isEmpty
        row.targetId = id
        return row
    }

    /// The Projects section: every project in the person's order; nothing
    /// at all while there are none.
    static func section(_ projects: [ServerProject], title: String) -> [Row] {
        guard !projects.isEmpty else { return [] }
        return [Row(id: headingId, nodeId: headingId, kind: .section, label: title)] + projects.map { $0.row(inSection: true) }
    }

    /// `projects` (newest first, as the server lists them) in the person's
    /// own `order`, kept on this device: one it doesn't name yet goes on
    /// top, and one that is gone drops out of it.
    public static func ordered(_ projects: [ServerProject], by order: [String]) -> [ServerProject] {
        let byId = Dictionary(projects.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let known = Set(order)
        return projects.filter { !known.contains($0.id) } + order.compactMap { byId[$0] }
    }

    /// The order after `id` moves `offset` places in `shown` (up is
    /// negative); nil where it can't.
    public static func moving(_ id: String, by offset: Int, in shown: [ServerProject]) -> [String]? {
        var ids = shown.map(\.id)
        guard let from = ids.firstIndex(of: id), ids.indices.contains(from + offset) else { return nil }
        ids.swapAt(from, from + offset)
        return ids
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

    /// Renames a project, its owner only (`PATCH /v0/projects/:id`): the project as saved.
    @discardableResult
    public func renameServerProject(_ id: String, name: String) async throws -> ServerProject {
        let response = try await send("PATCH", "/v0/projects/\(Self.escape(id))", json: .object(["name": .string(name)]))
        guard let value = try? JSONValue.decode(response.body), let project = value["project"],
              let decoded = try? JSONDecoder().decode(ServerProject.self, from: JSONEncoder().encode(project)) else { throw AgentClientError.invalidResponse }
        return decoded
    }

    /// One project (`GET /v0/projects/:id`).
    public func serverProject(_ id: String) async throws -> ServerProject {
        try await decode(ServerProjectOne.self, "GET", "/v0/projects/\(Self.escape(id))").project
    }
}
