import Foundation
import HappyWire

/// The Happy Agent API shapes V2 reads (happy-agent `API.md`:
/// Spaces, Agents, Messages and runs, Message content, Presentation).
/// Only the fields the screens use are decoded; unknown fields are ignored
/// and unknown kinds decode to `.unknown`, as the API asks of clients.
public enum AgentWire {}

extension AgentWire {
    public enum SpaceIcon: Equatable, Sendable, Codable {
        case seedling
        case library(String)
        /// A daemon-relative path read with the same bearer token.
        case image(String)
        case unknown

        enum CodingKeys: String, CodingKey { case type, slug, url }
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            switch try container.decode(String.self, forKey: .type) {
            case "stem_cell": self = .seedling
            case "library": self = .library(try container.decode(String.self, forKey: .slug))
            case "image": self = .image(try container.decode(String.self, forKey: .url))
            default: self = .unknown
            }
        }
        public func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            switch self {
            case .seedling: try container.encode("stem_cell", forKey: .type)
            case .library(let slug): try container.encode("library", forKey: .type); try container.encode(slug, forKey: .slug)
            case .image(let url): try container.encode("image", forKey: .type); try container.encode(url, forKey: .url)
            case .unknown: try container.encode("unknown", forKey: .type)
            }
        }
    }

    public struct SpaceTarget: Equatable, Sendable, Codable {
        public var kind: String
        public var id: String
        public var agentId: String?
        public var workspaceId: String?
        public init(kind: String, id: String, agentId: String?, workspaceId: String?) {
            self.kind = kind
            self.id = id
            self.agentId = agentId
            self.workspaceId = workspaceId
        }
    }

    public struct Space: Equatable, Sendable, Codable, Identifiable {
        public var id: String
        public var title: String?
        public var icon: SpaceIcon?
        public var target: SpaceTarget
        public var sectionId: String?
        public var orderKey: String
        public var placement: String
        public var visibility: String
        public var working: Bool
        public var version: Int
        public var createdAt: Double
        public var updatedAt: Double

        public init(id: String, title: String?, icon: SpaceIcon?, target: SpaceTarget, sectionId: String? = nil, orderKey: String = "", placement: String = "pending", visibility: String = "shown", working: Bool = false, version: Int, createdAt: Double, updatedAt: Double) {
            self.id = id
            self.title = title
            self.icon = icon
            self.target = target
            self.sectionId = sectionId
            self.orderKey = orderKey
            self.placement = placement
            self.visibility = visibility
            self.working = working
            self.version = version
            self.createdAt = createdAt
            self.updatedAt = updatedAt
        }
    }

    public struct SidebarProposal: Equatable, Sendable, Codable {
        public var artifactId: String
        public var version: Int
        public var baseVersion: Int
        public var status: String
        public var createdAt: Double
        public var decidedAt: Double?
        public var acceptedVersion: Int?
    }

    /// `GET /v0/spaces/sidebar/proposals/:artifactId`: the proposal and its
    /// latest document, in the sidebar's grammar.
    public struct SidebarProposalResponse: Equatable, Sendable, Codable {
        public var proposal: SidebarProposal
        public var html: String
    }

    public struct LibraryIcon: Equatable, Sendable, Codable {
        public var slug: String
    }

    public struct SidebarResponse: Equatable, Sendable, Codable {
        public var artifactId: String
        public var version: Int
        public var html: String
        public var spaces: [Space]
        public var agentIcons: [String: LibraryIcon]?
        public var seed: Bool?
        public var proposal: SidebarProposal?
    }

    public struct OperationsResponse: Sendable {
        public var artifactId: String
        public var version: Int
        public var html: String
        public var operations: [SpaceSidebarOperation]
    }

    public struct Health: Equatable, Sendable, Codable {
        public struct Capabilities: Equatable, Sendable, Codable {
            public var sidebarProposals: Bool?
            /// Shared HTML apps (`/v0/spaces`). Absent on older servers.
            public var spaces: Bool?
            public var sidebarAttachments: Bool?
            /// `PUT /v0/environment` and `deviceId` on sends (API.md, "User environment").
            public var userEnvironment: Bool?
            /// The person's last active device and where it is
            /// (`UserLocation`); missing is none, and nothing of it is sent.
            public var userLocation: Bool?
            /// The plugin routes (`/v0/plugins`); missing is none.
            public var plugins: Bool?
            /// The pipeline routes (`/v0/pipelines`, `/v0/pipeline-runs`); missing is none.
            public var pipelines: Bool?
            /// Feature plugins, `GET /v0/features` and `features.updated`;
            /// missing is every feature available.
            public var features: Bool?
            /// Saves Gen UI secret actions' forms
            /// (`POST /v0/artifacts/:id/versions/:n/actions`); missing is none.
            public var artifactSecretActions: Bool?
            /// Gen UI action results: `plugin` elements submitted once set up,
            /// and what each submission came to carried by the message the
            /// origin agent is told with (`metadata.genUiAction`); missing is none.
            public var artifactActionResults: Bool?
            /// Saves the inline card a tool call showed and the server
            /// recorded (`request_secret`'s), through
            /// `POST /v0/agents/:agentId/tool-calls/:callId/actions`; missing is none.
            public var inlineSecretActions: Bool?
            /// Takes a `gen_ui` form's answer
            /// (`POST /v0/agents/:agentId/tool-calls/:callId/form`); missing is none.
            public var forms: Bool?
            /// Todo lists, rich documents and calendars made as artifacts
            /// (`POST /v0/artifacts` with no files); missing is none.
            public var collaborativeArtifacts: Bool?
            /// An artifact's picture (`/v0/artifacts/:id/image`); missing is none.
            public var artifactImages: Bool?
            /// Icons of their own on tasks, Spaces and channels
            /// (`PUT`/`DELETE …/avatar`), which people may change; missing is none.
            public var entityAvatars: Bool?
            /// The server's built-in icons for them, in a colour
            /// (`GET /v0/entity-icons`, a JSON `PUT …/avatar`); missing is none.
            public var entityIcons: Bool?
            /// Pictures and icons for bots too (`/v0/bots/:id/avatar` takes
            /// the same bodies), and a Space renamed (`PATCH /v0/spaces/:id`);
            /// missing is none.
            public var entityPictures: Bool?
            /// The server's colour art (`{"kind":"art"}`); missing is none.
            public var entityArt: Bool?
            /// Emoji as avatars (`{"kind":"emoji"}`); missing is none.
            public var entityEmoji: Bool?
            /// Automata, artifacts, repositories and the server itself take
            /// every avatar kind too; missing is none.
            public var entityAvatarsEverywhere: Bool?
            /// Every entity says whether the reader may change it
            /// (`canEdit`, a bot's and automaton's `canRename`); missing is none.
            public var entityCanEdit: Bool?
            /// The computer's own System Monitor (`GET /v0/system-monitor`);
            /// missing is read from a `system_monitor` Surface, if any.
            public var hostSystemMonitor: Bool?
            /// `message.partial` while text streams, at most every 5 s;
            /// missing is none, and a missed delta is read for at once.
            public var messagePartials: Bool?
            /// The push registration routes (`/v0/cloud/push`); missing is none.
            public var pushRegistrations: Bool?
            /// Draft tasks (`POST /v0/tasks` with `draft: true`); missing is none.
            public var taskDrafts: Bool?
            /// Private tasks (`POST /v0/tasks` with `private`, `PATCH` and
            /// `DELETE /v0/tasks/:id`); missing is none.
            public var privateTasks: Bool?
            /// GenUI Forms (`/v0/forms`, `form.*` events, a tool call's
            /// `formRef`): the tray over the composer; missing is none, and
            /// the inline cards stay as they are.
            public var genuiForms: Bool?
            /// Stickers (`/v0/stickers`, `sticker` blocks); missing is none.
            public var stickers: Bool?
            /// Links to the server's own things (and `happy://` links) are
            /// previewed for the reader (`kind: "happy"`); missing is none,
            /// and the phone fills their cards from what it holds.
            public var happyLinkPreviews: Bool?
            /// A cluster's vaults (`Vaults.capability`); missing is none.
            public var vaultsApi: Bool?
            /// Its clients open `happy://vaults/<id>` (`Vaults.linksCapability`).
            public var vaultLinks: Bool?
            /// Its clients open `happy://computers/<id>` and
            /// `happy://repositories/<id>`: an `@` offers both.
            public var computeLinks: Bool?
        }
        public var ready: Bool
        public var capabilities: Capabilities?
    }

    public struct AgentUnread: Equatable, Sendable, Codable {
        public var reason: String?
        public var since: Double?
    }

    public struct AgentWait: Equatable, Sendable, Codable {
        public var startedAt: Double
        public var dueAt: Double

        public init(startedAt: Double, dueAt: Double) {
            self.startedAt = startedAt
            self.dueAt = dueAt
        }
    }

    /// The automatic recovery inside the current run (protocol 30+).
    public struct AgentRetrying: Equatable, Sendable, Codable {
        public var attempt: Int
        public var maxAttempts: Int
        public var kind: String
        public var vendorName: String

        public init(attempt: Int, maxAttempts: Int, kind: String, vendorName: String) {
            self.attempt = attempt
            self.maxAttempts = maxAttempts
            self.kind = kind
            self.vendorName = vendorName
        }
    }

    /// The one line an agent last wrote about where its work stands (`set_status`).
    public struct AgentStatusLine: Equatable, Sendable, Codable {
        public var text: String
        public var updatedAt: Double

        public init(text: String, updatedAt: Double) {
            self.text = text
            self.updatedAt = updatedAt
        }
    }

    public struct AgentSubagents: Equatable, Sendable, Codable {
        public var total: Int?
        public var running: Int?
    }

    /// The content a task has, a document or a todo list:
    /// `{ kind, id: <its agent's>, format }`. The kinds are an open set, and
    /// this app meets ones made after it: whatever stands here, it never
    /// fails the task it is in, which is then a plain task.
    public struct About: Equatable, Sendable, Codable {
        public var kind: String?
        public var id: String?
        /// The version its content is written in.
        public var format: Int?

        public init(kind: String?, id: String?, format: Int?) { self.kind = kind; self.id = id; self.format = format }

        enum CodingKeys: String, CodingKey { case kind, id, format }

        public init(from decoder: Decoder) throws {
            let container = try? decoder.container(keyedBy: CodingKeys.self)
            kind = (try? container?.decodeIfPresent(String.self, forKey: .kind)) ?? nil
            id = (try? container?.decodeIfPresent(String.self, forKey: .id)) ?? nil
            format = (try? container?.decodeIfPresent(Int.self, forKey: .format)) ?? nil
        }

        /// `json`'s `about`; nil where it has none.
        public init?(of json: JSONValue?) {
            guard let about = json?["about"], about != .null else { return nil }
            self.init(kind: about["kind"]?.stringValue, id: about["id"]?.stringValue, format: about["format"]?.numberValue.flatMap(Int.init(exactly:)))
        }

        /// What this app can open of it: nil for a kind it doesn't know, or
        /// a format newer than its own, which its editor could damage.
        public var document: ServerDocument.Ref? {
            guard let id, !id.isEmpty, let kind = ServerDocument.Kind(wire: kind, format: format) else { return nil }
            return .init(kind, id)
        }
    }

    public final class Agent: Equatable, Sendable, Codable {
        public let id: String
        /// Nil from a Happy Cloud server, which has no workspaces.
        public let workspaceId: String?
        /// The root agent of its conversation (Happy Cloud), which its bot
        /// or task carries as `agent`; nil from a daemon.
        public let rootAgentId: String?
        public let parentAgentId: String?
        public let title: String?
        public let status: String
        public let wait: AgentWait?
        public let subtasks: [Agent]?
        public let pendingQuestionId: String?
        public let unread: AgentUnread?
        public let canSendMessages: Bool?
        public let archivedAt: Double?
        /// When its archive began on Happy Cloud, while it cleans up after
        /// itself before `archivedAt` is set; nil once archived, or from a
        /// server without that cleanup (API.md).
        public let archivingAt: Double?
        public let version: String?
        public let retrying: AgentRetrying?
        public let subagents: AgentSubagents?
        public let statusLine: AgentStatusLine?
        /// When the agent last did something the person would want to know
        /// about (current daemons); older ones send only `updatedAt`.
        public let lastActivityAt: Double?
        public let updatedAt: Double?
        /// The content its task has; nil for any other.
        public let about: About?

        public init(id: String, workspaceId: String?, parentAgentId: String? = nil, title: String? = nil, status: String = "idle", wait: AgentWait? = nil, subtasks: [Agent]? = nil, pendingQuestionId: String? = nil, unread: AgentUnread? = nil, canSendMessages: Bool? = nil, archivedAt: Double? = nil, version: String? = nil, retrying: AgentRetrying? = nil, subagents: AgentSubagents? = nil, statusLine: AgentStatusLine? = nil, lastActivityAt: Double? = nil, updatedAt: Double? = nil, rootAgentId: String? = nil, archivingAt: Double? = nil, about: About? = nil) {
            self.id = id
            self.about = about
            self.workspaceId = workspaceId
            self.rootAgentId = rootAgentId
            self.parentAgentId = parentAgentId
            self.title = title
            self.status = status
            self.wait = wait
            self.subtasks = subtasks
            self.pendingQuestionId = pendingQuestionId
            self.unread = unread
            self.canSendMessages = canSendMessages
            self.archivedAt = archivedAt
            self.archivingAt = archivingAt
            self.version = version
            self.retrying = retrying
            self.subagents = subagents
            self.statusLine = statusLine
            self.lastActivityAt = lastActivityAt
            self.updatedAt = updatedAt
        }

        public static func == (lhs: Agent, rhs: Agent) -> Bool {
            lhs.id == rhs.id && lhs.workspaceId == rhs.workspaceId && lhs.title == rhs.title && lhs.status == rhs.status
                && lhs.wait == rhs.wait && lhs.subtasks == rhs.subtasks && lhs.pendingQuestionId == rhs.pendingQuestionId
                && lhs.unread == rhs.unread && lhs.canSendMessages == rhs.canSendMessages && lhs.archivedAt == rhs.archivedAt
                && lhs.archivingAt == rhs.archivingAt && lhs.parentAgentId == rhs.parentAgentId && lhs.version == rhs.version
                && lhs.retrying == rhs.retrying && lhs.subagents == rhs.subagents && lhs.statusLine == rhs.statusLine
                && lhs.lastActivityAt == rhs.lastActivityAt && lhs.updatedAt == rhs.updatedAt && lhs.rootAgentId == rhs.rootAgentId && lhs.about == rhs.about
        }

        /// When its row's time counts from: the daemon's last activity, else
        /// the later of its last status and its last change (desktop's
        /// `conversationActivityAt`). Nil when none is known.
        public var activityAt: Double? {
            if let lastActivityAt { return lastActivityAt }
            let latest = max(statusLine?.updatedAt ?? 0, updatedAt ?? 0)
            return latest > 0 ? latest : nil
        }

        public var isWorking: Bool { status != "idle" }

        /// Archived, or on Happy Cloud cleaning up before it is: either
        /// way it is off every list and the subtask tree, and its cleanup
        /// run never brings it back.
        public var isArchived: Bool { archivedAt != nil || archivingAt != nil }
    }

    public struct Avatar: Equatable, Sendable, Codable {
        public var thumbhash: String?
        /// A task's, Space's or channel's: `image` for a picture of its own
        /// (`capabilities.entityAvatars`), `icon` for one of the server's
        /// built-in icons in a colour (`capabilities.entityIcons`); a
        /// bot's the same (`capabilities.entityPictures`), an older one's
        /// none, read as a picture.
        public var kind: String?
        /// Where an `icon` came from: `catalog`, one of the server's,
        /// named; `custom`, artwork of its own, in a colour. An `image`'s
        /// says who set it.
        public var source: String?
        /// An `icon`'s name (a catalog one's) and colour (`#rrggbb`), as
        /// the server keeps them: the picker starts from them. The server
        /// renders it at its avatar route.
        /// An `art`'s name too.
        public var name: String?
        public var color: String?
        /// An icon's lighter tone for dark mode, where the server has one.
        public var darkColor: String?
        /// An `emoji`'s character.
        public var emoji: String?

        public init(thumbhash: String? = nil, kind: String? = nil, source: String? = nil, name: String? = nil, color: String? = nil,
                    darkColor: String? = nil, emoji: String? = nil) {
            self.thumbhash = thumbhash
            self.kind = kind
            self.source = source
            self.name = name
            self.color = color
            self.darkColor = darkColor
            self.emoji = emoji
        }

        /// A picture, an icon, art or an emoji a person set, which Remove Icon takes away.
        public var isOwn: Bool { kind == "image" || kind == "icon" || kind == "art" || kind == "emoji" }

        /// The art or emoji it is, as the picker picks it.
        public var pick: EntityPick? {
            if let builtIn { return .icon(builtIn) }
            if kind == "art", let name { return .art(name) }
            if kind == "emoji", let emoji { return .emoji(emoji) }
            return nil
        }

        /// How it stands on its tile, where it is an icon, art or an emoji.
        public var face: EntityFace? {
            if let color = iconColor { return EntityFace(color: color, darkColor: darkColor) }
            if kind == "emoji", let emoji, !emoji.isEmpty { return EntityFace(emoji: emoji) }
            return kind == "art" || kind == "emoji" ? .neutral : nil
        }

        /// The catalog icon it is, if it is one.
        public var builtIn: EntityIcon? {
            guard kind == "icon", source != "custom", let name, let color else { return nil }
            return EntityIcon(name: name, color: color)
        }

        /// An icon's colour, a catalog one's or a custom one's.
        public var iconColor: String? { kind == "icon" ? color?.lowercased() : nil }

        /// Artwork of its own in a colour: the picker re-tints it.
        public var isCustomIcon: Bool { kind == "icon" && source == "custom" }

        /// A task's, Space's, channel's or bot's icon as the row draws it,
        /// read from `path`: a picture over its ThumbHash, an icon on its
        /// tinted tile, art or an emoji on a neutral one. Nil for anything else.
        public static func icon(_ avatar: Avatar?, path: String) -> Row.Mark? {
            guard let avatar else { return nil }
            if let face = avatar.face { return .icon(path: path, face: face) }
            return avatar.kind == "image" ? .image(path: path, thumbhash: avatar.thumbhash) : nil
        }
    }

    public struct Bot: Equatable, Sendable, Codable {
        public var id: String
        public var name: String
        public var systemKey: String?
        public var status: String?
        public var avatar: Avatar?
        public var version: String?
        public var agent: Agent?
        /// A Happy Cloud bot's: always `personal`, its `agent` the reader's
        /// own conversation; nil from a daemon.
        public var kind: String?
        public var isAdmin: Bool?
        /// The reader may change its name, picture and instructions.
        public var editable: Bool?
        /// A personal bot's own instructions, sent only to those who may edit them.
        public var instructions: String?
        /// A personal bot's deployed definition, counting from 1.
        public var revision: Int?
        /// The reader may rename it and change or remove its picture
        /// (sidebar-folders-mentions-presence 7): an admin bot's too, while
        /// its onboarding name isn't settled.
        public var canRename: Bool?
        /// The reader may change its picture (`capabilities.entityCanEdit`).
        public var canEdit: Bool?

        enum CodingKeys: String, CodingKey { case id, name, systemKey, status, avatar, version, agent, kind, isAdmin, editable, instructions, revision, canRename, canEdit }
    }

    public struct Task: Equatable, Sendable, Codable {
        public var id: String
        public var name: String?
        public var canArchive: Bool?
        public var version: String?
        public var agent: Agent?
        /// The person's own membership of it, as `tasks()` attaches it.
        public var membership: TaskMembership?
    }

    /// One person's membership of a task. `unread` is set when an agent
    /// looped them in, until they read the task's conversation.
    public struct TaskMembership: Equatable, Sendable, Codable {
        public var taskId: String
        public var unread: TaskUnread?

        public init(taskId: String, unread: TaskUnread? = nil) {
            self.taskId = taskId
            self.unread = unread
        }

        enum CodingKeys: String, CodingKey { case taskId, unread }

        /// A mark this build can't read is no mark, never a lost task.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            taskId = (try? container.decode(String.self, forKey: .taskId)) ?? ""
            unread = (try? container.decodeIfPresent(TaskUnread.self, forKey: .unread)) ?? nil
        }
    }

    public struct TaskUnread: Equatable, Sendable, Codable {
        /// `looped_in` today.
        public var reason: String
        public var since: Double
        /// The task agent that looped them in, and the one sentence why.
        public var agentId: String?
        public var note: String?

        public init(reason: String, since: Double, agentId: String? = nil, note: String? = nil) {
            self.reason = reason
            self.since = since
            self.agentId = agentId
            self.note = note
        }
    }

    /// A Surface: a todo list, document, calendar, system monitor or chat.
    public struct Surface: Equatable, Sendable, Codable {
        public var id: String
        public var type: String
        public var name: String
        public var version: String?
        /// A vault's on a Happy Cloud server: what the person may do in it
        /// (`none`, `read`, `write`).
        public var access: String?
        /// When it last changed (ms since 1970): what breaks search's ties.
        public var updatedAt: Double?

        public init(id: String, type: String, name: String, version: String? = nil, access: String? = nil, updatedAt: Double? = nil) {
            self.id = id
            self.type = type
            self.name = name
            self.version = version
            self.access = access
            self.updatedAt = updatedAt
        }

        public var vaultAccess: VaultAccess { VaultAccess(access: access) }
    }

    public struct Mode: Equatable, Sendable, Codable {
        public var providerId: String
        public var modelId: String
        public var effort: String
        public var serviceTier: String?
        public var permissionMode: String

        public init(providerId: String, modelId: String, effort: String, serviceTier: String?, permissionMode: String) {
            self.providerId = providerId
            self.modelId = modelId
            self.effort = effort
            self.serviceTier = serviceTier
            self.permissionMode = permissionMode
        }

        enum CodingKeys: String, CodingKey { case providerId, modelId, effort, serviceTier, permissionMode }

        /// Any permission mode but Full access, a retired one included, reads as Auto.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            providerId = try container.decode(String.self, forKey: .providerId)
            modelId = try container.decode(String.self, forKey: .modelId)
            effort = try container.decode(String.self, forKey: .effort)
            serviceTier = try container.decodeIfPresent(String.self, forKey: .serviceTier)
            permissionMode = HappyAgentPermission.read(try container.decode(String.self, forKey: .permissionMode))
        }

        public func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(providerId, forKey: .providerId)
            try container.encode(modelId, forKey: .modelId)
            try container.encode(effort, forKey: .effort)
            // Required on the wire, `null` included.
            try container.encode(serviceTier, forKey: .serviceTier)
            try container.encode(permissionMode, forKey: .permissionMode)
        }
    }

    // MARK: Messages

    public struct MediaItem: Equatable, Sendable, Codable {
        public struct Source: Equatable, Sendable, Codable {
            public var path: String
            public var absolutePath: String
        }
        public var kind: String
        public var name: String
        public var mimeType: String
        public var size: Double?
        public var width: Double?
        public var height: Double?
        public var thumbhash: String?
        public var scale: Double?
        public var source: Source?
        /// An image that moves; absent for a still one.
        public var animated: Bool?
        /// What makes the image a sticker (`isSticker`).
        public var sticker: StickerMark?

        public init(kind: String, name: String, mimeType: String, size: Double? = nil, width: Double? = nil, height: Double? = nil, thumbhash: String? = nil,
                    scale: Double? = nil, source: Source? = nil, animated: Bool? = nil, sticker: StickerMark? = nil) {
            self.kind = kind
            self.name = name
            self.mimeType = mimeType
            self.size = size
            self.width = width
            self.height = height
            self.thumbhash = thumbhash
            self.scale = scale
            self.source = source
            self.animated = animated
            self.sticker = sticker
        }
    }

    public struct Presentation: Equatable, Sendable, Codable {
        public var read: Bool?
        public var type: String
        public var items: [MediaItem]?
        /// `columns` or a `tree`, kept as sent; `MediaLayout` reads it.
        public var layout: JSONValue?
        /// A direct `gen_ui` result: the compiled document, not an artifact reference.
        public var document: JSONValue?
        /// The pictures a `gen_ui` card showed, kept as sent: `GenUIPicture.list` reads them.
        public var images: JSONValue?
        public var artifactId: String?
        public var artifactType: String?
        public var title: String?
        /// An artifact presentation's version, and which it shows: `latest`
        /// follows the artifact; anything else is that version.
        public var version: Int?
        public var shows: String?
        /// What a tool row names: an `exec_command`'s command, a
        /// background terminal's input, a `search`'s query, an
        /// `exploration`'s operations, a `file_diff`'s files and an
        /// `agent_spawn`'s model.
        public var command: String?
        public var input: String?
        public var query: String?
        public var operations: [Operation]?
        public var files: [DiffFile]?
        public var model: SpawnModel?
        /// An `exec_command`'s bounded output, once it completed.
        public var output: String?
        /// A `search`'s `web` or `x`, and the sources it drew from.
        public var target: String?
        public var sources: [Source]?
        /// A `file_diff`'s files beyond the daemon's limit.
        public var omittedFiles: Int?
        /// An `agent_spawn`'s child, once made.
        public var agentId: String?
        /// A `compaction`'s context before and after, as desktop's
        /// projection carries them; the phone makes this presentation from
        /// the service message's compaction block.
        public var tokensBefore: Double?
        public var tokensAfter: Double?
        /// A `gen_ui` form's state. The server sends it on the call, beside
        /// its presentation (`Block`'s decoder moves it here); kept here so
        /// a stored copy holds it too.
        public var form: GenUIFormState?
        /// The GenUI Forms request the call raised. The server sends it on
        /// the call, beside its presentation (`Block`'s decoder moves it
        /// here); kept here so a stored copy holds it too.
        public var formRef: FormRef?
        /// A `gen_ui` card that is a presented widget (`widget_present`):
        /// which, and its name when presented. Where the server keeps
        /// widgets, it is drawn live; `document` is its snapshot.
        public var widget: PresentedWidget?
        /// A `link`'s, kept as sent: `PlaceLink` reads it. `computerName`
        /// is its computer's name when it was shown.
        public var link: JSONValue?
        public var computerName: String?
        private enum CodingKeys: String, CodingKey {
            case type, read, items, layout, document, images, artifactId, artifactType, title, version, shows, command, input, query, operations, files, model, output
            case target, sources, omittedFiles, agentId, tokensBefore, tokensAfter, form, formRef, widget, link, computerName
        }

        /// A presentation's `widget`; one that can't be read is none, never
        /// a failure of the card.
        public struct PresentedWidget: Equatable, Sendable, Codable {
            public var id: String
            public var name: String

            public init(id: String, name: String = "") {
                self.id = id
                self.name = name
            }

            /// Never throws, so nothing in it can cost the card its presentation:
            /// one without an ID is read as "" and is no widget (`Conversation`).
            public init(from decoder: any Decoder) throws {
                let value = try? JSONValue(from: decoder)
                id = value?["id"]?.stringValue ?? ""
                name = value?["name"]?.stringValue ?? ""
            }
        }

        /// One `exploration` step: `list` a `target`, `read` a `name`, or
        /// `search` by `command`, with its `query` and `path` when known.
        public struct Operation: Equatable, Sendable, Codable {
            public var kind: String
            public var name: String?
            public var target: String?
            public var command: String?
            public var query: String?
            public var path: String?

            public init(kind: String, name: String? = nil, target: String? = nil, command: String? = nil, query: String? = nil, path: String? = nil) {
                self.kind = kind; self.name = name; self.target = target; self.command = command; self.query = query; self.path = path
            }
        }

        /// A `file_diff` file: `kind` is `add`, `delete` or `update`;
        /// `added` and `deleted` count the whole file, `omittedLines` what
        /// its hunks left out.
        public struct DiffFile: Equatable, Sendable, Codable {
            public var path: String
            public var kind: String
            public var added: Int?
            public var deleted: Int?
            public var hunks: [Hunk]?
            public var language: String?
            public var omittedLines: Int?

            public init(path: String, kind: String, added: Int? = nil, deleted: Int? = nil, hunks: [Hunk]? = nil, language: String? = nil, omittedLines: Int? = nil) {
                self.path = path; self.kind = kind; self.added = added; self.deleted = deleted
                self.hunks = hunks; self.language = language; self.omittedLines = omittedLines
            }
        }

        /// A run of diff lines; a start is one-based, zero for the side a
        /// whole-file add or delete lacks.
        public struct Hunk: Equatable, Sendable, Codable {
            public var oldStart: Int
            public var newStart: Int
            public var lines: [Line]

            public init(oldStart: Int, newStart: Int, lines: [Line]) {
                self.oldStart = oldStart; self.newStart = newStart; self.lines = lines
            }
        }

        /// `context`, `add` or `delete`.
        public struct Line: Equatable, Sendable, Codable {
            public var kind: String
            public var text: String

            public init(kind: String, text: String) {
                self.kind = kind; self.text = text
            }
        }

        public struct SpawnModel: Equatable, Sendable, Codable {
            public var name: String
            public var modelId: String?
            public var providerId: String?

            public init(name: String, modelId: String? = nil, providerId: String? = nil) {
                self.name = name; self.modelId = modelId; self.providerId = providerId
            }
        }

        /// One source a search drew from.
        public struct Source: Equatable, Sendable, Codable {
            public var title: String
            public var url: String

            public init(title: String, url: String) {
                self.title = title; self.url = url
            }
        }

        public init(type: String, items: [MediaItem]? = nil, layout: JSONValue? = nil, artifactId: String? = nil, artifactType: String? = nil, title: String? = nil, version: Int? = nil, shows: String? = nil,
                    command: String? = nil, input: String? = nil, query: String? = nil, operations: [Operation]? = nil, files: [DiffFile]? = nil, model: SpawnModel? = nil,
                    tokensBefore: Double? = nil, tokensAfter: Double? = nil,
                    output: String? = nil, target: String? = nil, sources: [Source]? = nil, omittedFiles: Int? = nil, agentId: String? = nil, document: JSONValue? = nil, images: JSONValue? = nil) {
            self.type = type; self.items = items; self.layout = layout; self.artifactId = artifactId; self.artifactType = artifactType
            self.document = document; self.images = images
            self.title = title; self.version = version; self.shows = shows
            self.command = command; self.input = input; self.query = query; self.operations = operations; self.files = files; self.model = model
            self.tokensBefore = tokensBefore; self.tokensAfter = tokensAfter
            self.output = output; self.target = target; self.sources = sources; self.omittedFiles = omittedFiles; self.agentId = agentId
        }
    }

    public enum Block: Equatable, Sendable, Codable {
        case text(String)
        case reasoning(String)
        case image(mimeType: String, data: String)
        case imageBlob(mimeType: String, blob: String)
        /// A file a person attached, by its attachment; never its bytes.
        case file(FileBlock)
        /// A tool call: its row, and what it showed the person. A question
        /// (`request_user_input`) keeps its raw `arguments` and result
        /// `output`, which say what was asked and answered. A call whose
        /// presentation doesn't carry what it did keeps its raw `arguments`
        /// and `result` too, bounded (`ToolRaw`), for its own screen.
        case toolCall(id: String, name: String, status: String, presentation: Presentation?, arguments: JSONValue? = nil, output: String? = nil, result: JSONValue? = nil, review: ToolReview? = nil)
        /// One context compaction, inside a service message.
        case compaction(Compaction)
        /// A run's model, provider, effort, speed or permissions changing,
        /// inside a service message.
        case configuration(Configuration)
        case unknown(String)

        enum CodingKeys: String, CodingKey { case type, text, mimeType, data, blob, id, name, status, presentation, arguments, result, elevated, review, form, formRef }
        enum ResultKeys: String, CodingKey { case output }
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            let type = try container.decode(String.self, forKey: .type)
            switch type {
            case "text": self = .text(try container.decode(String.self, forKey: .text))
            case "reasoning": self = .reasoning(try container.decodeIfPresent(String.self, forKey: .text) ?? "")
            case "image":
                guard let mimeType = try? container.decode(String.self, forKey: .mimeType) else { self = .unknown(type); return }
                if let data = try? container.decode(String.self, forKey: .data) {
                    self = .image(mimeType: mimeType, data: data)
                } else if let blob = try? container.decode(String.self, forKey: .blob), blob.wholeMatch(of: /[0-9a-f]{64}/) != nil {
                    self = .imageBlob(mimeType: mimeType, blob: blob)
                } else { self = .unknown(type) }
            case "file": self = (try? FileBlock(from: decoder)).map(Block.file) ?? .unknown(type)
            case "tool_call":
                let name = try container.decodeIfPresent(String.self, forKey: .name) ?? ""
                let asks = name == Question.toolName
                var presentation = try? container.decodeIfPresent(Presentation.self, forKey: .presentation)
                // A newer server's presentation is none here: a plain tool call.
                if let type = presentation?.type, !MessageSchema.knownPresentations.contains(type) {
                    MessageSchema.report(unknownPresentation: type)
                    presentation = nil
                }
                // A form's state rides beside its card (FORMS.md); an unreadable one is none.
                if presentation?.type == "gen_ui", let form = (try? container.decodeIfPresent(GenUIFormState.self, forKey: .form)) ?? nil {
                    presentation?.form = form
                }
                // The GenUI Forms request it raised (v1.2); an unreadable one is none.
                if let formRef = (try? container.decodeIfPresent(FormRef.self, forKey: .formRef)) ?? nil {
                    presentation?.formRef = formRef
                }
                let keepsRaw = ToolRaw.keeps(name: name, presentation: presentation?.type)
                let result = asks ? try? container.nestedContainer(keyedBy: ResultKeys.self, forKey: .result) : nil
                let rawArguments = asks || keepsRaw
                    ? (try? container.decodeIfPresent(JSONValue.self, forKey: .arguments)) ?? nil
                    : (try? ToolSummary.compactArguments(name: name, from: container.superDecoder(forKey: .arguments))) ?? nil
                let rawResult = keepsRaw ? (try? container.decodeIfPresent(JSONValue.self, forKey: .result)) ?? nil : nil
                var review = try? container.decodeIfPresent(ToolReview.self, forKey: .review)
                review?.elevated = (try? container.decodeIfPresent(Bool.self, forKey: .elevated)) ?? nil
                self = .toolCall(
                    id: try container.decode(String.self, forKey: .id), name: name,
                    status: try container.decodeIfPresent(String.self, forKey: .status) ?? "running",
                    presentation: presentation,
                    arguments: asks ? rawArguments : rawArguments.map { ToolRaw.bounded($0) },
                    output: (try? result?.decodeIfPresent(String.self, forKey: .output)) ?? nil,
                    result: rawResult.map { ToolRaw.bounded($0) },
                    review: review ?? nil
                )
            case "compaction": self = .compaction(try Compaction(from: decoder))
            case "configuration": self = (try? Configuration(from: decoder)).map(Block.configuration) ?? .unknown(type)
            default: self = .unknown(type)
            }
        }
        public func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            switch self {
            case .text(let text): try container.encode("text", forKey: .type); try container.encode(text, forKey: .text)
            case .reasoning(let text): try container.encode("reasoning", forKey: .type); try container.encode(text, forKey: .text)
            case .image(let mimeType, let data):
                try container.encode("image", forKey: .type); try container.encode(mimeType, forKey: .mimeType); try container.encode(data, forKey: .data)
            case .imageBlob(let mimeType, let blob):
                try container.encode("image", forKey: .type); try container.encode(mimeType, forKey: .mimeType); try container.encode(blob, forKey: .blob)
            case .file(let file):
                try container.encode("file", forKey: .type)
                try file.encode(to: encoder)
            case .toolCall(let id, let name, let status, let presentation, let arguments, let output, let result, let review):
                try container.encode("tool_call", forKey: .type); try container.encode(id, forKey: .id); try container.encode(name, forKey: .name)
                try container.encode(status, forKey: .status); try container.encodeIfPresent(presentation, forKey: .presentation)
                try container.encodeIfPresent(arguments, forKey: .arguments)
                if let result {
                    try container.encode(result, forKey: .result)
                } else if let output {
                    var result = container.nestedContainer(keyedBy: ResultKeys.self, forKey: .result)
                    try result.encode(output, forKey: .output)
                }
                if let review {
                    try container.encode(review, forKey: .review)
                    try container.encodeIfPresent(review.elevated, forKey: .elevated)
                }
            case .compaction(let compaction):
                try container.encode("compaction", forKey: .type)
                try compaction.encode(to: encoder)
            case .configuration(let configuration):
                try container.encode("configuration", forKey: .type)
                try configuration.encode(to: encoder)
            case .unknown(let type): try container.encode(type, forKey: .type)
            }
        }
    }

    /// A `compaction` block: `running`, then `completed` or `failed` once.
    /// `tokensAfter` comes with the first inference after it.
    public struct Compaction: Equatable, Sendable, Codable {
        public var status: String
        public var trigger: String?
        public var tokensBefore: Double?
        public var tokensAfter: Double?
        public var failureReason: String?

        public init(status: String, trigger: String? = nil, tokensBefore: Double? = nil, tokensAfter: Double? = nil, failureReason: String? = nil) {
            self.status = status; self.trigger = trigger; self.tokensBefore = tokensBefore; self.tokensAfter = tokensAfter; self.failureReason = failureReason
        }
    }

    /// A `configuration` block: the run's setup before and after a change.
    /// `before` is nil on the first, the baseline, which shows nothing.
    /// `beforeMessageId` is not read: the change shows where it was written.
    public struct Configuration: Equatable, Sendable, Codable {
        public struct Setup: Equatable, Sendable, Codable {
            public struct Account: Equatable, Sendable, Codable {
                public var id: String
                public var label: String?

                public init(id: String, label: String? = nil) { self.id = id; self.label = label }
            }

            public var providerId: String
            /// The service the provider is an account of; the cluster omits it.
            public var providerType: String?
            public var account: Account?
            public var modelId: String
            public var effort: String?
            public var serviceTier: String?
            public var permissionMode: String?

            public init(providerId: String, providerType: String? = nil, account: Account? = nil, modelId: String, effort: String? = nil, serviceTier: String? = nil, permissionMode: String? = nil) {
                self.providerId = providerId; self.providerType = providerType; self.account = account; self.modelId = modelId
                self.effort = effort; self.serviceTier = serviceTier; self.permissionMode = permissionMode
            }
        }

        public var before: Setup?
        public var after: Setup?

        public init(before: Setup?, after: Setup?) { self.before = before; self.after = after }
    }

    /// What the automatic reviewer decided about a call (`review`), with
    /// whether it ran with temporary Full access (`elevated`): `allowed`
    /// or `denied` with a risk and how strongly the person asked for it,
    /// or `unproven` (`timed_out`, `unavailable`).
    public struct ToolReview: Equatable, Sendable, Codable {
        public var outcome: String
        public var reason: String?
        public var risk: String?
        public var userAuthorization: String?
        public var kind: String?
        /// The block's own `elevated`, carried here so the pair stays one.
        public var elevated: Bool?

        enum CodingKeys: String, CodingKey { case outcome, reason, risk, userAuthorization, kind }

        public init(outcome: String, reason: String? = nil, risk: String? = nil, userAuthorization: String? = nil, kind: String? = nil, elevated: Bool? = nil) {
            self.outcome = outcome; self.reason = reason; self.risk = risk; self.userAuthorization = userAuthorization; self.kind = kind; self.elevated = elevated
        }
    }

    /// One command the agent offers after a `/` (`slashCommands` on every
    /// focused agent response, `agent.slash_commands.updated`). `name` has
    /// no slash; `kind` (`skill`, `compaction`, …) is for showing only.
    public struct SlashCommand: Equatable, Sendable, Codable {
        public struct Image: Equatable, Sendable, Codable {
            public var thumbhash: String
            public init(thumbhash: String) { self.thumbhash = thumbhash }
        }

        public var name: String
        public var hasArguments: Bool
        public var description: String
        public var kind: String?
        /// Its picture's thumbhash; the bytes are `imagePath`'s.
        public var image: Image?

        public init(name: String, hasArguments: Bool, description: String, kind: String? = nil, image: Image? = nil) {
            self.name = name; self.hasArguments = hasArguments; self.description = description; self.kind = kind; self.image = image
        }

        public var isSkill: Bool { kind == "skill" }

        /// `GET /v0/agents/:agentId/slash-commands/:name/image`.
        public func imagePath(agentId: String) -> String {
            "/v0/agents/\(AgentClient.escape(agentId))/slash-commands/\(AgentClient.escape(name))/image"
        }

        /// A catalog as sent, one that can't be read left out.
        static func catalog(_ value: JSONValue?) -> [SlashCommand]? {
            guard let list = value?.arrayValue else { return nil }
            return list.compactMap { entry in
                guard let data = try? JSONEncoder().encode(entry) else { return nil }
                return try? JSONDecoder().decode(SlashCommand.self, from: data)
            }
        }
    }

    /// A tool a user message asks Happy Agent to run before inference
    /// (`tool_call_request`): how a skill command loads its skill.
    public struct ToolCallRequest: Equatable, Sendable, Codable {
        public var name: String
        public var arguments: [String: String]

        public init(name: String, arguments: [String: String]) {
            self.name = name; self.arguments = arguments
        }

        /// Desktop's skill command (aa8a2529): `read_skill` for the skill named.
        public static func readSkill(_ name: String) -> ToolCallRequest {
            ToolCallRequest(name: "read_skill", arguments: ["name": name])
        }

        var json: JSONValue {
            .object(["type": .string("tool_call_request"), "name": .string(name), "arguments": .object(arguments.mapValues(JSONValue.string))])
        }
    }

    public struct Message: Equatable, Sendable, Codable, Identifiable {
        public var id: String
        public var role: String
        public var createdAt: Double
        public var content: [Block]
        /// Call IDs whose full presentation or raw fields are available
        /// separately. Kept with this message, never across replacements.
        var summarizedCalls: Set<String>?
        public var status: String?
        public var runId: String?
        public var metadata: MessageMetadata?
        /// An error service message's diagnostics (`error`) and typed
        /// failure (`failure`), kept as sent; `Failure` reads them.
        public var error: JSONValue?
        public var failure: JSONValue?
        /// Why a message that doesn't match the protocol schema
        /// (`MessageSchema`) can't be shown; it then has no content and is
        /// one placeholder row. The payload itself is never kept.
        public var unreadable: String?
        /// Emoji reactions, on a message ever reacted to (none without).
        public var reactions: [MessageReactions.Reaction]?
        public var myReactions: [String]?
        public var reactionsRevision: Int?
        public init(id: String, role: String, createdAt: Double, content: [Block], status: String? = nil, runId: String? = nil, metadata: MessageMetadata? = nil, error: JSONValue? = nil, failure: JSONValue? = nil, unreadable: String? = nil) {
            self.id = id
            self.role = role
            self.createdAt = createdAt
            self.content = content
            self.status = status
            self.runId = runId
            self.metadata = metadata
            self.error = error
            self.failure = failure
            self.unreadable = unreadable
        }

        enum CodingKeys: String, CodingKey { case id, role, createdAt, content, status, runId, metadata, error, failure, unreadable, reactions, myReactions, reactionsRevision, summarizedCalls }

        /// Its reactions as held, nil without any.
        public var heldReactions: MessageReactions? { MessageReactions(reactions: reactions, mine: myReactions, revision: reactionsRevision) }

        /// What decodes messages the phone kept itself (`userInfo`): read as
        /// they were written, a placeholder staying one, never checked
        /// again. What it keeps leaves out fields the schema asks of a
        /// message from the server (a person's `mode`, `delivery`).
        public static let stored = CodingUserInfoKey(rawValue: "app.happy.message.stored")!

        /// The ID of a placeholder for a message that came without one of
        /// its own, until where it came is known (`localId(_:at:)`). Never
        /// sent back to the server, as a cursor or in a path.
        static let localPrefix = "local:unreadable"

        /// Whether `id` is one this app made for a placeholder.
        public static func isLocal(_ id: String) -> Bool { id.hasPrefix(localPrefix) }

        /// `messages` with each placeholder that had no ID of its own named
        /// by where it came: `place` (a run, the pending list, an event's
        /// cursor) and its index there, so two never share one.
        static func localIds(_ messages: [Message], at place: String) -> [Message] {
            messages.enumerated().map { index, message in
                guard message.id == localPrefix else { return message }
                var named = message
                named.id = "\(localPrefix):\(place):\(index)"
                MessageSchema.report(messageId: named.id, summary: named.unreadable ?? "", detail: "no id")
                return named
            }
        }

        /// Never throws: a message from the server that fails the schema, or
        /// can't be read, is a placeholder in its place, so a page or an
        /// event never loses the messages beside it. One the phone kept
        /// (`stored`) is read as it was written.
        public init(from decoder: Decoder) throws {
            let stored = decoder.userInfo[Self.stored] as? Bool == true
            do {
                if !stored { summarizedCalls = try MessageSchema.checkAndFindSummaries(decoder) }
                let container = try decoder.container(keyedBy: CodingKeys.self)
                if stored { summarizedCalls = try container.decodeIfPresent(Set<String>.self, forKey: .summarizedCalls) }
                id = try container.decode(String.self, forKey: .id)
                role = try container.decode(String.self, forKey: .role)
                createdAt = try container.decode(Double.self, forKey: .createdAt)
                unreadable = stored ? try container.decodeIfPresent(String.self, forKey: .unreadable) : nil
                content = try container.decode([Block].self, forKey: .content)
                status = try container.decodeIfPresent(String.self, forKey: .status)
                runId = try container.decodeIfPresent(String.self, forKey: .runId)
                metadata = try container.decodeIfPresent(MessageMetadata.self, forKey: .metadata)
                error = try container.decodeIfPresent(JSONValue.self, forKey: .error)
                failure = try container.decodeIfPresent(JSONValue.self, forKey: .failure)
                // Read leniently: a list it can't read is none.
                reactions = (try? container.decodeIfPresent([MessageReactions.Reaction].self, forKey: .reactions)) ?? nil
                myReactions = (try? container.decodeIfPresent([String].self, forKey: .myReactions)) ?? nil
                reactionsRevision = (try? container.decodeIfPresent(Int.self, forKey: .reactionsRevision)) ?? nil
            } catch {
                let container = try? decoder.container(keyedBy: CodingKeys.self)
                // Named where it came from (`localIds`) when it has no ID of its own.
                id = ((try? container?.decodeIfPresent(String.self, forKey: .id)) ?? nil) ?? Self.localPrefix
                let role = ((try? container?.decodeIfPresent(String.self, forKey: .role)) ?? nil) ?? "agent"
                self.role = MessageSchema.roles.contains(role) ? role : "agent"
                createdAt = ((try? container?.decodeIfPresent(Double.self, forKey: .createdAt)) ?? nil) ?? 0
                content = []
                summarizedCalls = nil
                status = nil
                runId = nil
                metadata = nil
                self.error = nil
                failure = nil
                let summary = MessageSchema.summary(error, under: decoder.codingPath.count)
                unreadable = summary
                // A placeholder without an ID is logged where it is named.
                if id != Self.localPrefix { MessageSchema.report(messageId: id, summary: summary, detail: MessageSchema.detail(error, under: decoder.codingPath.count)) }
            }
        }
    }

    /// A message's public provenance (`metadata`): the agent that sent a
    /// message the daemon wrote on its behalf, and that agent's one line on
    /// what it is; on a team's computer, the member who wrote a person's
    /// message (`userId`, named by `GET /v0/users`); on the notice a cluster
    /// gives the agent that started a pipeline run once it ends, that run.
    public struct MessageMetadata: Equatable, Sendable, Codable {
        public var senderAgentId: String?
        public var senderAgentExplanation: String?
        public var userId: String?
        public var pipelineRun: PipelineRunNotice?
        /// What a Gen UI element the person acted on came to, on the
        /// message the origin agent was told with.
        public var genUiAction: GenUIActionResult?
        /// The person's answer to a non-blocking Gen UI form, on the
        /// message the agent hears it in.
        public var genUiForm: GenUIFormAnswer?
        /// The channel message a person forwarded here, which the message's
        /// first blocks hold.
        public var forwarded: ForwardedMessage?
        public var replyTo: AgentReply?
        public var quotedBlocks: Int?
        /// Even if a future snapshot cannot be read, never expose the
        /// server's instructions to the model as a person's own words.
        private var unreadableQuote: Bool?
        var hiddenBlocks: Int {
            // Channel mentions also have quotedBlocks. Their context is visible.
            guard replyTo != nil || forwarded != nil || unreadableQuote == true else { return 0 }
            return max(0, quotedBlocks ?? 0, replyTo?.blocks ?? 0, forwarded?.blocks ?? 0)
        }

        public init(senderAgentId: String? = nil, senderAgentExplanation: String? = nil, userId: String? = nil, pipelineRun: PipelineRunNotice? = nil) {
            self.senderAgentId = senderAgentId
            self.senderAgentExplanation = senderAgentExplanation
            self.userId = userId
            self.pipelineRun = pipelineRun
        }

        private enum CodingKeys: String, CodingKey {
            case senderAgentId, senderAgentExplanation, userId, pipelineRun, genUiAction, genUiForm, forwarded, replyTo, quotedBlocks, unreadableQuote
        }

        /// A `pipelineRun` this app can't read leaves the message as it
        /// would be without one.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            senderAgentId = try container.decodeIfPresent(String.self, forKey: .senderAgentId)
            senderAgentExplanation = try container.decodeIfPresent(String.self, forKey: .senderAgentExplanation)
            userId = try container.decodeIfPresent(String.self, forKey: .userId)
            pipelineRun = (try? container.decodeIfPresent(PipelineRunNotice.self, forKey: .pipelineRun)) ?? nil
            genUiAction = (try? container.decodeIfPresent(GenUIActionResult.self, forKey: .genUiAction)) ?? nil
            genUiForm = (try? container.decodeIfPresent(GenUIFormAnswer.self, forKey: .genUiForm)) ?? nil
            replyTo = try? container.decodeIfPresent(AgentReply.self, forKey: .replyTo)
            quotedBlocks = try? container.decodeIfPresent(Int.self, forKey: .quotedBlocks)
            forwarded = (try? container.decodeIfPresent(ForwardedMessage.self, forKey: .forwarded)) ?? nil
            if (replyTo == nil && container.contains(.replyTo) && (try? container.decodeNil(forKey: .replyTo)) != true)
                || (forwarded == nil && container.contains(.forwarded) && (try? container.decodeNil(forKey: .forwarded)) != true) {
                unreadableQuote = true
            } else if decoder.userInfo[Message.stored] as? Bool == true {
                unreadableQuote = try? container.decodeIfPresent(Bool.self, forKey: .unreadableQuote)
            }
        }
    }

    /// A Happy Messaging message forwarded into an agent's conversation
    /// (`metadata.forwarded`): whose it is, its words, and how many of the
    /// message's first blocks hold it. Of those only the files are shown;
    /// their text is the server's to the model.
    public struct ForwardedMessage: Equatable, Sendable, Codable {
        private struct Snapshot: Equatable, Sendable, Codable {
            var from: MessagingWire.Message.ForwardedFrom
            var text: String
            var blocks: Int
            var embeds: [MessagingWire.Message.Embed]?
        }
        private var boxed: Boxed<Snapshot>
        public var from: MessagingWire.Message.ForwardedFrom { boxed.value.from }
        public var text: String { boxed.value.text }
        public var blocks: Int { boxed.value.blocks }
        public var embeds: [MessagingWire.Message.Embed] { boxed.value.embeds ?? [] }

        public init(from: MessagingWire.Message.ForwardedFrom, text: String, blocks: Int, embeds: [MessagingWire.Message.Embed] = []) {
            boxed = .value(Snapshot(from: from, text: text, blocks: blocks, embeds: embeds.isEmpty ? nil : embeds))
        }

        private enum CodingKeys: String, CodingKey { case from, text, blocks, embeds }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let cards = (try? c.decode([Lossy<MessagingWire.Message.Embed>].self, forKey: .embeds)) ?? []
            self.init(from: try c.decode(MessagingWire.Message.ForwardedFrom.self, forKey: .from), text: try c.decode(String.self, forKey: .text),
                      blocks: try c.decode(Int.self, forKey: .blocks), embeds: cards.compactMap(\.value))
        }

        public func encode(to encoder: Encoder) throws { try boxed.encode(to: encoder) }
    }

    /// The run a pipeline result notice tells of (`metadata.pipelineRun`):
    /// enough to draw it without reading the run. `summary` is one line, the
    /// failing node and why, on a run that failed.
    public struct PipelineRunNotice: Equatable, Sendable, Codable {
        public var runId: String
        public var pipelineId: String
        public var pipelineName: String?
        public var version: Int?
        public var state: String
        public var summary: String?

        public init(runId: String, pipelineId: String, pipelineName: String? = nil, version: Int? = nil, state: String, summary: String? = nil) {
            self.runId = runId
            self.pipelineId = pipelineId
            self.pipelineName = pipelineName
            self.version = version
            self.state = state
            self.summary = summary
        }
    }

    public struct Run: Equatable, Sendable, Codable {
        public var id: String
        public var status: String
        /// Unix milliseconds; the turn's clock counts from here.
        public var startedAt: Double?
        /// When it ended, and why: `completed`, `steering`, `abort` or
        /// `error`; nil while it runs.
        public var endedAt: Double?
        public var reason: String?
        /// `standalone` when it was stored already finished, outside any
        /// turn; nil on every turn.
        public var kind: String?
        public var messages: [Message]?

        public init(id: String, status: String, startedAt: Double? = nil, endedAt: Double? = nil, reason: String? = nil, kind: String? = nil, messages: [Message]? = nil) {
            self.id = id; self.status = status; self.startedAt = startedAt; self.endedAt = endedAt; self.reason = reason; self.kind = kind; self.messages = messages
        }

        enum CodingKeys: String, CodingKey { case id, status, startedAt, endedAt, reason, kind, messages }

        /// A placeholder without an ID is named by this run and its place in it.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            status = try container.decode(String.self, forKey: .status)
            startedAt = try container.decodeIfPresent(Double.self, forKey: .startedAt)
            endedAt = try container.decodeIfPresent(Double.self, forKey: .endedAt)
            reason = try container.decodeIfPresent(String.self, forKey: .reason)
            kind = try container.decodeIfPresent(String.self, forKey: .kind)
            messages = try container.decodeIfPresent([Message].self, forKey: .messages).map { Message.localIds($0, at: "run:\(id)") }
        }
    }

    /// A question the agent asked (`GET /v0/agents/:id/question`,
    /// `question.*` events): one or more prompts answered together, each
    /// by option labels or free text.
    public struct Question: Equatable, Sendable, Codable {
        /// The tool that asks it, whose call ID is the question's.
        public static let toolName = "request_user_input"

        public struct Option: Equatable, Sendable, Codable {
            public var label: String
            public var description: String?

            public init(label: String, description: String? = nil) {
                self.label = label; self.description = description
            }
        }

        public struct Prompt: Equatable, Sendable, Codable {
            public var id: String
            public var header: String?
            public var question: String
            public var multiSelect: Bool?
            public var options: [Option]?

            public init(id: String, header: String? = nil, question: String, multiSelect: Bool? = nil, options: [Option]? = nil) {
                self.id = id; self.header = header; self.question = question; self.multiSelect = multiSelect; self.options = options
            }
        }

        public var id: String
        public var agentId: String?
        public var runId: String?
        /// `pending`, `answered` or `canceled`.
        public var status: String
        public var questions: [Prompt]
        /// Each prompt's values by its ID, once answered.
        public var answers: [String: [String]]?

        public init(id: String, agentId: String? = nil, runId: String? = nil, status: String = "pending", questions: [Prompt], answers: [String: [String]]? = nil) {
            self.id = id; self.agentId = agentId; self.runId = runId; self.status = status; self.questions = questions; self.answers = answers
        }
    }

    public struct MessagesResponse: Equatable, Sendable, Codable {
        public var runs: [Run]
        public var hasMore: Bool
        public var cursor: String?
        /// A window around one message (`?around=`): runs left out before
        /// and after it, and whether the message is still pending, its
        /// window then the newest runs.
        public var hasMoreBefore: Bool?
        public var hasMoreAfter: Bool?
        public var anchorPending: Bool?
        /// The previews of the page's links, as the server wrote them.
        public var linkPreviews: [JSONValue]?
    }

    /// One version of an artifact (`GET /v0/artifacts/:id/versions/:number`).
    public struct ArtifactVersion: Equatable, Sendable, Codable {
        public struct File: Equatable, Sendable, Codable {
            public var path: String
            public var mimeType: String
            public var size: Double
            /// A picture's or a recording's, from a daemon that reads its
            /// media: drawn while it loads, and its still (a recording's
            /// poster) at `previews/<path>`.
            public var thumbhash: String?
            public var preview: ArtifactSummary.Preview?

            public init(path: String, mimeType: String, size: Double, thumbhash: String? = nil, preview: ArtifactSummary.Preview? = nil) {
                self.path = path
                self.mimeType = mimeType
                self.size = size
                self.thumbhash = thumbhash
                self.preview = preview
            }
        }

        public struct Live: Equatable, Sendable, Codable {
            public var url: String
        }

        /// Who made a version (API.md, "Authors"). `kind` is absent from
        /// daemons before authors had kinds, which name no agent.
        public struct Author: Equatable, Sendable, Codable {
            public var kind: String?
            public var agentId: String?

            public init(kind: String?, agentId: String? = nil) {
                self.kind = kind
                self.agentId = agentId
            }
        }

        public var artifactId: String
        public var number: Int
        public var title: String
        public var entry: File?
        public var files: [File]
        public var live: Live?
        public var createdBy: Author?

        public init(artifactId: String, number: Int, title: String, entry: File?, files: [File], live: Live? = nil, createdBy: Author? = nil) {
            self.artifactId = artifactId
            self.number = number
            self.title = title
            self.entry = entry
            self.files = files
            self.live = live
            self.createdBy = createdBy
        }

        /// The agent that made it, which a Gen UI version's `message` and
        /// secret actions go to; nil when a person made it.
        public var origin: String? {
            createdBy?.kind == "agent" ? createdBy?.agentId : nil
        }
    }

    /// The composer's draft on the computer (`GET/PUT /v0/agents/:id/draft`):
    /// the text with the mode it goes with, and when it was last touched,
    /// kept even when cleared so an older device can't bring it back. On a
    /// team server it is the signed-in person's own.
    public struct Draft: Equatable, Sendable, Codable {
        public var value: DraftValue?
        public var updatedAt: Double?

        public init(value: DraftValue?, updatedAt: Double?) {
            self.value = value
            self.updatedAt = updatedAt
        }
    }

    public struct DraftValue: Equatable, Sendable, Codable {
        public var text: String
        public var providerId: String
        public var modelId: String
        public var effort: String
        public var serviceTier: String?
        public var permissionMode: String

        public init(text: String, mode: Mode) {
            self.text = text
            providerId = mode.providerId
            modelId = mode.modelId
            effort = mode.effort
            serviceTier = mode.serviceTier
            permissionMode = mode.permissionMode
        }

        public var mode: Mode { Mode(providerId: providerId, modelId: modelId, effort: effort, serviceTier: serviceTier, permissionMode: permissionMode) }

        enum CodingKeys: String, CodingKey { case text, providerId, modelId, effort, serviceTier, permissionMode }

        /// Any permission mode but Full access, a retired one included, reads as Auto.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            text = try container.decode(String.self, forKey: .text)
            providerId = try container.decode(String.self, forKey: .providerId)
            modelId = try container.decode(String.self, forKey: .modelId)
            effort = try container.decode(String.self, forKey: .effort)
            serviceTier = try container.decodeIfPresent(String.self, forKey: .serviceTier)
            permissionMode = HappyAgentPermission.read(try container.decode(String.self, forKey: .permissionMode))
        }

        public func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(text, forKey: .text)
            try container.encode(providerId, forKey: .providerId)
            try container.encode(modelId, forKey: .modelId)
            try container.encode(effort, forKey: .effort)
            // Required on the wire, `null` included.
            try container.encode(serviceTier, forKey: .serviceTier)
            try container.encode(permissionMode, forKey: .permissionMode)
        }
    }

    public struct Bootstrap: Equatable, Sendable, Codable {
        public var agent: Agent
        public var mode: Mode?
        /// This person's draft; absent from an older computer.
        public var draft: Draft?
        public var pending: [Message]?
        public var cursor: String?
        /// Every child the agent spawned, hidden collaborators included.
        public var subagents: [Agent]?
        /// The latest measurement of its conversation's context; nil until
        /// the provider has reported one.
        public var context: ContextUsage?
        /// The agent's slash commands; absent from an older computer.
        public var slashCommands: [SlashCommand]?

        enum CodingKeys: String, CodingKey { case agent, mode, draft, pending, cursor, subagents, context, slashCommands }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            agent = try container.decode(Agent.self, forKey: .agent)
            // Only the agent is needed to open its conversation: a part
            // this build can't read is none, as Android's `Bootstrap.parse`
            // has it, never a read that fails on every try.
            mode = (try? container.decodeIfPresent(Mode.self, forKey: .mode)) ?? nil
            draft = (try? container.decodeIfPresent(Draft.self, forKey: .draft)) ?? nil
            pending = ((try? container.decodeIfPresent([Message].self, forKey: .pending)) ?? nil).map { Message.localIds($0, at: "pending") }
            cursor = (try? container.decodeIfPresent(String.self, forKey: .cursor)) ?? nil
            subagents = ((try? container.decodeIfPresent([Lossy<Agent>].self, forKey: .subagents)) ?? nil).map { $0.compactMap(\.value) }
            context = (try? container.decodeIfPresent(ContextUsage.self, forKey: .context)) ?? nil
            // One command that can't be read never costs the conversation.
            slashCommands = SlashCommand.catalog(try container.decodeIfPresent(JSONValue.self, forKey: .slashCommands))
        }
    }

    /// `AgentContextUsage`: the latest exact provider measurement of one
    /// agent's active conversation context, replaced whole by
    /// `agent.context.updated`.
    public struct ContextUsage: Equatable, Sendable, Codable {
        public var approximate: Bool
        public var contextTokens: Double
        /// The configured hard limit; nil for a custom model with no known limit.
        public var contextWindow: Double?
        public var modelId: String?
        public var providerId: String

        public init(approximate: Bool = false, contextTokens: Double, contextWindow: Double?, modelId: String?, providerId: String) {
            self.approximate = approximate
            self.contextTokens = contextTokens
            self.contextWindow = contextWindow
            self.modelId = modelId
            self.providerId = providerId
        }
    }

    public struct Setting: Equatable, Sendable, Codable {
        public var key: String
        public var value: JSONValue?
    }
}

/// A CUID2-shaped ID the daemon accepts from a client (`^[a-z][a-z0-9]+$`,
/// at most 32 characters for a workspace).
public enum ClientID {
    private static let alphabet = Array("abcdefghijklmnopqrstuvwxyz0123456789")
    public static func make() -> String {
        var generator = SystemRandomNumberGenerator()
        return String(alphabet[Int.random(in: 0..<26, using: &generator)]) + String((0..<23).map { _ in alphabet.randomElement(using: &generator)! })
    }
}
