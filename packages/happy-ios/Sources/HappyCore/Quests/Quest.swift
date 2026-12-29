import Foundation
import HappyWire

/// A Happy Cloud server's quest (prototype): a name and an avatar, owned
/// by the member whose agent made it, listed for everyone on the server
/// while its `quests` feature flag is on (`GET /v0/config`'s
/// `featureFlags`). Agents make them; the app only lists and opens them.
///
/// Unrelated to Happy Agent's projects (a local folder or a cloned
/// repository, `DesktopSnapshot.Project`, home's "project" rows), whose
/// links are `happy://projects/<id>`.
public struct Quest: Equatable, Sendable, Identifiable, Decodable {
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

    /// The `GET /v0/config` feature flag that turns quests on.
    public static let featureFlag = "quests"
    /// Said after a quest is made or its avatar changes: the list is read again.
    public static let event = "quests.changed"
    /// A quest's tab's `targetKind`: a `quest:<id>` item of the server's
    /// sidebar layout.
    public static let rowKind = "quest"
    /// Its row's `targetKind` in the Quests section, which the person
    /// orders on this device.
    public static let sectionKind = "questSection"
    /// The Quests section's heading.
    public static let headingId = "direct:quests"

    /// What search keys a quest under, its tab's, its section row's and
    /// the server's result alike, so they are found once.
    public static func searchKey(_ id: String) -> String { "quest:" + id }

    /// The quest a row opens, a tab's or the section's.
    public static func opened(_ row: Row) -> String? {
        row.targetKind == rowKind || row.targetKind == sectionKind ? row.targetId : nil
    }

    public var avatarPath: String { EntityIconTarget.quest(id).path }

    /// Whether `userId` owns it: only the owner renames it or changes its icon.
    public func owned(by userId: String?) -> Bool { userId != nil && ownerUserId == userId }

    /// Its avatar as rows draw it: a picture, an icon, art or an emoji,
    /// else the placeholder its ID picks, as a task's.
    public var mark: Row.Mark {
        AgentWire.Avatar.icon(avatar, path: avatarPath) ?? .placeholder(seed: id)
    }

    /// Its tab, which only the sidebar layout draws, or its row in the
    /// Quests section.
    func row(inSection: Bool = false) -> Row {
        let key = (inSection ? "questSection:" : "quest:") + id
        var row = Row(id: key, nodeId: key, kind: .space, label: name, mark: mark, targetKind: inSection ? Self.sectionKind : Self.rowKind)
        row.titled = !name.isEmpty
        row.targetId = id
        return row
    }

    /// The Quests section: every quest in the person's order; nothing
    /// at all while there are none.
    static func section(_ quests: [Quest], title: String) -> [Row] {
        guard !quests.isEmpty else { return [] }
        return [Row(id: headingId, nodeId: headingId, kind: .section, label: title)] + quests.map { $0.row(inSection: true) }
    }

    /// `quests` (newest first, as the server lists them) in the person's
    /// own `order`, kept on this device: one it doesn't name yet goes on
    /// top, and one that is gone drops out of it.
    public static func ordered(_ quests: [Quest], by order: [String]) -> [Quest] {
        let byId = Dictionary(quests.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let known = Set(order)
        return quests.filter { !known.contains($0.id) } + order.compactMap { byId[$0] }
    }

    /// The order after `id` moves `offset` places in `shown` (up is
    /// negative); nil where it can't.
    public static func moving(_ id: String, by offset: Int, in shown: [Quest]) -> [String]? {
        var ids = shown.map(\.id)
        guard let from = ids.firstIndex(of: id), ids.indices.contains(from + offset) else { return nil }
        ids.swapAt(from, from + offset)
        return ids
    }

    /// Whether `GET /v0/config`'s answer turns quests on: its
    /// `featureFlags` (at the top or under `config`) holds `quests`.
    public static func flagOn(config: JSONValue?) -> Bool {
        let flags = config?["featureFlags"]?.arrayValue ?? config?["config"]?["featureFlags"]?.arrayValue ?? []
        return flags.contains(.string(featureFlag))
    }
}

extension AgentClient {
    private struct QuestList: Decodable { let quests: [Quest] }
    private struct QuestOne: Decodable { let quest: Quest }

    /// Whether the server has quests on for this account (`quests`
    /// among `GET /v0/config`'s `featureFlags`).
    public func questsOffered() async throws -> Bool {
        Quest.flagOn(config: try await decode(JSONValue.self, "GET", "/v0/config"))
    }

    /// Every quest on the server, newest first (`GET /v0/quests`).
    public func quests() async throws -> [Quest] {
        try await decode(QuestList.self, "GET", "/v0/quests").quests
    }

    /// Renames a quest, its owner only (`PATCH /v0/quests/:id`): the quest as saved.
    @discardableResult
    public func renameQuest(_ id: String, name: String) async throws -> Quest {
        let response = try await send("PATCH", "/v0/quests/\(Self.escape(id))", json: .object(["name": .string(name)]))
        guard let value = try? JSONValue.decode(response.body), let quest = value["quest"],
              let decoded = try? JSONDecoder().decode(Quest.self, from: JSONEncoder().encode(quest)) else { throw AgentClientError.invalidResponse }
        return decoded
    }

    /// One quest (`GET /v0/quests/:id`).
    public func quest(_ id: String) async throws -> Quest {
        try await decode(QuestOne.self, "GET", "/v0/quests/\(Self.escape(id))").quest
    }
}
