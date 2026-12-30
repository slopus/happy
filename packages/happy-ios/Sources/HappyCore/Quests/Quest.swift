import Foundation
import HappyWire

/// A Happy Cloud server's quest as the Quests page lists it (`GET
/// /v0/quests`), while its `quests` feature flag is on. A quest is a task
/// whose `about` says so (`ServerDocument.Kind.quest`): its name, picture,
/// members, conversation, tab and everything one does with it are its
/// task's, and it opens as one. Agents make them.
///
/// Unrelated to Happy Agent's projects (a local folder or a cloned
/// repository, `DesktopSnapshot.Project`, home's "project" rows), whose
/// links are `happy://projects/<id>`.
public struct Quest: Equatable, Sendable, Identifiable, Decodable {
    /// Its task's agent's.
    public var id: String
    /// Nil from a server whose quests are no tasks yet: listed, it opens nothing.
    public var taskId: String?
    public var name: String
    public var avatar: AgentWire.Avatar?
    /// Nil where nobody's.
    public var ownerUserId: String?

    public init(id: String, taskId: String? = nil, name: String, avatar: AgentWire.Avatar? = nil, ownerUserId: String? = nil) {
        self.id = id
        self.taskId = taskId
        self.name = name
        self.avatar = avatar
        self.ownerUserId = ownerUserId
    }

    /// The `GET /v0/config` feature flag that turns quests on.
    public static let featureFlag = "quests"
    /// Said after a quest is made or changes, or when some may have joined
    /// or left the reader's list, naming none: the list is read again.
    public static let event = "quests.changed"
    /// The Quests page's row's `targetKind` (`PlaceRows.quests`).
    public static let pageKind = "quests"
    /// The sidebar's item for the Quests page.
    public static let navItem = "nav:quests"

    /// What its task opens as; nil for one without a task.
    public var ref: ServerDocument.Ref? { taskId == nil ? nil : .init(.quest, id) }

    /// Its picture as its task's row wears it, else the placeholder its ID picks.
    public var mark: Row.Mark {
        taskId.flatMap { AgentWire.Avatar.icon(avatar, path: EntityIconTarget.task($0).path) } ?? ServerDocument.Kind.quest.unpictured(id)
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

    /// Whether the server has quests on for this account (`quests`
    /// among `GET /v0/config`'s `featureFlags`).
    public func questsOffered() async throws -> Bool {
        Quest.flagOn(config: try await decode(JSONValue.self, "GET", "/v0/config"))
    }

    /// Those the person may read, newest first (`GET /v0/quests`).
    public func quests() async throws -> [Quest] {
        try await decode(QuestList.self, "GET", "/v0/quests").quests
    }
}
