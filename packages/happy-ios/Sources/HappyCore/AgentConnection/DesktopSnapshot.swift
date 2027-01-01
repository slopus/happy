import Foundation
import HappyWire

/// The public daemon setting object, including null tombstones and its
/// monotonic UUIDv7 version. An offline edit retains its original timestamp.
public struct UserSetting: Codable, Equatable, Sendable {
    public var key: String
    public var value: JSONValue
    public var updatedAt: Double?
    public var version: String?
}

/// Decode home directly from the HTTP body. Only the small parts shared
/// with other readers need their wire representation alongside the rows.
struct DesktopBootstrap: Decodable, Sendable {
    var snapshot: DesktopSnapshot
    let health: JSONValue?
    let node: JSONValue?
    let owner: JSONValue?
    let teammates: [TeamUser]
    let mentionsComplete: Bool
    let chatBootstrap: Bool
    let chat: AgentClient.Chat?
    let sidebar: JSONValue?
    let channels: [MessagingWire.JoinedChannel]?
    let config: JSONValue?
    let permissions: Permissions?
    let onboarding: Onboarding?

    private enum CodingKeys: CodingKey {
        case health, config, profile, teammates, conversationMentions, conversationMentionsComplete
        case chatBootstrap, chat, sidebar, messagingChannels, permissions, onboarding
    }

    init(from decoder: Decoder) throws {
        snapshot = try DesktopSnapshot(from: decoder)
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        health = try fields.decodeIfPresent(JSONValue.self, forKey: .health)
        config = try fields.decodeIfPresent(JSONValue.self, forKey: .config)
        node = config?["node"]
        // Explicit null is a standalone computer. Absence doesn't bind an owner.
        owner = try fields.decodeIfPresent(JSONValue.self, forKey: .profile)?["userId"]
        teammates = (try? fields.decode([Lossy<TeamUser>].self, forKey: .teammates))?.compactMap(\.value) ?? []
        if snapshot.sidebarOnly {
            snapshot.conversationReads = try fields.decode([Lossy<ConversationRead>].self, forKey: .conversationMentions).compactMap(\.value)
            mentionsComplete = try fields.decode(Bool.self, forKey: .conversationMentionsComplete)
            chatBootstrap = (try? fields.decode(Bool.self, forKey: .chatBootstrap)) == true
            chat = chatBootstrap ? try? fields.decode(AgentClient.Chat.self, forKey: .chat) : nil
            let layout = try? fields.decode(JSONValue.self, forKey: .sidebar)
            sidebar = layout?["cursor"]?.stringValue == snapshot.cursor ? layout : nil
            channels = try? fields.decode([MessagingWire.JoinedChannel].self, forKey: .messagingChannels)
            permissions = try? fields.decode(Permissions.self, forKey: .permissions)
            onboarding = try? fields.decode(Onboarding.self, forKey: .onboarding)
        } else {
            mentionsComplete = true
            chatBootstrap = false
            chat = nil
            sidebar = nil
            channels = nil
            permissions = nil
            onboarding = nil
        }
    }
}

extension AgentClient {
    /// A Cloud server that ignores the view still answers with a usable
    /// catalog. Only the explicit scope selects the sparse read contract.
    func desktopBootstrap(opening agent: String? = nil) async throws -> (bootstrap: DesktopBootstrap, checkpoint: Data) {
        let path = "/v0/bootstrap/desktop"
        guard cluster else { return try await bootstrap(DesktopBootstrap.self, at: path, includesAgent: false) }
        var (home, data): (DesktopBootstrap, Data)
        let selected = agent.map { "&agentId=\(Self.escape($0))" } ?? ""
        do { (home, data) = try await bootstrap(DesktopBootstrap.self, at: path + "?view=sidebar" + selected + toolView, includesAgent: agent != nil) }
        catch AgentClientError.status(400, _, _), AgentClientError.status(404, _, _), AgentClientError.status(422, _, _), AgentClientError.invalidResponse {
            if agent != nil { return try await desktopBootstrap() }
            return try await bootstrap(DesktopBootstrap.self, at: path, includesAgent: false)
        }
        guard home.snapshot.sidebarOnly else { return (home, data) }
        if !home.mentionsComplete {
            struct Page: Decodable { var reads: [ConversationRead]; var complete: Bool }
            var mentions = home.snapshot.conversationReads ?? []
            var previous = ""
            while true {
                try Task.checkCancellation()
                guard let after = mentions.last?.agentId, after > previous else { throw AgentClientError.invalidResponse }
                let page = try await decode(Page.self, "GET", "/v0/conversation-reads?mentionsOnly=true&after=\(Self.escape(after))")
                mentions.append(contentsOf: page.reads)
                if page.complete { break }
                previous = after
            }
            home.snapshot.conversationReads = mentions
        }
        // Keep all pages at home's original cursor. A selected transcript
        // belongs only in the conversation store, never in this checkpoint.
        return (home, try JSONEncoder().encode(home.snapshot))
    }
}

/// GET /v0/bootstrap/desktop, shared with desktop. Extra fields remain on the
/// wire; these are the explicitly typed fields the phone actually renders.
public struct DesktopSnapshot: Codable, Equatable, Sendable {
    public struct Project: Codable, Equatable, Sendable {
        public var id: String
        public var name: String
        public var status: String
        public var orderKey: String
        public var agents: [AgentWire.Agent]
        /// The project's picture: one the person chose or the daemon made
        /// (`{ kind: "image", source, thumbhash }`, read at
        /// `/v0/projects/<id>/avatar`), the home project's house
        /// (`{ kind: "home" }`), or nil while it has none yet. One it can't
        /// read is none.
        public var avatar: Avatar?

        public struct Avatar: Codable, Equatable, Sendable {
            /// "image" or "home"; nil from a daemon that sent `url` instead.
            public var kind: String?
            public var thumbhash: String?
            /// Daemon-relative, read with the same bearer token: an older
            /// daemon's only way of saying where the picture is.
            public var url: String?

            public init(kind: String? = nil, thumbhash: String? = nil, url: String? = nil) {
                self.kind = kind
                self.thumbhash = thumbhash
                self.url = url
            }
        }

        enum CodingKeys: String, CodingKey { case id, name, status, orderKey, agents, avatar }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decode(String.self, forKey: .name)
            status = try container.decode(String.self, forKey: .status)
            orderKey = try container.decode(String.self, forKey: .orderKey)
            agents = try container.decode([AgentWire.Agent].self, forKey: .agents)
            avatar = try? container.decodeIfPresent(Avatar.self, forKey: .avatar)
        }
    }
    public struct Workspace: Codable, Equatable, Sendable {
        public var id: String
        public var projectId: String?
        public var parentId: String?
        public var name: String
        public var kind: String
        public var status: String
        public var orderKey: String
        public var agents: [AgentWire.Agent]
    }
    public struct Owner: Codable, Equatable, Sendable {
        public var id: String
        public var name: String?
        public var status: String?
        public var systemKey: String?
        public var agent: AgentWire.Agent?
        public var avatar: AgentWire.Avatar?
        public var canArchive: Bool?
        /// A task's: the team member it belongs to, who made it; nil on a
        /// standalone computer, for a bot, or when nobody was identified.
        public var ownerUserId: String?
        /// A Happy Cloud bot's `kind` (always `personal`), and whether the reader
        /// may change its name, picture and instructions; nil elsewhere.
        public var kind: String?
        public var editable: Bool?
        /// A bot's: the reader may rename it and change or remove its picture.
        public var canRename: Bool?
        /// The reader may change it (`capabilities.entityCanEdit`): a task's
        /// name and avatar, a bot's picture; nil from an older server.
        public var canEdit: Bool?
        /// A task's: a draft, private to the person until its first message
        /// publishes it; nil from a server without drafts.
        public var draft: Bool?
        /// A task's, on Happy Cloud: when its archive began, while
        /// `status` is "archiving" and its agent cleans up after itself;
        /// nil otherwise, or from a server without that cleanup.
        public var archivingAt: Double?
        /// A task's: its owner's alone, for good (`private`); nil from a
        /// server without private tasks.
        public var isPrivate: Bool?
        /// A private task's: the people its owner shared it with
        /// (`capabilities.privateDocumentShares`); nil or empty for nobody.
        public var sharedWith: [String]?
        /// A private task's: when it deletes itself (ms); nil for no timer.
        public var selfDestructAt: Double?
        /// A task's: the content it has (`ServerDocument`); nil for a plain one.
        public var about: AgentWire.About?

        public init(id: String, name: String? = nil, status: String? = nil, systemKey: String? = nil, agent: AgentWire.Agent? = nil, avatar: AgentWire.Avatar? = nil,
                    canArchive: Bool? = nil, ownerUserId: String? = nil, kind: String? = nil, editable: Bool? = nil, draft: Bool? = nil, archivingAt: Double? = nil, canRename: Bool? = nil) {
            self.id = id
            self.name = name
            self.status = status
            self.systemKey = systemKey
            self.agent = agent
            self.avatar = avatar
            self.canArchive = canArchive
            self.ownerUserId = ownerUserId
            self.kind = kind
            self.editable = editable
            self.canRename = canRename
            self.draft = draft
            self.archivingAt = archivingAt
        }

        /// The document or todo list it is, where this app knows it; its
        /// agent may have said so first.
        public var document: ServerDocument.Ref? { (about ?? agent?.about)?.document }

        /// Archived, or on Happy Cloud "archiving" (its agent cleaning up
        /// before it is): either way off every list at once, and the
        /// cleanup run never brings it back (API.md). An agent whose
        /// archive began counts too, whichever event came first.
        public var isArchived: Bool {
            status == "archived" || status == "archiving" || archivingAt != nil || agent?.isArchived == true
        }

        /// Still being archived: its agent cleaning up first, whichever
        /// event said so first.
        public var isArchiving: Bool {
            status == "archiving" || archivingAt != nil || agent?.archivingAt != nil
        }

        enum CodingKeys: String, CodingKey {
            case id, name, status, systemKey, agent, avatar, canArchive, ownerUserId, kind, editable, draft, archivingAt, canRename, selfDestructAt, canEdit, about, sharedWith
            case isPrivate = "private"
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decodeIfPresent(String.self, forKey: .name)
            status = try container.decodeIfPresent(String.self, forKey: .status)
            systemKey = try container.decodeIfPresent(String.self, forKey: .systemKey)
            agent = try container.decodeIfPresent(AgentWire.Agent.self, forKey: .agent)
            avatar = try container.decodeIfPresent(AgentWire.Avatar.self, forKey: .avatar)
            canArchive = try container.decodeIfPresent(Bool.self, forKey: .canArchive)
            ownerUserId = try container.decodeIfPresent(String.self, forKey: .ownerUserId)
            // Ones it can't read are none, never a lost bootstrap.
            kind = (try? container.decodeIfPresent(String.self, forKey: .kind)) ?? nil
            editable = (try? container.decodeIfPresent(Bool.self, forKey: .editable)) ?? nil
            canRename = (try? container.decodeIfPresent(Bool.self, forKey: .canRename)) ?? nil
            canEdit = (try? container.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? nil
            draft = (try? container.decodeIfPresent(Bool.self, forKey: .draft)) ?? nil
            archivingAt = (try? container.decodeIfPresent(Double.self, forKey: .archivingAt)) ?? nil
            isPrivate = (try? container.decodeIfPresent(Bool.self, forKey: .isPrivate)) ?? nil
            sharedWith = (try? container.decodeIfPresent([String].self, forKey: .sharedWith)) ?? nil
            selfDestructAt = (try? container.decodeIfPresent(Double.self, forKey: .selfDestructAt)) ?? nil
            about = (try? container.decodeIfPresent(AgentWire.About.self, forKey: .about)) ?? nil
        }
    }
    public struct Membership: Codable, Equatable, Sendable {
        public var taskId: String
        /// Where it stands in the person's own list (`HomeEvent`).
        public var orderKey: String?
        /// When the person last unpinned it or deleted the group it was in
        /// (ms): Recent's order counts it as activity (`Recent`).
        public var returnedAt: Double?
        /// What the person hasn't read of it (`{ since, reason, … }`), nil
        /// once read: a task's unread is the person's own (§1.8).
        public var unread: JSONValue?

        public init(taskId: String, orderKey: String? = nil, returnedAt: Double? = nil, unread: JSONValue? = nil) {
            self.taskId = taskId
            self.orderKey = orderKey
            self.returnedAt = returnedAt
            self.unread = unread
        }

        enum CodingKeys: String, CodingKey { case taskId, orderKey, returnedAt, unread }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            taskId = try container.decode(String.self, forKey: .taskId)
            orderKey = try container.decodeIfPresent(String.self, forKey: .orderKey)
            returnedAt = (try? container.decodeIfPresent(Double.self, forKey: .returnedAt)) ?? nil
            unread = (try? container.decodeIfPresent(JSONValue.self, forKey: .unread)).flatMap { $0 == .null ? nil : $0 }
        }
    }
    /// The person signed in: their team user (nil outside a team) and
    /// their picture's ThumbHash.
    public struct Profile: Codable, Equatable, Sendable {
        public var userId: String?
        public var photo: AgentWire.Profile.Photo?

        public init(userId: String? = nil, photo: AgentWire.Profile.Photo? = nil) {
            self.userId = userId
            self.photo = photo
        }

        enum CodingKeys: String, CodingKey { case userId, photo }

        /// A picture it can't read is none, never a lost bootstrap.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            userId = try container.decodeIfPresent(String.self, forKey: .userId)
            photo = try? container.decodeIfPresent(AgentWire.Profile.Photo.self, forKey: .photo)
        }
    }
    public struct Surface: Codable, Equatable, Sendable {
        public struct Member: Codable, Equatable, Sendable {
            public var userId: String?
            public var orderKey: String
        }
        public var id: String
        public var name: String
        public var type: String
        public var members: [Member]
        public var chatAgentId: String?
        /// Its picture's ThumbHash, read at `/v0/surfaces/<id>/image`; nil
        /// while it has none.
        public var image: AgentWire.Avatar?
        /// A vault's, on a Happy Cloud server (`VaultAccess`).
        public var access: String?
        /// What one kept for an artifact, bot or task points at; nil for
        /// any other Surface.
        public var target: Target?

        /// A reference Surface's target (`surfaceSchema`'s `target`): the
        /// artifact, bot or task, and whether the reader can see it.
        public struct Target: Codable, Equatable, Sendable {
            public var type: String
            /// `available`, else why the reader can't see it.
            public var state: String?
            public var artifactId: String?
            public var botId: String?
            public var taskId: String?
            public var name: String?

            public var available: Bool { state == "available" }
        }

        enum CodingKeys: String, CodingKey { case id, name, type, members, chatAgentId, image, access, target }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decode(String.self, forKey: .name)
            type = try container.decode(String.self, forKey: .type)
            members = try container.decode([Member].self, forKey: .members)
            chatAgentId = try container.decodeIfPresent(String.self, forKey: .chatAgentId)
            // A picture it can't read is none, never a lost bootstrap.
            image = try? container.decodeIfPresent(AgentWire.Avatar.self, forKey: .image)
            access = try? container.decodeIfPresent(String.self, forKey: .access)
            target = try? container.decodeIfPresent(Target.self, forKey: .target)
        }
    }

    public var projects: [Project]
    public var workspaces: [Workspace]
    public var bots: [Owner]?
    public var tasks: [Owner]?
    public var taskMemberships: [Membership]?
    var taskScope: String?
    var sidebarOnly: Bool { taskScope == "sidebar" }
    /// Whether the server orders the person's tasks by activity
    /// (`Recent`): a Happy Cloud server, which still carries `taskPins`
    /// (empty since pins went). One without keeps the person's own order.
    public var recentTasks = false
    /// The person's own read positions and unread mentions, per agent
    /// conversation; nil from a server without them.
    public var conversationReads: [ConversationRead]?
    /// What the server supports; nil from one that doesn't say here.
    public var health: ServerHealth?
    public var surfaces: [Surface]?
    public var profile: Profile?
    public var userSettings: [UserSetting]?
    /// How many Feed entries the person has not looked at; nil from a
    /// daemon without the Feed, and for a guest.
    public var feedUnread: Int?
    var feedHighlightsUnread: Int?
    /// How many of the person's inbox entries are unread, up to 99 (§12);
    /// nil from a server without the inbox.
    public var inboxUnread: Int?
    /// The most recently archived agents of the projects and workspaces
    /// listed, which the Feed names as actors; one it can't read is left out.
    public var archivedAgents: [AgentWire.Agent]?
    /// The server's Chief of Staff bot and the name it goes by there
    /// (chosen in onboarding, renamed in Settings); nil from a server that
    /// doesn't say, where `chiefOfStaffName` asks the bots instead.
    public var chiefOfStaff: ChiefOfStaff?
    public var cursor: String

    public struct ChiefOfStaff: Codable, Equatable, Sendable {
        public var botId: String
        public var name: String

        public init(botId: String, name: String) {
            self.botId = botId
            self.name = name
        }
    }

    enum CodingKeys: String, CodingKey {
        // Said by the key alone, whatever it holds.
        case recentTasks = "taskPins"
        case taskScope, feedHighlightsUnread
        case projects, workspaces, bots, tasks, taskMemberships, conversationReads, health, surfaces, profile, userSettings, feedUnread, inboxUnread, archivedAgents, chiefOfStaff, cursor
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        projects = try container.decode([Project].self, forKey: .projects)
        // A Happy Cloud server has no workspaces and leaves them out.
        workspaces = try container.decodeIfPresent([Workspace].self, forKey: .workspaces) ?? []
        bots = try container.decodeIfPresent([Owner].self, forKey: .bots)
        tasks = try container.decodeIfPresent([Owner].self, forKey: .tasks)
        taskMemberships = try container.decodeIfPresent([Membership].self, forKey: .taskMemberships)
        taskScope = try container.decodeIfPresent(String.self, forKey: .taskScope)
        recentTasks = (try? container.decode(Bool.self, forKey: .recentTasks)) ?? (container.contains(.recentTasks) && (try? container.decodeNil(forKey: .recentTasks)) == false)
        // Reads it can't read are none, never a lost bootstrap.
        conversationReads = (try? container.decodeIfPresent([Lossy<ConversationRead>].self, forKey: .conversationReads))?.compactMap(\.value)
        health = (try? container.decodeIfPresent(ServerHealth.self, forKey: .health)) ?? nil
        surfaces = try container.decodeIfPresent([Surface].self, forKey: .surfaces)
        profile = try container.decodeIfPresent(Profile.self, forKey: .profile)
        userSettings = try container.decodeIfPresent([UserSetting].self, forKey: .userSettings)
        feedUnread = try container.decodeIfPresent(Int.self, forKey: .feedUnread)
        feedHighlightsUnread = try container.decodeIfPresent(Int.self, forKey: .feedHighlightsUnread)
        inboxUnread = (try? container.decodeIfPresent(Int.self, forKey: .inboxUnread)) ?? nil
        archivedAgents = (try? container.decodeIfPresent([Lossy<AgentWire.Agent>].self, forKey: .archivedAgents))?.compactMap(\.value)
        // One it can't read is none, never a lost bootstrap.
        chiefOfStaff = (try? container.decodeIfPresent(ChiefOfStaff.self, forKey: .chiefOfStaff)) ?? nil
        cursor = try container.decode(String.self, forKey: .cursor)
    }
}

extension DesktopSnapshot {
    /// The name the server's Chief of Staff goes by: the bootstrap's
    /// `chiefOfStaff`, else its `chief_of_staff` bot's; nil where neither
    /// names it, for the generic words to stand in.
    public var chiefOfStaffName: String? {
        ChiefOfStaffName.shown(chiefOfStaff?.name) ?? ChiefOfStaffName.shown(bots?.first { $0.systemKey == ChiefOfStaffName.systemKey }?.name)
    }

    /// The Chief of Staff's bot, by the bootstrap's word or its system key.
    func isChiefOfStaff(botId: String) -> Bool {
        if let chief = chiefOfStaff { return chief.botId == botId }
        return bots?.contains { $0.id == botId && $0.systemKey == ChiefOfStaffName.systemKey } == true
    }

    /// A `bot.updated` that renames the Chief of Staff, laid over the
    /// bootstrap at once; true when the name changed. Everything else of
    /// the event is still read again with the bootstrap.
    mutating func renameChiefOfStaff(_ payload: JSONValue) -> Bool {
        guard let botId = payload["botId"]?.stringValue, isChiefOfStaff(botId: botId),
              let name = payload["changes"]?["name"]?.stringValue, ChiefOfStaffName.shown(name) != nil else { return false }
        let before = chiefOfStaffName
        if chiefOfStaff != nil { chiefOfStaff?.name = name }
        if let index = bots?.firstIndex(where: { $0.id == botId }) { bots?[index].name = name }
        return chiefOfStaffName != before
    }

    /// Whether home lists the person's inbox (§12).
    public var inboxOn: Bool { health?.supports("inbox") == true }
    /// Whether the server keeps "Hide subtasks" for the person (§11).
    public var hidesSubtasksServed: Bool { health?.supports("hideSubtasksSetting") == true }
}

public enum DesktopSettingKeys {
    public static let projectsVisibility = "happy-desktop.projectsVisibility"

    public static func projectsHidden(_ values: [String: JSONValue]) -> Bool {
        values[projectsVisibility]?["projectsHidden"] == .bool(true)
    }

    /// Whether home leaves subtasks out (§11): only an explicit `true` does;
    /// unset, cleared or anything else shows them.
    public static let hideSubtasks = "sidebar.hideSubtasks"

    public static func subtasksHidden(_ values: [String: JSONValue]) -> Bool {
        values[hideSubtasks] == .bool(true)
    }
}
