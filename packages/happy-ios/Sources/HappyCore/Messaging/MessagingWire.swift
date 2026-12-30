import Foundation
import HappyWire

/// Happy Messaging's wire types (happy-cluster `/v0/messaging`): people's
/// own channels and DMs, apart from agents' conversations. Agents are never
/// in them. Times are milliseconds since 1970; a `version` goes back as
/// `If-Match`.
public enum MessagingWire {
    public struct Channel: Codable, Equatable, Sendable, Identifiable {
        public enum Kind: String, Codable, Sendable { case channel, dm }
        public enum Visibility: String, Codable, Sendable { case `public`, `private` }

        public var id: String
        public var kind: Kind
        /// A channel's, `[a-z0-9_-]` 1–80; nil for a DM.
        public var name: String?
        public var topic: String
        public var visibility: Visibility
        /// A DM's participants, sorted, 2–9; nil for a channel.
        public var dmUserIds: [String]?
        public var createdBy: String
        public var createdAt: Double
        public var updatedAt: Double
        public var archivedAt: Double?
        public var lastSeq: Int
        public var lastMessageAt: Double?
        public var memberCount: Int
        public var version: String
        /// The server's own public channel (`#humans`), which everyone
        /// joins; it leads the Channels section.
        public var isDefault: Bool
        /// Absent on servers without channel notification defaults.
        public var defaultNotify: Notify?
        /// The members' @happy agents at work on a summons here, as the
        /// snapshot said; nil where it said nothing (an older server, or an
        /// event's channel without it), which keeps what was held.
        public var agentsWorking: [AgentWorking]?
        /// Its own icon (`capabilities.entityAvatars`); nil for none, a DM's always.
        /// The reader may change its name and avatar
        /// (`capabilities.entityCanEdit`); a DM's is always false.
        public var canEdit: Bool? = nil
        public var avatar: AgentWire.Avatar?

        /// The agents at work, none where nothing was said.
        public var working: [AgentWorking] { agentsWorking ?? [] }

        public init(id: String, kind: Kind, name: String?, topic: String = "", visibility: Visibility, dmUserIds: [String]? = nil, createdBy: String,
                    createdAt: Double = 0, updatedAt: Double = 0, archivedAt: Double? = nil, lastSeq: Int = 0, lastMessageAt: Double? = nil,
                    memberCount: Int = 0, version: String = "", isDefault: Bool = false, defaultNotify: Notify? = nil, agentsWorking: [AgentWorking]? = nil,
                    avatar: AgentWire.Avatar? = nil) {
            self.id = id
            self.kind = kind
            self.name = name
            self.topic = topic
            self.visibility = visibility
            self.dmUserIds = dmUserIds
            self.createdBy = createdBy
            self.createdAt = createdAt
            self.updatedAt = updatedAt
            self.archivedAt = archivedAt
            self.lastSeq = lastSeq
            self.lastMessageAt = lastMessageAt
            self.memberCount = memberCount
            self.version = version
            self.isDefault = isDefault
            self.defaultNotify = defaultNotify
            self.agentsWorking = agentsWorking
            self.avatar = avatar
        }

        enum CodingKeys: String, CodingKey {
            case id, kind, name, topic, visibility, dmUserIds, createdBy, createdAt, updatedAt, archivedAt, lastSeq, lastMessageAt, memberCount, version, isDefault, defaultNotify,
                 agentsWorking, avatar, canEdit
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            kind = try c.decode(Kind.self, forKey: .kind)
            name = try c.decodeIfPresent(String.self, forKey: .name)
            topic = (try? c.decodeIfPresent(String.self, forKey: .topic)) ?? ""
            visibility = (try? c.decodeIfPresent(Visibility.self, forKey: .visibility)) ?? (kind == .dm ? .private : .public)
            dmUserIds = try? c.decodeIfPresent([String].self, forKey: .dmUserIds)
            createdBy = (try? c.decodeIfPresent(String.self, forKey: .createdBy)) ?? ""
            createdAt = (try? c.decodeIfPresent(Double.self, forKey: .createdAt)) ?? 0
            updatedAt = (try? c.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0
            archivedAt = try? c.decodeIfPresent(Double.self, forKey: .archivedAt)
            lastSeq = (try? c.decodeIfPresent(Int.self, forKey: .lastSeq)) ?? 0
            lastMessageAt = try? c.decodeIfPresent(Double.self, forKey: .lastMessageAt)
            memberCount = (try? c.decodeIfPresent(Int.self, forKey: .memberCount)) ?? 0
            version = MessagingWire.version(c, .version)
            isDefault = (try? c.decodeIfPresent(Bool.self, forKey: .isDefault)) ?? false
            defaultNotify = try? c.decodeIfPresent(Notify.self, forKey: .defaultNotify)
            agentsWorking = (try? c.decodeIfPresent([Lossy<AgentWorking>].self, forKey: .agentsWorking))?.map { $0.compactMap(\.value) }
            avatar = (try? c.decodeIfPresent(AgentWire.Avatar.self, forKey: .avatar)) ?? nil
            canEdit = (try? c.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? nil
        }
    }

    /// A member's @happy agent at work on a summons in a channel
    /// (`agentsWorking`, `messaging.agent_working`): "Happy (for <owner>)
    /// is thinking…" shows while it is.
    public struct AgentWorking: Codable, Equatable, Sendable {
        public var agentId: String
        /// The member it acts for.
        public var ownerUserId: String
        /// When it started, ms since 1970.
        public var since: Double
        /// The message it answers.
        public var replyToId: String?

        public init(agentId: String, ownerUserId: String, since: Double = 0, replyToId: String? = nil) {
            self.agentId = agentId
            self.ownerUserId = ownerUserId
            self.since = since
            self.replyToId = replyToId
        }

        enum CodingKeys: String, CodingKey { case agentId, ownerUserId, since, replyToId }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            agentId = try c.decode(String.self, forKey: .agentId)
            ownerUserId = try c.decode(String.self, forKey: .ownerUserId)
            since = (try? c.decodeIfPresent(Double.self, forKey: .since)) ?? 0
            replyToId = (try? c.decodeIfPresent(String.self, forKey: .replyToId)) ?? nil
        }
    }

    public enum Role: String, Codable, Sendable { case admin, member }

    public struct Member: Codable, Equatable, Sendable {
        public var userId: String
        public var role: Role
        public var joinedAt: Double

        public init(userId: String, role: Role = .member, joinedAt: Double = 0) {
            self.userId = userId
            self.role = role
            self.joinedAt = joinedAt
        }
    }

    /// Which new messages notify: all, those mentioning the person, none.
    public enum Notify: String, Codable, CaseIterable, Sendable { case all, mentions, none }

    /// The personal PATCH accepts a fourth value. Effective levels and
    /// channel defaults always stay one of the three concrete levels.
    public enum NotifyChoice: Equatable, Sendable {
        case inherited
        case level(Notify)

        var wireValue: String {
            switch self {
            case .inherited: "default"
            case .level(let notify): notify.rawValue
            }
        }
    }

    /// The caller's own membership.
    public struct Membership: Codable, Equatable, Sendable {
        public var role: Role
        public var joinedAt: Double
        public var notify: Notify
        public var notifyInherited: Bool
        /// Taken out of the person's list until its next message; they
        /// are still in it, and it still counts as unread.
        public var hidden: Bool

        public init(role: Role = .member, joinedAt: Double = 0, notify: Notify, notifyInherited: Bool = false, hidden: Bool = false) {
            self.role = role
            self.joinedAt = joinedAt
            self.notify = notify
            self.notifyInherited = notifyInherited
            self.hidden = hidden
        }

        enum CodingKeys: String, CodingKey { case role, joinedAt, notify, notifyInherited, hidden }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            role = (try? c.decodeIfPresent(Role.self, forKey: .role)) ?? .member
            joinedAt = (try? c.decodeIfPresent(Double.self, forKey: .joinedAt)) ?? 0
            notify = (try? c.decodeIfPresent(Notify.self, forKey: .notify)) ?? .mentions
            notifyInherited = (try? c.decodeIfPresent(Bool.self, forKey: .notifyInherited)) ?? false
            hidden = (try? c.decodeIfPresent(Bool.self, forKey: .hidden)) ?? false
        }
    }

    /// The caller's place in a channel: unread when `unread > 0` or
    /// `markedUnread`; a count is shown over the dot.
    public struct ReadState: Codable, Equatable, Sendable {
        public var readSeq: Int
        public var lastSeq: Int
        /// Others' active messages past `readSeq`, at most 100.
        public var unread: Int
        /// Of those, the ones mentioning the caller, at most 100.
        public var mentions: Int
        public var markedUnread: Bool
        public var updatedAt: Double
        /// The oldest unread message mentioning the caller, to open on.
        public var firstMentionId: String?

        public init(readSeq: Int, lastSeq: Int, unread: Int = 0, mentions: Int = 0, markedUnread: Bool = false, updatedAt: Double = 0, firstMentionId: String? = nil) {
            self.firstMentionId = firstMentionId
            self.readSeq = readSeq
            self.lastSeq = lastSeq
            self.unread = unread
            self.mentions = mentions
            self.markedUnread = markedUnread
            self.updatedAt = updatedAt
        }

        enum CodingKeys: String, CodingKey { case readSeq, lastSeq, unread, mentions, markedUnread, updatedAt, firstMentionId }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            readSeq = (try? c.decodeIfPresent(Int.self, forKey: .readSeq)) ?? 0
            lastSeq = (try? c.decodeIfPresent(Int.self, forKey: .lastSeq)) ?? readSeq
            unread = (try? c.decodeIfPresent(Int.self, forKey: .unread)) ?? 0
            mentions = (try? c.decodeIfPresent(Int.self, forKey: .mentions)) ?? 0
            markedUnread = (try? c.decodeIfPresent(Bool.self, forKey: .markedUnread)) ?? false
            updatedAt = (try? c.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0
            firstMentionId = (try? c.decodeIfPresent(String.self, forKey: .firstMentionId)) ?? nil
        }

        public var isUnread: Bool { unread > 0 || markedUnread }
    }

    public struct JoinedChannel: Codable, Equatable, Sendable, Identifiable {
        public var channel: Channel
        public var membership: Membership
        public var read: ReadState
        /// The message at the channel's `lastSeq`, deleted and service ones
        /// too; nil in an empty channel, and while it isn't known (an older
        /// server, a channel read on its own).
        public var lastMessage: Message?
        public var id: String { channel.id }

        public var supportsDefault: Bool { channel.kind == .channel && channel.defaultNotify != nil }

        public var notifyChoices: [NotifyChoice] {
            (supportsDefault ? [.inherited] : []) + Notify.allCases.map(NotifyChoice.level)
        }

        public var notifyChoice: NotifyChoice {
            supportsDefault && membership.notifyInherited ? .inherited : .level(membership.notify)
        }

        mutating func followDefault() {
            if notifyChoice == .inherited, let level = channel.defaultNotify { membership.notify = level }
        }

        public init(channel: Channel, membership: Membership, read: ReadState, lastMessage: Message? = nil) {
            self.lastMessage = lastMessage
            self.channel = channel
            self.membership = membership
            self.read = read
        }
    }

    public struct Message: Codable, Equatable, Sendable, Identifiable {
        public enum Status: String, Codable, Sendable { case active, deleted }
        /// A person's message, or one the server posted (someone joined):
        /// a normal message drawn as a faded line, which clients never post;
        /// or one a member's @happy agent posted (`agent`), drawn as Happy's;
        /// or the server's reference to a voice call started there (`call`),
        /// drawn as the call's card.
        public enum Kind: String, Codable, Sendable { case user, service, agent, call }

        /// The voice call a `call` message stands for, by ID alone: the
        /// call's state is the call's, read and followed apart from the message.
        public struct CallReference: Codable, Equatable, Sendable {
            public var callId: String

            public init(callId: String) { self.callId = callId }
        }

        /// The @happy agent that posted an `agent` message, and the member
        /// it acts for (also its `authorUserId`).
        public struct Agent: Codable, Equatable, Sendable {
            /// Forwarded agent messages can hide their source entirely. Only
            /// a bot or automaton has a public display name.
            public var agentId: String?
            public var name: String?
            public var ownerUserId: String

            public init(agentId: String? = nil, ownerUserId: String, name: String? = nil) {
                self.name = name?.isEmpty == true ? nil : name
                self.agentId = agentId?.isEmpty == true ? nil : agentId
                self.ownerUserId = ownerUserId
            }
            private enum CodingKeys: String, CodingKey { case agentId, ownerUserId, name }

            public init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                self.init(agentId: try c.decodeIfPresent(String.self, forKey: .agentId), ownerUserId: try c.decode(String.self, forKey: .ownerUserId),
                          name: try c.decodeIfPresent(String.self, forKey: .name))
            }
        }

        /// Set on a message a member's agent wrote as them: theirs, and
        /// marked "with AI" wherever it is drawn.
        public struct ViaAgent: Codable, Equatable, Sendable {
            public var agentId: String?

            public init(agentId: String? = nil) { self.agentId = agentId }
            private enum CodingKeys: String, CodingKey { case agentId }

            /// Anything there says it was, whatever it can't read of it: the
            /// mark is never lost.
            public init(from decoder: Decoder) throws {
                let c = try? decoder.container(keyedBy: CodingKeys.self)
                agentId = (try? c?.decodeIfPresent(String.self, forKey: .agentId)) ?? nil
            }
        }

        /// The conversation and message a forwarded message's original is:
        /// IDs alone. Its name, and whether it opens, is each reader's to
        /// find (`References.place`): it may be one they can't open.
        public enum ForwardedOrigin: Codable, Equatable, Sendable {
            /// A task's conversation, or one of its subtasks' or helpers'.
            case task(agentId: String, messageId: String)
            /// Any other agent's: a bot's, an automation's, a member's own.
            case agent(agentId: String, messageId: String)
            /// A channel, public or private, or a direct message.
            case channel(channelId: String, messageId: String)

            /// The agent to read, where it is one's conversation.
            public var agentId: String? {
                switch self {
                case .task(let id, _), .agent(let id, _): id
                case .channel: nil
                }
            }

            private enum CodingKeys: String, CodingKey { case type, agentId, channelId, messageId }

            public init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                let messageId = try c.decode(String.self, forKey: .messageId)
                let type = try c.decode(String.self, forKey: .type)
                switch type {
                case "task": self = .task(agentId: try c.decode(String.self, forKey: .agentId), messageId: messageId)
                case "agent": self = .agent(agentId: try c.decode(String.self, forKey: .agentId), messageId: messageId)
                case "channel": self = .channel(channelId: try c.decode(String.self, forKey: .channelId), messageId: messageId)
                default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown origin \(type)")
                }
            }

            public func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: CodingKeys.self)
                switch self {
                case .task(let agentId, let messageId), .agent(let agentId, let messageId):
                    if case .task = self { try c.encode("task", forKey: .type) } else { try c.encode("agent", forKey: .type) }
                    try c.encode(agentId, forKey: .agentId)
                    try c.encode(messageId, forKey: .messageId)
                case .channel(let channelId, let messageId):
                    try c.encode("channel", forKey: .type)
                    try c.encode(channelId, forKey: .channelId)
                    try c.encode(messageId, forKey: .messageId)
                }
            }
        }

        /// Where a forwarded message came from: the original's author and
        /// time, `agent` set (its owner the author) for a member's @happy
        /// agent's. `channelId` and `messageId` only where the original was
        /// in a public channel; where any other is, `origin` says.
        public struct ForwardedFrom: Codable, Equatable, Sendable {
            public var authorUserId: String
            public var agent: Agent?
            public var createdAt: Double
            public var channelId: String?
            public var messageId: String?
            /// The original was written by its author's agent, as them.
            public var viaAgent: ViaAgent?
            /// Where the original is; nil from an older server, or a newer
            /// one's kind this build doesn't know.
            public var origin: ForwardedOrigin?

            public init(authorUserId: String, agent: Agent? = nil, createdAt: Double = 0, channelId: String? = nil, messageId: String? = nil, viaAgent: ViaAgent? = nil, origin: ForwardedOrigin? = nil) {
                self.viaAgent = viaAgent
                self.origin = origin
                self.authorUserId = authorUserId
                self.agent = agent
                self.createdAt = createdAt
                self.channelId = channelId
                self.messageId = messageId
            }

            enum CodingKeys: String, CodingKey { case authorUserId, agent, createdAt, channelId, messageId, viaAgent, origin }

            public init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                authorUserId = try c.decode(String.self, forKey: .authorUserId)
                agent = (try? c.decodeIfPresent(Agent.self, forKey: .agent)) ?? nil
                origin = (try? c.decodeIfPresent(ForwardedOrigin.self, forKey: .origin)) ?? nil
                createdAt = (try? c.decodeIfPresent(Double.self, forKey: .createdAt)) ?? 0
                channelId = (try? c.decodeIfPresent(String.self, forKey: .channelId)) ?? nil
                messageId = (try? c.decodeIfPresent(String.self, forKey: .messageId)) ?? nil
                viaAgent = (try? c.decodeIfPresent(ViaAgent.self, forKey: .viaAgent)) ?? nil
            }
        }

        /// What an agent's message carries besides its words and files.
        /// A type this client doesn't know is left out.
        public enum Embed: Codable, Equatable, Sendable {
            /// An artifact, at `version` or, nil, its latest; `artifactKind`
            /// as the artifacts API names it (markdown, html, genui, …).
            case artifact(id: String, version: Int?, title: String, artifactKind: String)
            case space(id: String, title: String)
            /// A compiled Gen UI document, drawn display-only; its pictures
            /// (`media/<n>`) are the channel's files by digest.
            case genui(document: JSONValue, media: [GenUIMedia])

            /// One picture a Gen UI embed shows: its document's `media/<index>`.
            public struct GenUIMedia: Codable, Equatable, Sendable {
                public var index: Int
                public var digest: String
                public var width: Int?
                public var height: Int?

                public init(index: Int, digest: String, width: Int? = nil, height: Int? = nil) {
                    self.index = index
                    self.digest = digest
                    self.width = width
                    self.height = height
                }

                enum CodingKeys: String, CodingKey { case index, digest, width, height }

                public init(from decoder: Decoder) throws {
                    let c = try decoder.container(keyedBy: CodingKeys.self)
                    index = try c.decode(Int.self, forKey: .index)
                    digest = try c.decode(String.self, forKey: .digest)
                    width = (try? c.decodeIfPresent(Int.self, forKey: .width)) ?? nil
                    height = (try? c.decodeIfPresent(Int.self, forKey: .height)) ?? nil
                }
            }

            enum CodingKeys: String, CodingKey { case type, artifactId, version, title, artifactKind, spaceId, document, media }

            public init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                switch try c.decode(String.self, forKey: .type) {
                case "artifact":
                    self = .artifact(id: try c.decode(String.self, forKey: .artifactId), version: (try? c.decodeIfPresent(Int.self, forKey: .version)) ?? nil,
                                     title: (try? c.decodeIfPresent(String.self, forKey: .title)) ?? "", artifactKind: (try? c.decodeIfPresent(String.self, forKey: .artifactKind)) ?? "")
                case "space":
                    self = .space(id: try c.decode(String.self, forKey: .spaceId), title: (try? c.decodeIfPresent(String.self, forKey: .title)) ?? "")
                case "genui":
                    let document = try c.decode(JSONValue.self, forKey: .document)
                    guard document.objectValue != nil else { throw DecodingError.dataCorruptedError(forKey: .document, in: c, debugDescription: "not an object") }
                    self = .genui(document: document, media: ((try? c.decodeIfPresent([Lossy<GenUIMedia>].self, forKey: .media)) ?? []).compactMap(\.value))
                default:
                    throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown embed")
                }
            }

            public func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: CodingKeys.self)
                switch self {
                case .artifact(let id, let version, let title, let artifactKind):
                    try c.encode("artifact", forKey: .type)
                    try c.encode(id, forKey: .artifactId)
                    try c.encode(version, forKey: .version)
                    try c.encode(title, forKey: .title)
                    try c.encode(artifactKind, forKey: .artifactKind)
                case .space(let id, let title):
                    try c.encode("space", forKey: .type)
                    try c.encode(id, forKey: .spaceId)
                    try c.encode(title, forKey: .title)
                case .genui(let document, let media):
                    try c.encode("genui", forKey: .type)
                    try c.encode(document, forKey: .document)
                    try c.encode(media, forKey: .media)
                }
            }
        }

        /// What a service message tells, typed, so a client that knows the
        /// type says it its own way; any other reads its `text`.
        public struct Service: Codable, Equatable, Sendable {
            /// `member.joined`, `member.left`, or one this client doesn't know.
            public var type: String
            /// The person it is about; nil for a generic one.
            public var userId: String?

            public init(type: String, userId: String? = nil) {
                self.type = type
                self.userId = userId
            }

            enum CodingKeys: String, CodingKey { case type, userId }

            public init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                type = (try? c.decodeIfPresent(String.self, forKey: .type)) ?? ""
                userId = try? c.decodeIfPresent(String.self, forKey: .userId)
            }
        }

        public var id: String
        public var channelId: String
        public var seq: Int
        /// A service message's: the person it is about, or "system".
        public var authorUserId: String
        public var kind: Kind
        /// A service message's type; nil for a person's.
        public var service: Service?
        /// "" once deleted. A service message's always reads on its own.
        public var text: String
        /// Explicit user IDs, deduped and sorted, at most 50; never read
        /// out of the text.
        public var mentions: [String]
        public var attachments: [File]
        public var status: Status
        public var createdAt: Double
        public var editedAt: Double?
        public var deletedAt: Double?
        public var version: String
        /// Emoji reactions, on a message ever reacted to (none without).
        public var reactions: [MessageReactions.Reaction]?
        public var myReactions: [String]?
        public var reactionsRevision: Int?
        /// An `agent` message's agent; nil on any other.
        public var agent: Agent?
        /// A `call` message's call; nil on any other, and on one whose call
        /// this client can't read.
        public var call: CallReference?
        /// The message this one answers; nil for none.
        public var replyToId: String?
        /// What an agent's message carries, and a forward of one: artifacts, Spaces, Gen UI cards.
        public var embeds: [Embed]
        /// A forwarded message's original; nil on any other, and once deleted.
        public var forwardedFrom: ForwardedFrom?
        /// A person's message whose `@happy` woke their agent.
        public var summonsHappy: Bool
        /// Its writer's `@channel`: every member but them is mentioned. Set
        /// by the client that wrote it, never read out of the text.
        public var mentionsChannel: Bool
        /// Its author's agent wrote it, as them; nil when they wrote it.
        public var viaAgent: ViaAgent?

        /// Its reactions as held, nil without any.
        public var heldReactions: MessageReactions? { MessageReactions(reactions: reactions, mine: myReactions, revision: reactionsRevision) }

        /// `held` written into the message.
        public mutating func setReactions(_ held: MessageReactions?) {
            reactions = held?.reactions
            myReactions = held?.mine
            reactionsRevision = held?.revision
        }

        public init(id: String, channelId: String, seq: Int, authorUserId: String, kind: Kind = .user, service: Service? = nil, text: String, mentions: [String] = [],
                    attachments: [File] = [], status: Status = .active, createdAt: Double, editedAt: Double? = nil, deletedAt: Double? = nil, version: String = "",
                    agent: Agent? = nil, replyToId: String? = nil, embeds: [Embed] = [], summonsHappy: Bool = false, mentionsChannel: Bool = false,
                    forwardedFrom: ForwardedFrom? = nil, viaAgent: ViaAgent? = nil, call: CallReference? = nil) {
            self.call = call
            self.viaAgent = viaAgent
            self.forwardedFrom = forwardedFrom
            self.mentionsChannel = mentionsChannel
            self.agent = agent
            self.replyToId = replyToId
            self.embeds = embeds
            self.summonsHappy = summonsHappy
            self.id = id
            self.channelId = channelId
            self.seq = seq
            self.authorUserId = authorUserId
            self.kind = kind
            self.service = service
            self.text = text
            self.mentions = mentions
            self.attachments = attachments
            self.status = status
            self.createdAt = createdAt
            self.editedAt = editedAt
            self.deletedAt = deletedAt
            self.version = version
        }

        enum CodingKeys: String, CodingKey {
            case id, channelId, seq, authorUserId, kind, service, text, mentions, attachments, status, createdAt, editedAt, deletedAt, version, reactions, myReactions, reactionsRevision,
                 agent, replyToId, embeds, summonsHappy, mentionsChannel, forwardedFrom, viaAgent, call
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            channelId = try c.decode(String.self, forKey: .channelId)
            seq = try c.decode(Int.self, forKey: .seq)
            authorUserId = (try? c.decodeIfPresent(String.self, forKey: .authorUserId)) ?? ""
            // Missing, or a kind this client doesn't know: a person's.
            kind = (try? c.decodeIfPresent(Kind.self, forKey: .kind)) ?? .user
            service = kind == .service ? (try? c.decodeIfPresent(Service.self, forKey: .service)) ?? Service(type: "") : nil
            text = (try? c.decodeIfPresent(String.self, forKey: .text)) ?? ""
            mentions = (try? c.decodeIfPresent([String].self, forKey: .mentions)) ?? []
            attachments = ((try? c.decodeIfPresent([Lossy<File>].self, forKey: .attachments)) ?? []).compactMap(\.value)
            status = (try? c.decodeIfPresent(Status.self, forKey: .status)) ?? .active
            createdAt = (try? c.decodeIfPresent(Double.self, forKey: .createdAt)) ?? 0
            editedAt = try? c.decodeIfPresent(Double.self, forKey: .editedAt)
            deletedAt = try? c.decodeIfPresent(Double.self, forKey: .deletedAt)
            version = MessagingWire.version(c, .version)
            reactions = (try? c.decodeIfPresent([MessageReactions.Reaction].self, forKey: .reactions)) ?? nil
            myReactions = (try? c.decodeIfPresent([String].self, forKey: .myReactions)) ?? nil
            reactionsRevision = (try? c.decodeIfPresent(Int.self, forKey: .reactionsRevision)) ?? nil
            // An agent's message without its agent is drawn as its owner's.
            agent = kind == .agent ? (try? c.decodeIfPresent(Agent.self, forKey: .agent)) ?? nil : nil
            if kind == .agent, agent == nil { kind = .user }
            call = kind == .call ? (try? c.decodeIfPresent(CallReference.self, forKey: .call)) ?? nil : nil
            replyToId = (try? c.decodeIfPresent(String.self, forKey: .replyToId)) ?? nil
            embeds = ((try? c.decodeIfPresent([Lossy<Embed>].self, forKey: .embeds)) ?? []).compactMap(\.value)
            summonsHappy = (try? c.decodeIfPresent(Bool.self, forKey: .summonsHappy)) ?? false
            mentionsChannel = (try? c.decodeIfPresent(Bool.self, forKey: .mentionsChannel)) ?? false
            forwardedFrom = (try? c.decodeIfPresent(ForwardedFrom.self, forKey: .forwardedFrom)) ?? nil
            viaAgent = (try? c.decodeIfPresent(ViaAgent.self, forKey: .viaAgent)) ?? nil
        }

        public var isService: Bool { kind == .service }
        /// Posted by a member's @happy agent, for `agent.ownerUserId`.
        public var isAgent: Bool { kind == .agent }
        /// A voice call's place in the history: drawn as its card, in no run.
        public var isCall: Bool { kind == .call }
        /// May be answered and forwarded: a person's or an agent's, still there.
        public var isAnswerable: Bool { status == .active && (kind == .user || kind == .agent) }

        /// Written by `me` themselves, or a call they started: not a
        /// service line, and not their agent's message, which is someone
        /// else's to them.
        public func isOwn(_ me: String?) -> Bool { (kind == .user || kind == .call) && me != nil && authorUserId == me }

        /// Mentions `me`: by name, or by its writer's `@channel`.
        public func mentions(_ me: String) -> Bool { mentions.contains(me) || (mentionsChannel && authorUserId != me) }
    }

    /// A page of `GET /channels/:id/messages`, oldest first.
    public struct ChannelList: Decodable, Equatable, Sendable {
        public var channels: [JoinedChannel]
        /// The journal's watermark at the start of the read, not a next page.
        public var cursor: String?

        public init(channels: [JoinedChannel], cursor: String? = nil) {
            self.channels = channels
            self.cursor = cursor
        }
    }

    public struct MessagePage: Decodable, Equatable, Sendable {
        public var messages: [Message]
        /// The messages answered by the page's that aren't in it; none on
        /// an older server.
        public var referencedMessages: [Message]
        public var nextBeforeSeq: Int?
        public var nextAfterSeq: Int?
        public var cursor: String?
        /// The previews of the page's links, as the server wrote them.
        public var linkPreviews: [JSONValue] = []

        public init(messages: [Message], referencedMessages: [Message] = [], nextBeforeSeq: Int? = nil, nextAfterSeq: Int? = nil, cursor: String? = nil) {
            self.messages = messages
            self.referencedMessages = referencedMessages
            self.nextBeforeSeq = nextBeforeSeq
            self.nextAfterSeq = nextAfterSeq
            self.cursor = cursor
        }

        enum CodingKeys: String, CodingKey { case messages, referencedMessages, nextBeforeSeq, nextAfterSeq, cursor, linkPreviews }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            messages = ((try? c.decodeIfPresent([Lossy<Message>].self, forKey: .messages)) ?? []).compactMap(\.value)
            referencedMessages = ((try? c.decodeIfPresent([Lossy<Message>].self, forKey: .referencedMessages)) ?? []).compactMap(\.value)
            nextBeforeSeq = try? c.decodeIfPresent(Int.self, forKey: .nextBeforeSeq)
            nextAfterSeq = try? c.decodeIfPresent(Int.self, forKey: .nextAfterSeq)
            cursor = try c.decodeIfPresent(String.self, forKey: .cursor)
            linkPreviews = (try? c.decodeIfPresent([JSONValue].self, forKey: .linkPreviews)) ?? []
        }
    }

    /// What a post, an edit and a deletion answer: the message, and
    /// beside it the one it answers, if any.
    public struct MessageAnswer: Decodable, Equatable, Sendable {
        public var message: Message
        public var referencedMessages: [Message]
        /// What the server read about the links the message holds, the
        /// reader's own Happy links among them.
        public var linkPreviews: [JSONValue] = []

        public init(message: Message, referencedMessages: [Message] = []) {
            self.message = message
            self.referencedMessages = referencedMessages
        }

        enum CodingKeys: String, CodingKey { case message, referencedMessages, linkPreviews }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            message = try c.decode(Message.self, forKey: .message)
            referencedMessages = ((try? c.decodeIfPresent([Lossy<Message>].self, forKey: .referencedMessages)) ?? []).compactMap(\.value)
            linkPreviews = (try? c.decodeIfPresent([JSONValue].self, forKey: .linkPreviews)) ?? []
        }
    }

    /// The message a forward carries, by where it is.
    public enum ForwardSource: Codable, Equatable, Sendable {
        case channel(channelId: String, messageId: String)
        case agent(agentId: String, messageId: String)

        public var messageId: String {
            switch self {
            case .channel(_, let id), .agent(_, let id): id
            }
        }

        var json: JSONValue {
            switch self {
            case .channel(let channel, let id): .object(["channelId": .string(channel), "messageId": .string(id)])
            case .agent(let agent, let id): .object(["agentId": .string(agent), "messageId": .string(id)])
            }
        }

        public func encode(to encoder: Encoder) throws { try json.encode(to: encoder) }

        private enum CodingKeys: String, CodingKey { case channelId, agentId, messageId }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            guard c.contains(.channelId) != c.contains(.agentId) else {
                throw DecodingError.dataCorruptedError(forKey: .messageId, in: c, debugDescription: "Expected exactly one forward source")
            }
            let id = try c.decode(String.self, forKey: .messageId)
            if c.contains(.channelId) {
                self = .channel(channelId: try c.decode(String.self, forKey: .channelId), messageId: id)
            } else {
                self = .agent(agentId: try c.decode(String.self, forKey: .agentId), messageId: id)
            }
        }
    }

    /// A version sent as a string or a number, as a string.
    static func version<K: CodingKey>(_ container: KeyedDecodingContainer<K>, _ key: K) -> String {
        if let text = try? container.decodeIfPresent(String.self, forKey: key) { return text }
        if let number = try? container.decodeIfPresent(Int.self, forKey: key) { return String(number) }
        return ""
    }
}
