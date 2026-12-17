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
        /// A task's: a draft, private to the person until its first message
        /// publishes it; nil from a server without drafts.
        public var draft: Bool?
        /// A task's, on Happy Cloud: when its archive began, while
        /// `status` is "archiving" and its agent cleans up after itself;
        /// nil otherwise, or from a server without that cleanup.
        public var archivingAt: Double?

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

        enum CodingKeys: String, CodingKey { case id, name, status, systemKey, agent, avatar, canArchive, ownerUserId, kind, editable, draft, archivingAt, canRename }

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
            draft = (try? container.decodeIfPresent(Bool.self, forKey: .draft)) ?? nil
            archivingAt = (try? container.decodeIfPresent(Double.self, forKey: .archivingAt)) ?? nil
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
        public var policyVault: Bool?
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

        enum CodingKeys: String, CodingKey { case id, name, type, members, chatAgentId, image, access, policyVault, target }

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
            policyVault = try? container.decodeIfPresent(Bool.self, forKey: .policyVault)
            target = try? container.decodeIfPresent(Target.self, forKey: .target)
        }
    }

    public var projects: [Project]
    public var workspaces: [Workspace]
    public var bots: [Owner]?
    public var tasks: [Owner]?
    public var taskMemberships: [Membership]?
    /// The person's pinned tasks (`TaskPins`); nil from a server without
    /// them, whose tasks keep the person's own order.
    public var taskPins: TaskPins?
    /// The person's folders (`Folder`), in their sidebar order; nil from a
    /// server without them, which keeps pins.
    public var folders: [Folder]?
    /// The person's own read positions and unread mentions, per agent
    /// conversation; nil from a server without them.
    public var conversationReads: [ConversationRead]?
    /// The server's tree of pages (§2); nil from a server without them.
    public var pages: PagesTree?
    /// What the server supports; nil from one that doesn't say here.
    public var health: ServerHealth?
    public var surfaces: [Surface]?
    public var profile: Profile?
    public var userSettings: [UserSetting]?
    /// How many Feed entries the person has not looked at; nil from a
    /// daemon without the Feed, and for a guest.
    public var feedUnread: Int?
    /// How many of the person's inbox entries are unread, up to 99 (§12);
    /// nil from a server without the inbox.
    public var inboxUnread: Int?
    /// The most recently archived agents of the projects and workspaces
    /// listed, which the Feed names as actors; one it can't read is left out.
    public var archivedAgents: [AgentWire.Agent]?
    public var cursor: String

    enum CodingKeys: String, CodingKey {
        case projects, workspaces, bots, tasks, taskMemberships, taskPins, folders, conversationReads, pages, health, surfaces, profile, userSettings, feedUnread, inboxUnread, archivedAgents, cursor
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        projects = try container.decode([Project].self, forKey: .projects)
        // A Happy Cloud server has no workspaces and leaves them out.
        workspaces = try container.decodeIfPresent([Workspace].self, forKey: .workspaces) ?? []
        bots = try container.decodeIfPresent([Owner].self, forKey: .bots)
        tasks = try container.decodeIfPresent([Owner].self, forKey: .tasks)
        taskMemberships = try container.decodeIfPresent([Membership].self, forKey: .taskMemberships)
        // Pins it can't read are none, never a lost bootstrap.
        taskPins = (try? container.decodeIfPresent(TaskPins.self, forKey: .taskPins)) ?? nil
        // Folders and reads it can't read are none, never a lost bootstrap.
        folders = (try? container.decodeIfPresent([Lossy<Folder>].self, forKey: .folders))?.compactMap(\.value)
        conversationReads = (try? container.decodeIfPresent([Lossy<ConversationRead>].self, forKey: .conversationReads))?.compactMap(\.value)
        pages = (try? container.decodeIfPresent(PagesTree.self, forKey: .pages)) ?? nil
        health = (try? container.decodeIfPresent(ServerHealth.self, forKey: .health)) ?? nil
        surfaces = try container.decodeIfPresent([Surface].self, forKey: .surfaces)
        profile = try container.decodeIfPresent(Profile.self, forKey: .profile)
        userSettings = try container.decodeIfPresent([UserSetting].self, forKey: .userSettings)
        feedUnread = try container.decodeIfPresent(Int.self, forKey: .feedUnread)
        inboxUnread = (try? container.decodeIfPresent(Int.self, forKey: .inboxUnread)) ?? nil
        archivedAgents = (try? container.decodeIfPresent([Lossy<AgentWire.Agent>].self, forKey: .archivedAgents))?.compactMap(\.value)
        cursor = try container.decode(String.self, forKey: .cursor)
    }
}

extension DesktopSnapshot {
    /// Whether home shows folders in place of pin groups: the server says
    /// it has them, and the bootstrap carried them.
    public var foldersOn: Bool { folders != nil && health?.supports("folders") == true }
    /// Whether home shows the pages tree (§2).
    public var pagesOn: Bool { health?.supports("pages") == true }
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

    /// Whether home leaves subtasks out (§11): on unless set to `false`.
    public static let hideSubtasks = "sidebar.hideSubtasks"

    public static func subtasksHidden(_ values: [String: JSONValue]) -> Bool {
        values[hideSubtasks] != .bool(false)
    }
}