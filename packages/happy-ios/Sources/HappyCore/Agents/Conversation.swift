import Foundation
import HappyWire

/// One entry in a V2 conversation as the phone shows it: what a
/// person wrote, what the agent said, and the steps of its turns.
/// The daemon's housekeeping is never shown, and reasoning only with
/// Settings › Appearance › Show thinking (`Conversation.showThinking`).
public struct ChatItem: Equatable, Sendable, Identifiable {
    /// The divider under a window read around one message, over the newer
    /// messages still to read (desktop's words).
    public static let newerDividerId = "window:newer"
    public static var newerMessages: String { L.native_conversation_newerMessages }

    public enum Role: Equatable, Sendable {
        case user, agent
        /// Another agent reporting to this one (a collaborator, a subtask),
        /// not the one that manages it: one compact row naming the sender,
        /// opened to read what it said (happy-desktop's `agentMessage` activity).
        case collaborator(agentId: String, explanation: String?)
        /// The agent's message to itself, which no person wrote: a goal's
        /// continuation, a message it scheduled for itself, a pipeline's
        /// result. The same compact row, opened to read it (desktop #156),
        /// or with `pipelineRun` the run it tells of, which a tap opens.
        case own(explanation: String?, pipelineRun: AgentWire.PipelineRunNotice?)
        /// A turn that failed: desktop's failure card, its reason the item's
        /// text, with Retry or a switch to the composer's model.
        case failure(Failure)
        /// The person's message telling the origin agent what a Gen UI
        /// element came to (`metadata.genUiAction`), or this phone's
        /// optimistic copy of it: one compact outcome row, its text unread.
        case actionResult(GenUIActionResult)
        /// The person's answer to a non-blocking Gen UI form, the message
        /// the agent hears it in (`metadata.genUiForm`): one compact row,
        /// "Form answered", its text unread.
        case formAnswer(GenUIFormAnswer)
        /// A GenUI Forms request that was resolved (`FormRecord`): one
        /// compact line with who answered it, when and where, in place of
        /// its card, which was the tray's.
        case formRecord(FormRecord)
        /// One tool call of the agent's turn (`Turns.swift`); what it showed
        /// the person (pictures, files, an artifact) is its pieces.
        case tool(Tool)
        /// The agent's reasoning, its one text piece, shown only with Show
        /// thinking: a "Thinking" line over the text, always open.
        case thinking
        /// How a finished turn ended: "Completed in 12s".
        case turnEnd(TurnEnd)
        /// A question the agent asked.
        case question(Ask)
        /// A finished turn's fold control, placed by `TurnFold`.
        case trace(Trace)
        /// A run of tool calls drawn as one line (Group tool calls),
        /// placed by `ToolSections`.
        case section(Section)
        /// A message that doesn't match the protocol schema
        /// (`AgentWire.Message.unreadable`): one line saying so, and a way
        /// to report it.
        case unreadable(Unreadable)
        /// A line across the transcript with these words on it: a channel's
        /// "New messages" over the first the reader hadn't read.
        case divider(String)
        /// One setting of the run changed (a `configuration` service
        /// message): desktop's muted notice line, standalone where it was
        /// written.
        case configuration(ConfigurationChange)
        /// A message the server posted in a channel (someone joined): a
        /// centered, italic, faded line, its words the message's
        /// (`MessagingRules.serviceText`), with no bubble, name or face.
        case service(MessagingWire.Message)
        /// A Happy Call in a channel, where its call message is: how it
        /// went, and joining it or playing its recording.
        case call(HappyCallEntry)
        /// A call message whose call is gone or was never found: one
        /// compact line saying so.
        case callUnavailable
    }

    /// The message that failed and why, for its bug report.
    public struct Unreadable: Equatable, Sendable {
        public var messageId: String
        public var problem: String

        public init(messageId: String, problem: String) {
            self.messageId = messageId
            self.problem = problem
        }
    }

    public enum Delivery: Equatable, Sendable {
        case sent
        /// Not yet accepted by the daemon.
        case sending
        /// Accepted, waiting for the agent to take it up.
        case pending
        case failed(String)
    }

    public enum Piece: Equatable, Sendable {
        case text(String)
        /// A picture sent with a message, inline.
        case picture(id: String, mimeType: String, data: Data)
        /// A file sent with a message the computer hasn't taken yet, from
        /// its copy on this phone: a video's tile while it uploads.
        case sentFile(SentFile)
        /// Pictures and videos an agent's tool presented, in `columns` (0:
        /// justified rows); read on demand.
        case gallery([Media], columns: Int)
        /// A layout the agent wrote for media it showed: a presentation's
        /// `tree`, or a block in its text. The tree's item indexes are
        /// positions in `media`.
        case tree([Media], MediaTree)
        /// A document or other file a tool presented, as a card that opens it.
        case file(Media)
        /// An artifact a tool made or changed, as a card that opens it.
        case artifact(Artifact)
        /// A compiled document carried by the tool call itself; no artifact.
        /// `pictures` are what the call showed, by the document's
        /// `media/<n>`; `recorded`, a card the server recorded with the call
        /// (`request_secret`'s), whose secret and plugin elements submit
        /// through the call. `form`: a form's state as the server keeps it
        /// with the call (FORMS.md), nil for a card that isn't one or a
        /// server that keeps none.
        case genUI(toolCallId: String, document: GenUIRenderDocument, pictures: [String: GenUIPicture] = [:], recorded: GenUIRecordedCard? = nil, form: GenUIFormState? = nil)
        /// A sidebar Prioritizing proposed (a `sidebar_proposal` artifact),
        /// drawn by the sidebar's own rows and answered where it stands.
        case sidebarProposal(artifactId: String)
        /// A layout block's pictures could not be shown on this device.
        case mediaUnavailable
        /// A widget an agent presented (`widget_present`): drawn live as the
        /// widget is now where the server keeps widgets, else, or once it is
        /// gone, as the `gen_ui` snapshot it carries (`snapshot`, a `.genUI`).
        /// `name` as it was presented.
        indirect case widget(widgetId: String, name: String, snapshot: Piece)
        /// A sticker, drawn alone with no bubble (`AgentWire.MediaItem.isSticker`).
        /// Several in a row stay apart, never an album.
        case sticker(Media)
        /// A Space an agent posted to a channel, as a card that opens it.
        case space(id: String, title: String)
    }

    /// The message a channel's message answers, quoted in one line over it.
    public struct ReplyQuote: Equatable, Sendable {
        public var messageId: String
        /// Who wrote it, by user ID; nil when it isn't held here.
        public var author: String?
        /// A member's @happy agent wrote it, for `author`.
        public var byAgent: Bool
        public var agentName: String?
        /// Its author's agent wrote it, as them.
        public var withAI: Bool
        /// Its words on one line; empty when it isn't held or has none.
        public var text: String
        /// Its first picture or recording, small beside its words.
        public var media: Media?
        /// It was deleted: `text` says so, and a tap goes nowhere.
        public var deleted: Bool

        public init(messageId: String, author: String?, byAgent: Bool = false, agentName: String? = nil, withAI: Bool = false, text: String, media: Media? = nil, deleted: Bool = false) {
            self.withAI = withAI
            self.agentName = agentName
            self.media = media
            self.deleted = deleted
            self.messageId = messageId
            self.author = author
            self.byAgent = byAgent
            self.text = text
        }
    }

    /// Where a channel's forwarded message came from, said over it.
    public struct Forwarded: Equatable, Sendable {
        /// Who wrote the original, by user ID.
        public var author: String
        /// A member's @happy agent wrote it, for `author`.
        public var byAgent: Bool
        public var agentName: String?
        /// The original, where it was in a public channel: a tap goes there.
        public var channelId: String?
        public var messageId: String?
        /// That channel's name, where the reader's phone knows it.
        public var channelName: String?
        /// Its author's agent wrote the original, as them.
        public var withAI: Bool
        /// Where the original is, named and opened where the reader can (`References.place`).
        public var origin: MessagingWire.Message.ForwardedOrigin?

        public init(author: String, byAgent: Bool = false, agentName: String? = nil, channelId: String? = nil, messageId: String? = nil, channelName: String? = nil, withAI: Bool = false,
                    origin: MessagingWire.Message.ForwardedOrigin? = nil) {
            self.withAI = withAI
            self.origin = origin
            self.author = author
            self.byAgent = byAgent
            self.agentName = agentName
            self.channelId = channelId
            self.messageId = messageId
            self.channelName = channelName
        }

        public init(_ from: MessagingWire.Message.ForwardedFrom, channels: [String: String] = [:]) {
            self.init(author: from.authorUserId, byAgent: from.agent != nil, agentName: from.agent?.name, channelId: from.channelId, messageId: from.messageId, channelName: from.channelId.flatMap { channels[$0] },
                      withAI: from.viaAgent != nil, origin: from.origin)
        }
    }

    /// A file of a message still on its way, by its piece's id
    /// (`UploadProgressBoard.fileKey`).
    public struct SentFile: Equatable, Sendable {
        public var id: String
        public var name: String
        public var mimeType: String
        public var file: URL
        public var width: Int?
        public var height: Int?
        /// The blur its tile shows until its picture is drawn.
        public var thumbhash: String?

        public init(id: String, name: String, mimeType: String, file: URL, width: Int? = nil, height: Int? = nil, thumbhash: String? = nil) {
            self.id = id; self.name = name; self.mimeType = mimeType; self.file = file
            self.width = width; self.height = height; self.thumbhash = thumbhash
        }

        public var isVideo: Bool { mimeType.hasPrefix("video/") }
        /// A picture or video, drawn as a tile; anything else is named.
        public var isVisual: Bool { isVideo || mimeType.hasPrefix("image/") }
    }

    public var id: String { didSet { revision = 0 } }
    public var role: Role { didSet { revision = 0 } }
    public var pieces: [Piece] { didSet { revision = 0 } }
    public var delivery: Delivery { didSet { revision = 0 } }
    /// The run it belongs to, which `TurnFold` folds as one.
    public var turn: String? { didSet { revision = 0 } }
    /// When a person's message was written, in ms: the computer's time for
    /// one it holds, this phone's for one still on its way.
    public var time: Double? { didSet { revision = 0 } }
    /// Which making of the item this is (`Revision.next()`): two items
    /// stamped the same are the same, which a long conversation's rows are
    /// told by in one step rather than by comparing every word in them on
    /// every word that arrives. Zero for an item not stamped, or changed
    /// since (any change clears it): compared field by field.
    public private(set) var revision: UInt64 = 0
    /// On a team's computer, the member who wrote a person's message, by
    /// their user ID; nil for one still on its way and outside a team.
    public var author: String? { didSet { revision = 0 } }
    /// When the agent's message it came from was made, in ms: what a tool
    /// section's duration is read from (`ToolSections`). Nil for a
    /// person's message and anything not made from one of the agent's.
    public var madeAt: Double? { didSet { revision = 0 } }
    /// The people a person's message mentions, by user ID: their "@Name"
    /// is lit where the transcript knows people (a channel).
    public var mentions: [String] = [] { didSet { revision = 0 } }
    /// Its writer's `@channel` mentions everyone: lit as a mention, the
    /// reader's own unless they wrote it.
    public var mentionsChannel = false { didSet { revision = 0 } }
    /// The message was changed after it was sent: its time says so.
    public var edited = false { didSet { revision = 0 } }
    /// The message was deleted: only a line saying so is left.
    public var deleted = false { didSet { revision = 0 } }
    /// Goes on from the message above it, by the same person a moment
    /// later: no name or face of its own, and closer to it.
    public var continues = false { didSet { revision = 0 } }
    /// The last of its author's run in a channel: their face is beside it,
    /// and the next message is a new run's.
    public var endsRun = true { didSet { revision = 0 } }
    /// The last of the agent's bubbles before anyone else's: the agent's
    /// face, where one shows, is beside it (Always use bubbles).
    public var closesAgent = false { didSet { revision = 0 } }
    /// The first of the agent's bubbles after anyone else's: an
    /// automation's name, where its replies are signed, is over it.
    public var opensAgent = true { didSet { revision = 0 } }
    /// Emoji reactions on the message, in its last row's bubble or under it; empty without.
    public var reactions: [Reaction] = [] { didSet { revision = 0 } }
    /// The message the reactions are on (an agent's words after a tool
    /// call are a row of their own, `<id>/<n>`).
    public var reactionsOn: String? { didSet { revision = 0 } }
    /// How far the reader's own message has been read (read receipts),
    /// which the screen sets where the server keeps them: its ticks say
    /// so. Nil leaves them to `delivery`.
    public var receipt: ReadReceipt? { didSet { revision = 0 } }
    /// A message a member's @happy agent posted in a channel: the member it
    /// acts for, by user ID. Drawn as Happy's, "for" them.
    public var agentOwner: String? { didSet { revision = 0 } }
    /// A person's message their agent wrote, as them: "with AI" always
    /// stands by its time.
    public var withAI = false { didSet { revision = 0 } }
    /// The message it answers, quoted over it; a tap goes there.
    // A quote can carry a full Media value. Keep it off the stack when a
    // background transcript rebuild compares and stamps many ChatItems.
    private var quoted: Boxed<ReplyQuote>?
    public var replyTo: ReplyQuote? {
        get { quoted?.value }
        set { quoted = newValue.map(Boxed.value); revision = 0 }
    }
    /// How its turn ended, said at the foot of its bubble: the planner's
    /// (Always use bubbles), in place of the turn's own row for it.
    public var ended: TurnEnd? { didSet { revision = 0 } }
    /// A forwarded message's original, named over it.
    public var forwarded: Forwarded? { didSet { revision = 0 } }

    /// A presentation row has a tool call's ID and a manager writes in
    /// the user's lane. Keep those exceptions with the projected row.
    var presentationMessageId: String? { didSet { revision = 0 } }

    /// Split text and projected automation replies have their own list IDs.
    /// Server actions and links address the enclosing message.
    public var enclosingMessageId: String { presentationMessageId ?? String(id.prefix { $0 != "/" }) }
    var fromManager = false { didSet { revision = 0 } }
    var canAnswerWhileWorking = false { didSet { revision = 0 } }
    var unfinished = false { didSet { revision = 0 } }

    /// One emoji's chip: how many, and whether the reader is among them.
    public struct Reaction: Equatable, Sendable {
        public var emoji: String
        public var count: Int
        public var mine: Bool

        public init(emoji: String, count: Int, mine: Bool) {
            self.emoji = emoji
            self.count = count
            self.mine = mine
        }

        public static func chips(_ held: MessageReactions) -> [Reaction] {
            held.reactions.filter { $0.count > 0 }.map { Reaction(emoji: $0.emoji, count: $0.count, mine: held.mine.contains($0.emoji)) }
        }
    }

    public init(id: String, role: Role, pieces: [Piece], delivery: Delivery, turn: String? = nil, time: Double? = nil, author: String? = nil, madeAt: Double? = nil) {
        self.id = id
        self.role = role
        self.pieces = pieces
        self.delivery = delivery
        self.turn = turn
        self.time = time
        self.author = author
        self.madeAt = madeAt
    }

    /// This item stamped as a making of its own.
    public func stamped() -> ChatItem {
        var item = self
        item.revision = Revision.next()
        return item
    }

    /// This item changed by `change`, as the `variant`th way of making one
    /// from it: made again from the same making, the same way, it is the
    /// same making, though `change` reads nothing but the item. Such
    /// stamps have the top bit, which `Revision.next()` never reaches.
    public func derived(_ variant: UInt8, _ change: (inout ChatItem) -> Void) -> ChatItem {
        var item = self
        change(&item)
        if revision != 0, revision < 1 << 55 { item.revision = 1 << 63 | revision << 8 | UInt64(variant) }
        return item
    }

    public static func == (lhs: ChatItem, rhs: ChatItem) -> Bool {
        if lhs.revision != 0, lhs.revision == rhs.revision { return true }
        return lhs.says(rhs) && lhs.stands(as: rhs) && lhs.tells(rhs)
    }

    // Three, for their stack (`Conversation.wholeRows`).

    @inline(never)
    private func says(_ rhs: ChatItem) -> Bool {
        id == rhs.id && role == rhs.role && pieces == rhs.pieces && delivery == rhs.delivery && turn == rhs.turn && time == rhs.time && author == rhs.author && madeAt == rhs.madeAt
    }

    @inline(never)
    private func stands(as rhs: ChatItem) -> Bool {
        mentions == rhs.mentions && mentionsChannel == rhs.mentionsChannel && edited == rhs.edited && deleted == rhs.deleted && continues == rhs.continues && endsRun == rhs.endsRun && closesAgent == rhs.closesAgent && opensAgent == rhs.opensAgent
            && reactions == rhs.reactions && reactionsOn == rhs.reactionsOn && receipt == rhs.receipt
    }

    @inline(never)
    private func tells(_ rhs: ChatItem) -> Bool {
        presentationMessageId == rhs.presentationMessageId && fromManager == rhs.fromManager && unfinished == rhs.unfinished && canAnswerWhileWorking == rhs.canAnswerWhileWorking
            && agentOwner == rhs.agentOwner && withAI == rhs.withAI && quoted == rhs.quoted && ended == rhs.ended && forwarded == rhs.forwarded
    }

    /// Stamps unique across the app, so items of two conversations are never
    /// taken for each other either.
    public enum Revision {
        private static let counter = Counter()

        public static func next() -> UInt64 { counter.next() }

        private final class Counter: @unchecked Sendable {
            private let lock = NSLock()
            private var value: UInt64 = 0
            func next() -> UInt64 { lock.withLock { value += 1; return value } }
        }
    }

    /// The row of what a person forwarded with words of their own, which are
    /// the message's: the two are one message, sent and answered as one.
    public static func forwardId(_ messageId: String) -> String { messageId + forwardSuffix }
    private static let forwardSuffix = "/forward"
    /// It stands over the words of the same message.
    public var leadsComment: Bool { id.hasSuffix(Self.forwardSuffix) }

    public var text: String {
        pieces.compactMap { if case .text(let text) = $0 { text } else { nil } }.joined(separator: "\n\n")
    }

    /// The widgets it shows, by ID.
    public var widgetIds: [String] {
        pieces.compactMap { if case .widget(let widgetId, _, _) = $0 { widgetId } else { nil } }
    }

    /// The sidebar proposals it shows, by artifact ID.
    public var proposalIds: [String] {
        pieces.compactMap { if case .sidebarProposal(let artifactId) = $0 { artifactId } else { nil } }
    }
}

/// One picture or video a tool call presented: its bytes are
/// `GET /v0/agents/:agentId/tool-calls/:toolCallId/media/:index`. Or a
/// file a person attached to their message, `attachment`: its bytes are
/// `GET /v0/agents/:agentId/attachments/:attachment`.
public struct Media: Equatable, Sendable {
    public var toolCallId: String
    public var index: Int
    public var item: AgentWire.MediaItem
    /// The attachment's ID; nil for a tool's media.
    public var attachment: String?
    /// For an image block, `toolCallId` holds the owning message ID.
    public private(set) var imageBlob: String?
    /// Where its bytes are until the server has this conversation's copy: a
    /// file of a message being forwarded here.
    public var origin: Origin?

    public struct Origin: Equatable, Sendable {
        public var channelId: String
        public var file: MessagingWire.File { boxed.value }
        private var boxed: Boxed<MessagingWire.File>

        public init(channelId: String, file: MessagingWire.File) {
            self.channelId = channelId
            boxed = .value(file)
        }
    }

    public var isMessageMedia: Bool { attachment != nil || imageBlob != nil }

    public init(toolCallId: String, index: Int, item: AgentWire.MediaItem) {
        self.toolCallId = toolCallId
        self.index = index
        self.item = item
    }

    public init(messageId: String, index: Int, mimeType: String, blob: String) {
        self.init(toolCallId: messageId, index: index, item: .init(kind: "image", name: "", mimeType: mimeType))
        imageBlob = blob
    }

    public init(file: AgentWire.FileBlock) {
        self.init(toolCallId: "", index: 0, item: file.item)
        attachment = file.attachment
    }

    /// A channel message's file, by its digest.
    public init(channelFile file: MessagingWire.File) {
        if let sticker = file.stickerItem {
            self.init(toolCallId: "", index: 0, item: sticker)
            attachment = file.digest
            return
        }
        let kind = switch file.kind { case .photo: "image"; case .video: "video"; case .document: "document" }
        let width = file.photo?.width ?? file.video?.width
        let height = file.photo?.height ?? file.video?.height
        let thumbhash = file.photo?.preview?.thumbhash ?? file.photo?.thumbhash ?? file.video?.poster?.thumbhash
        self.init(toolCallId: "", index: 0, item: AgentWire.MediaItem(kind: kind, name: file.name, mimeType: file.mime, size: Double(file.size),
                                                                      width: width.map(Double.init), height: height.map(Double.init), thumbhash: thumbhash))
        attachment = file.digest
    }

    /// Where an account's media library keeps an attachment: the same bytes
    /// in one conversation are one attachment.
    public static func attachmentResource(agentId: String, id: String) -> String { "attachment/\(agentId)/\(id)" }

    public var isVideo: Bool { item.kind == "video" }
    /// A picture or recording; anything else is a document or file, and an
    /// unknown kind is a file.
    public var isVisual: Bool { item.kind == "image" || item.kind == "video" }

    /// What a screen knows it by.
    public var key: String {
        if let imageBlob { return "image/\(toolCallId)/\(index)/\(imageBlob)" }
        return attachment.map { "attachment/\($0)" } ?? "tool/\(toolCallId)/\(index)"
    }

    /// The shape a thumbhash's header carries, width over height
    /// (`thumbHashToApproximateAspectRatio`); nil when there is none.
    public static func hashedRatio(_ thumbhash: String?) -> Double? {
        guard var base64 = thumbhash, !base64.isEmpty else { return nil }
        base64 = base64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let hash = Data(base64Encoded: base64).map(Array.init), hash.count >= 5 else { return nil }
        let header = Int(hash[3])
        let hasAlpha = hash[2] & 0x80 != 0
        let isLandscape = hash[4] & 0x80 != 0
        let lx = isLandscape ? (hasAlpha ? 5 : 7) : header & 7
        let ly = isLandscape ? header & 7 : (hasAlpha ? 5 : 7)
        guard lx > 0, ly > 0 else { return nil }
        return Double(lx) / Double(ly)
    }
}

/// An artifact a call created, changed or took up (`artifact`
/// presentation): `shows` `latest` follows it, else it is exactly `version`.
public struct Artifact: Equatable, Sendable {
    public var id: String
    public var version: Int
    public var type: String
    public var title: String
    public var followsLatest: Bool
    /// A reference named this version: it opens that one, never the latest.
    public var pinned = false

    public init(id: String, version: Int, type: String, title: String, followsLatest: Bool) {
        self.id = id
        self.version = version
        self.type = type
        self.title = title
        self.followsLatest = followsLatest
    }

    /// Desktop's card follows the artifact from the call that created it,
    /// whose files are written after it.
    public var opensLatest: Bool { followsLatest || (version == 1 && !pinned) }
}

/// What desktop's working line reports (`AgentWorkingStatus`), projected
/// as its chat store projects it (`workingPhaseProject`,
/// `workingLabelProject`, `activityOf`): a question waiting on the person
/// first, then delegated work, a scheduled wait, a retry, a model that has
/// not answered yet, and otherwise the agent's own status.
public struct Activity: Equatable, Sendable {
    public enum Phase: Equatable, Sendable {
        case waitingForModel
        case thinking
        case preparingTools
        case runningTools
        case working
        case retrying(AgentWire.AgentRetrying)
        case waiting(AgentWire.AgentWait)
        case awaitingAnswer
        case delegating
    }

    public var phase: Phase
    /// Unix milliseconds the turn began; nil where no clock is shown.
    public var startedAt: Double?

    public init(phase: Phase, startedAt: Double?) {
        self.phase = phase
        self.startedAt = startedAt
    }

    /// The projection itself, from the agent's state and the turn's.
    /// `produced` is whether the running turn has shown anything yet.
    public static func project(working: Bool, status: String, wait: AgentWire.AgentWait?, retrying: AgentWire.AgentRetrying?, question: Bool, subagentsRunning: Int, produced: Bool, startedAt: Double?) -> Activity? {
        if question { return Activity(phase: .awaitingAnswer, startedAt: nil) }
        guard working else {
            return subagentsRunning > 0 ? Activity(phase: .delegating, startedAt: nil) : nil
        }
        let phase: Phase
        if let wait { phase = .waiting(wait) }
        else if let retrying { phase = .retrying(retrying) }
        else if !produced, ["idle", "queued", "thinking"].contains(status) { phase = .waitingForModel }
        else {
            phase = switch status {
            case "thinking": .thinking
            case "generating_tools": .preparingTools
            case "running_tools": .runningTools
            default: .working
            }
        }
        return Activity(phase: phase, startedAt: startedAt)
    }
}

/// A window read around one message: there, not in the conversation
/// (deleted, or never in it), or not read (offline).
public enum WindowOpening: Sendable { case opened, missing, failed }

public struct ChatSnapshot: Equatable, Sendable {
    /// History has been read, or there is none to read yet.
    public var loaded = false
    /// The computer's history has been read since this conversation began
    /// following its events, and none were lost since: what shows is
    /// current, not only what this phone kept (`loaded` is true for that too).
    public var synced = false
    /// When the computer's history was last read in full (ms since 1970),
    /// here or by what was kept on this phone; nil if never.
    public var syncedAt: Double?
    public var items: [ChatItem] = []
    /// The agent is at work on a run.
    public var working = false
    /// The working line; nil when there is nothing to report.
    public var activity: Activity?
    /// Older runs exist before the first one shown.
    public var hasMore = false
    /// A window read around one message (`Conversation.openAround`) that
    /// stops short of the newest: newer runs are read as the reader nears
    /// its end (`loadNewer`).
    public var hasNewer = false
    /// The message the window held now was read around; nil once the
    /// conversation is followed from its newest again.
    public var windowAround: String?
    /// The agents this one spawned, by ID, as titled (a sender a
    /// collaborator row names when the sidebar doesn't hold it).
    public var subagentTitles: [String: String] = [:]
    /// Why the conversation could not be read.
    public var error: String?
    /// The server said it has no such conversation (a 404 to its read):
    /// an agent since gone, or one a push or a link made up.
    public var notFound = false
    /// The document or todo list its task is, where this app knows its kind:
    /// the conversation is shown beside that, not on its own.
    public var about: ServerDocument.Ref?
    /// The conversation's own title, once the daemon has written one: what
    /// the header reads while its row has no name of its own.
    public var title: String?
    /// The model, account and effort the next message goes with: the last
    /// one sent, a pick, or the computer's default.
    public var mode: AgentWire.Mode?
    /// The composer's draft, and a count that moves only when it came from
    /// elsewhere (the computer, the person's other device, or this phone's
    /// kept copy): the screen sets the composer then, and never has its
    /// own typing echoed back.
    public var draft = ""
    public var draftArrivals = 0
    /// The phone's kept draft has been checked, including an empty or
    /// missing copy. A screen's unsent prefill waits for this, since a
    /// conversation read ahead may publish before its draft is attached.
    public var localDraftLoaded = false
    /// When `draft` was written (ms since 1970): a draft from elsewhere
    /// older than what is being typed here isn't shown over it.
    public var draftUpdatedAt: Double = 0
    /// The person's steering at the end of `items` that the running turn
    /// hasn't taken yet: desktop draws it under the working line, as next
    /// in the queue, until the agent takes it up.
    public var queued = 0
    /// What the loaded messages say Gen UI elements came to, this phone's
    /// optimistic copies included: what their cards' elements are joined from.
    public var actionResults: [GenUIActionResult] = []
    /// Why the last message forwarded here couldn't be, and a count that
    /// moves with each.
    public var forwardRefusal: String?
    public var forwardRefusals = 0
    public var canRetryRefusal = false
    /// The provider's latest measurement of the conversation's context
    /// (the bootstrap's, then each `agent.context.updated`); nil until one.
    public var context: AgentWire.ContextUsage?
    /// The commands the composer offers after a `/`, in the agent's order:
    /// the bootstrap's, replaced whole by `agent.slash_commands.updated`,
    /// and kept with the conversation for when the computer is away.
    public var slashCommands: [AgentWire.SlashCommand] = []
    /// How much of the transcript `items` holds (`Conversation.setDisplay`).
    /// With `automatonReplies` the screen offers no Stop, and `activity`
    /// is the pending reply's alone.
    public var display: TranscriptDisplay = .full
    /// An automaton's log (`AutomatonTranscript.log`), oldest first; empty
    /// for a conversation shown whole.
    public var log: [AutomatonLogLine] = []
    /// The agent that made this one; nil for a root, or before it is read.
    public var parentAgentId: String?
    /// Kept as no automaton's conversation (`Conversation.setOrdinary`).
    public var wasOrdinary = false

    public init() {}
}

/// How running a slash command went (`Conversation.run`), for the screen
/// to say in its own words.
public enum SlashCommandOutcome: Equatable, Sendable {
    /// Taken: a skill's message is on its way, or the command was accepted
    /// and what it does comes as events.
    case accepted
    /// The computer has no such command now (404); it left the palette.
    case unavailable
    /// It can't run in the agent's current state (409).
    case busy
    /// The computer couldn't be reached, or failed.
    case unreachable
    /// Refused for another reason (another 4xx).
    case refused
    /// A skill's message could not be kept on this phone.
    case notSaved
}

/// A picture still being read when its message was sent, an iCloud photo
/// coming down: its thumbnail stands in, with its ring, until the picture
/// itself is in (`Conversation.prepared`). `id` is the composer's for it.
public struct PreviewAttachment: Equatable, Sendable {
    public var id: String
    public var thumbnail: URL
    /// The picture's own size, so its tile has its shape from the start.
    public var width: Int?
    public var height: Int?

    public init(id: String, thumbnail: URL, width: Int? = nil, height: Int? = nil) {
        self.id = id; self.thumbnail = thumbnail; self.width = width; self.height = height
    }
}

/// One conversation over the paired computer's API: its history, read by
/// run, and the store's events applied on top (`message.*`, `run.*`,
/// `agent.updated`), all off the main thread. Sends are drawn at once and
/// confirmed by their own `message.created` echo, by ID.
public actor Conversation {
    private let client: AgentClient
    private let reviewProgress: ReviewProgress?
    private let store: Store
    private let persistence: SyncEngine?
    private var keeping: Task<Void, Never>?
    /// `keeping` waits out a working agent's long pause.
    private var keepingLong = false
    private var delivering: [String: Task<Void, Never>] = [:]
    private var conversationDirty = false
    private var deliveryWatch: Task<Void, Never>?
    private var outgoingModes: [String: AgentWire.Mode] = [:]
    private var lastKept: KeptConversation?
    private var conversationWrite: Task<Bool, Error>?
    private let checkpointOwner = SyncStorage.ConversationOwner()
    private var checkpointClaims: [String: Task<Void, Error>] = [:]
    private var attachmentCleanup: Set<String> = []
    private struct KeptConversation: Codable, Equatable, Sendable {
        struct Run: Codable, Equatable, Sendable { var id: String; var messageIds: [String]; var time: RunTime? }
        struct Picture: Codable, Equatable, Sendable { var mimeType: String; var data: Data }
        struct Send: Codable, Equatable, Sendable {
            var id: String; var text: String; var pictures: [Picture]; var accepted: Bool; var failure: String?; var mode: AgentWire.Mode?
            var files: [QueuedFile]?
            /// When it was sent, in ms; absent in what was kept before it was.
            var at: Double?
            var toolRequest: AgentWire.ToolCallRequest?
            var forward: MessageForward?
            var replyTo: AgentReply?
            var sticker: Sticker?
        }
        var runs: [Run]
        var messages: [String: AgentWire.Message]
        var pending: [String]
        var outgoing: [Send]
        var mode: AgentWire.Mode?
        var hasMore: Bool
        var slashCommands: [AgentWire.SlashCommand]?
        /// When the computer's history was last read in full, in ms; absent in what was kept before it was.
        var syncedAt: Double?
        /// `KeptConversation.schema` when it was kept. Kept by a build
        /// before messages were checked against the schema (absent), its
        /// history is read again in full once (`refreshesInFull`).
        var schema: Int?
        /// It is no automaton's (`setOrdinary`); absent where not known.
        var ordinary: Bool?

        static let schema = 1

        /// Its messages as they were kept, placeholders included, unchecked.
        static func decode(_ data: Data) throws -> KeptConversation {
            let decoder = JSONDecoder()
            decoder.userInfo[AgentWire.Message.stored] = true
            return try decoder.decode(KeptConversation.self, from: data)
        }
    }
    /// What was kept came from a build that read history unchecked: the
    /// next read is the newest page alone, nothing kept beside it.
    private var refreshesInFull = false
    private var agentId: String { didSet { itemContext += 1 } }
    private let continuation: AsyncStream<ChatSnapshot>.Continuation
    public nonisolated let updates: AsyncStream<ChatSnapshot>

    private var snapshot = ChatSnapshot()
    private var following: Task<Void, Never>?
    /// The agents this one spawns or retitles while it is open.
    private var children: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var readingAhead: Bool
    private var reloadSoon: Task<Void, Never>?
    /// History reads finished, read or failed.
    private var reads = 0
    /// Messages read for since their copies stopped fitting, with `reads`
    /// as they were. Each is read for once. History holds a message the
    /// agent is still writing only as its last whole copy left it, so one
    /// still dirty after that read waits for its next partial or whole
    /// self: read again on every word, the chat read its whole page several
    /// times a second while the agent wrote, at about 40% of a core. Its
    /// run finishing dirty reads it once more.
    private var behind: [String: Int] = [:]
    /// Each message's stream: which numbered deltas its copy holds, and
    /// what waits for a whole copy (`MessageStreams`).
    private var streams = MessageStreams()
    /// The run each streamed message is in, as its events name it, for one
    /// the run's end finds before any copy of it came.
    private var streamRuns: [String: String] = [:]
    /// Wakes when a dirty message's whole copy is overdue (`checkStreams`).
    private var streamWake: Task<Void, Never>?
    /// Events that came while history was being read, applied after it.
    private var heldEvents: [JSONValue]?
    /// Where the journal stood when the newest read taken began (the
    /// earlier of its two parts), and where the account's stream began
    /// while a read was on its way: a read that began before the stream is
    /// read again, once.
    private var readCursor: String?
    private var staleReported = false
    private var streamFrom: String?
    /// Opened before its engine asked for the stream: home's read waits
    /// until this chat's has gone (`ChatsFirst`).
    private var holdsHome = false
    /// The stream openings heard (`.resync(from: nil)`), and the one a
    /// read asked after its stream was asked for landed before.
    private var openings = 0
    private var readAtOpening: Int?
    /// The account's stream picks up where it left off (`.resync(replays:)`):
    /// its replay brings what changed in runs that had finished, so the read
    /// beside it need only bring the runs after the newest finished one held.
    /// Any other read takes the newest runs whole: a finished run is changed
    /// in place (a failure resolved, a permission answered), and that is in
    /// no run after it.
    private var anchoring = false
    /// Subagents made or retitled while history was being read, applied over
    /// the bootstrap's list.
    private var heldChildren: [JSONValue] = []
    /// What is held is a window that stops short of the newest runs
    /// (`openAround`): only what it holds takes events, nothing is kept on
    /// the phone, and newer runs come by `loadNewer`.
    private var detached = false
    /// Each message's reactions, by message ID: what reads bring, events
    /// move on (live `message.updated` events never carry them).
    private var reactions: [String: MessageReactions] = [:]
    /// The reader, whose own reactions an event's change moves.
    private var me: String?

    /// The runs, their messages, the pending ones and the runs' times,
    /// found by key (`Transcript`).
    private var transcript = Transcript()
    /// When each call running now was first seen, by call ID, in this
    /// phone's ms. The wire doesn't time a call, and its message is stamped
    /// before the model thinks, so that time stands in only for a call
    /// already running when its message was read.
    private var callStarts: [String: Double] = [:]
    /// How long each call seen to end here took, by call ID, in ms.
    private var callTimes: [String: Double] = [:]
    /// When each run began and ended, and why it ended (`run.*` metadata).
    struct RunTime: Codable, Equatable, Sendable {
        var startedAt: Double?
        var endedAt: Double?
        var reason: String?
        /// `standalone` on a run stored already finished, outside any
        /// turn, for a message the computer wrote itself. It ends no turn.
        var kind: String?
        var standalone: Bool { kind == "standalone" }

        init(_ run: AgentWire.Run) {
            startedAt = run.startedAt; endedAt = run.endedAt; reason = run.reason; kind = run.kind
        }

        init(_ run: JSONValue?) {
            startedAt = run?["startedAt"]?.numberValue; endedAt = run?["endedAt"]?.numberValue; reason = run?["reason"]?.stringValue
            kind = run?["kind"]?.stringValue
        }
    }
    /// The question the agent waits on, and how its answer stands.
    private var asking: ChatItem.Ask? { didSet { if asking?.question.id != oldValue?.question.id { itemContext += 1 } } }
    private var askingRead: Task<Void, Never>?
    /// `question.*` events, which name their agent inside the question.
    private var questionEvents: Task<Void, Never>?
    /// Questions answered while this was open, as the computer took them.
    private var answered: [String: AgentWire.Question] = [:] { didSet { itemContext += 1 } }
    /// Sends the daemon has not echoed yet, oldest first. One it accepted
    /// stays here until history or an event carries it, so no read that
    /// began before the send can take it off the screen.
    private var outgoing: [(id: String, text: String, pictures: [(mimeType: String, data: Data)], accepted: Bool, failure: String?)] = []
    private var outgoingFiles: [String: [QueuedFile]] = [:]
    private var outgoingTools: [String: AgentWire.ToolCallRequest] = [:]
    private var refusedReplies: Set<String> = []
    private var outgoingReplies: [String: AgentReply] = [:]
    private var outgoingForwards: [String: MessageForward] = [:]
    /// Sends that are a sticker, which have no words or files.
    private var outgoingStickers: [String: Sticker] = [:]
    /// When each send was made, in ms, for its bubble's time.
    private var outgoingTimes: [String: Double] = [:]
    /// Optimistic Gen UI action messages, drawn until the server's copy
    /// under the same ID comes (`notice`). Never sent: the server delivers
    /// its own.
    private var notices: [(id: String, result: GenUIActionResult)] = []
    private var admitting: Set<String> = []
    /// Standalone consumers and fixtures never persist a conversation. Every
    /// production Session supplies its account's durable engine.
    private let temporaryAttachments = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    /// Pictures already decoded, by message and block.
    private var pictures: [String: Data] = [:]
    private var mode: AgentWire.Mode?
    /// A mode the person chose here; what the daemon last ran with never
    /// replaces it.
    private var picked: AgentWire.Mode?
    /// The agent's own mode, as the computer says it last ran: what the
    /// composer shows unless the person picked one here. A draft always
    /// carries a mode (the daemon requires one), picked or not, so a
    /// draft's never stands over this.
    private var agentMode: AgentWire.Mode?
    private var modeRefresh: Task<Void, Never>?
    private var defaultMode: Task<AgentWire.Mode, Error>?
    /// The agent's own state, for the working line.
    private var status = "idle"
    private var wait: AgentWire.AgentWait?
    private var retrying: AgentWire.AgentRetrying?
    private var question = false
    private var subagentsRunning = 0
    /// The agent that manages this one: its messages are dialogue, never a collaborator's row.
    private var parentAgentId: String? { didSet { if parentAgentId != oldValue { itemContext += 1 } } }
    /// The running turn and when it began (or when a send was taken, before
    /// its run is known).
    private var activeRun: (id: String?, startedAt: Double?)?
    /// A task its first message makes (`NewTask`): until then nothing of it
    /// is on the computer, and everything that goes there waits for it.
    private var creation: NewTask?
    /// A draft task (`NewTask.isDraft`) until its first message publishes
    /// it; it outlives `creation`, which goes as soon as the draft is made.
    private var unpublished: NewTask?
    /// The mode its first message made it with went to the person's
    /// preferences, once.
    private var startRecorded = false
    /// First messages that are one of the connection's skills
    /// (`sendFirstSkill`), by ID, until the made agent's own commands say
    /// whether it offers that skill too.
    private var skillChecks: [String: String] = [:]
    /// Sends waiting for pictures still being read (`previews`), by ID:
    /// drawn from the previews, delivered once `prepared` has them.
    private var held: [String: [PreviewAttachment]] = [:]
    private var visible = false
    /// Off screen, words drawn together (`publishSoon`).
    private var publishing: Task<Void, Never>?
    /// Each run's rows and each message's as last made (`publish`), and
    /// what moves when something every row reads changes: which question
    /// waits, which are answered, who manages this agent.
    private var madeRuns: [String: MadeRun] = [:]
    private var madeMessages: [String: MadeMessage] = [:]
    private var madeSends: [String: (key: SendKey, items: [ChatItem])] = [:]
    private var itemContext: UInt64 = 0
    /// Settings › Appearance › Show thinking: the agent's reasoning is a
    /// row of its own (`ChatItem.Role.thinking`); off, it is never made.
    private var showsThinking = false { didSet { if showsThinking != oldValue { itemContext += 1 } } }
    /// On screen, the reader at the newest message and at rest.
    private var readsNewest = false
    /// How much of the transcript is shown (`TranscriptDisplay`).
    private var display: TranscriptDisplay = .full
    /// An automaton's reply awaited since, in ms (`automatonReplies` only).
    private var replyPendingSince: Double?
    /// Older pages read because the newest showed little of an automaton's chat.
    private var filled = 0
    private var filling = false

    /// The draft as desktop keeps it (`connectHappyAgent` `setDraft`): this
    /// phone's copy first, saved to the computer 300 ms after the last
    /// keystroke (a clear at once), last write wins by `updatedAt` across
    /// the person's devices, and `agent.draft.updated` brings theirs.
    private var drafts: Drafts?
    private var draft = Draft(text: "", updatedAt: 0, synced: true)
    /// Moves with every draft taken or typed: a save answered after it is stale.
    private var draftRevision = 0
    private var draftSave: Task<Void, Never>?
    /// The newest keystroke's stamp, so one arriving out of order is dropped.
    private var lastDraftEdit: Double = 0
    static let draftDebounce: Duration = .milliseconds(300)

    /// `newTask` opens the conversation of a task its first message makes,
    /// under the ID named for it here.
    public init(client: AgentClient, store: Store, agentId: String, newTask: NewTask? = nil, mode: AgentWire.Mode? = nil, persistence: SyncEngine? = nil, reviewProgress: ReviewProgress? = ReviewProgress.device, readingAhead: Bool = false) {
        self.client = client
        self.readingAhead = readingAhead && client.cluster
        self.reviewProgress = reviewProgress
        self.store = store
        self.persistence = persistence
        self.agentId = newTask?.agentId ?? agentId
        self.creation = newTask
        unpublished = newTask?.isDraft == true ? newTask : nil
        (updates, continuation) = AsyncStream.makeStream(of: ChatSnapshot.self, bufferingPolicy: .bufferingNewest(1))
        picked = mode
        self.mode = mode
        snapshot.mode = mode
    }

    // MARK: Life

    public func start() async {
        guard following == nil else { return }
        if creation == nil, !holdsHome, !readingAhead { holdsHome = store.chatsFirst.opening() }
        do { try await checkpointClaim(for: "conversation:\(agentId)").value }
        catch {
            checkpointClaims.removeValue(forKey: "conversation:\(agentId)")
            letHomeAsk()
            snapshot.error = L.native_conversation_couldNotOpenThis; publish(); return
        }
        if let creation {
            // A new task has nothing to read yet: it is shown at once, with
            // what was sent into it while it was being made (left and opened
            // again meanwhile), and followed once it has been made.
            await restoreConversation()
            if persistence?.cloud == true { await watchDelivery() }
            snapshot.loaded = true
            publish()
            defaultMode = readDefaultMode()
            following = Task {
                guard let id = try? await creation.made(), !Task.isCancelled else { return }
                await self.created(id)
            }
            return
        }
        following = Task {
            await restoreConversation()
            guard !Task.isCancelled else { return }
            await self.follow()
        }
    }

    public func stop() async {
        letHomeAsk()
        following?.cancel(); following = nil
        children?.cancel(); children = nil
        questionEvents?.cancel(); questionEvents = nil
        askingRead?.cancel(); askingRead = nil
        reading?.cancel(); reading = nil
        reloadSoon?.cancel(); reloadSoon = nil
        streamWake?.cancel(); streamWake = nil
        modeRefresh?.cancel(); modeRefresh = nil
        publishing?.cancel(); publishing = nil
        deliveryWatch?.cancel(); deliveryWatch = nil
        let sends = Array(delivering.values)
        sends.forEach { $0.cancel() }
        for send in sends { await send.value }
        if !readingAhead { _ = await saveConversationNow() }
        continuation.finish()
    }

    /// A touch or a screen took this conversation. Keep its live transcript,
    /// but never leave a person waiting behind a stalled background request.
    public func prioritize() {
        guard readingAhead else { return }
        readingAhead = false
        if publishing != nil { publish() }
        if reading != nil, !snapshot.synced { reload() }
        if snapshot.synced {
            keepConversation()
            if mode == nil, defaultMode == nil { defaultMode = readDefaultMode() }
        }
    }

    /// The conversation is on screen: what arrives is read.
    public func setVisible(_ visible: Bool) {
        if visible { prioritize() }
        self.visible = visible
        if visible, publishing != nil { publish() }
        if visible, !transcript.runs.isEmpty { markRead() }
        // Left: desktop's `releaseSession`. A window read far back is let
        // go, and the newest runs read again.
        if !visible, detached { return returnToNewest() }
        if !visible { trimHistory() }
    }

    /// Settings › Appearance › Show thinking, as the screen reads it: the
    /// rows are made again with or without the agent's reasoning.
    public func showThinking(_ shows: Bool) {
        guard shows != showsThinking else { return }
        showsThinking = shows
        if snapshot.loaded { publish() }
    }

    /// Shows the transcript as `display` has it: an automaton's chat is
    /// `automatonReplies` (`AutomatonTranscript`), set before it is shown.
    public func setDisplay(_ display: TranscriptDisplay) {
        guard display != self.display else { return }
        self.display = display
        if display == .automatonReplies { snapshot.wasOrdinary = false }
        filled = 0
        publish()
    }

    /// It is known to be no automaton's: kept, so it opens whole from now
    /// on, connected or not.
    public func setOrdinary() {
        guard !snapshot.wasOrdinary, display == .full else { return }
        snapshot.wasOrdinary = true
        keepConversation()
    }

    /// Since when an automaton's reply is awaited (`ReplyWait.since`): the
    /// working line shows "Thinking" from then while it is set, and only then.
    public func setReplyPending(since: Double?) {
        guard since != replyPendingSince else { return }
        replyPendingSince = since
        guard display == .automatonReplies else { return }
        snapshot.activity = AutomatonTranscript.activity(replyPendingSince: since)
        continuation.yield(snapshot)
    }

    /// An automaton works for hours between replies, so a page of its
    /// transcript may show next to nothing: older ones are read until there
    /// is a screen of messages, `AutomatonTranscript.fillPages` at most.
    private func fillReplies() {
        guard display == .automatonReplies, visible, !filling, snapshot.loaded, snapshot.hasMore, heldEvents == nil,
              filled < AutomatonTranscript.fillPages, snapshot.items.count < AutomatonTranscript.fillsTo else { return }
        filling = true
        filled += 1
        let first = transcript.runs.first?.id
        Task {
            await loadOlder()
            filling = false
            // A read that failed is left for the reader's own scroll.
            if transcript.runs.first?.id != first { fillReplies() }
        }
    }

    /// The reader is at the newest message and the scroll at rest: a run's
    /// end may trim what is above, as nothing read is there.
    public func setReadsNewest(_ readsNewest: Bool) {
        self.readsNewest = readsNewest
    }

    /// Someone needs it current (a voice call's read): a history read that
    /// failed is asked for again now, rather than at the next resync. One
    /// on its way, or one that went, is left alone.
    public func catchUp() {
        guard following != nil, creation == nil, heldEvents == nil, !snapshot.synced, snapshot.error != nil else { return }
        reload()
    }

    /// desktop's `trimHistory`: a conversation nobody reads keeps only its
    /// newest `keptRuns` runs in memory, as on disk; scrolling back pages
    /// the rest in again. One on screen is trimmed the same way only past
    /// twice that, and only while its reader follows the newest message.
    private func trimHistory() {
        if visible, !readsNewest || transcript.runs.count <= Self.keptRuns * 2 { return }
        let window = Self.kept(runs: transcript.runs.map { ($0.id, $0.messageIds) }, messages: transcript.messages, pending: transcript.pending)
        guard window.trimmed else { return }
        transcript.replace(runs: window.runs.map { .init(id: $0.id, messageIds: $0.messageIds) }, messages: window.messages, pending: transcript.pending, times: transcript.times)
        forgetUnheld()
        snapshot.hasMore = true
        publish()
    }

    private func created(_ id: String) async {
        creation = nil
        agentId = id
        do { try await checkpointClaim(for: "conversation:\(id)").value }
        catch { snapshot.error = L.native_conversation_couldNotOpenThis; publish(); return }
        // Typed while the daemon made it: newer than the draft it was made
        // with, which would otherwise take its place on the first read.
        if !draft.synced {
            draft.updatedAt = Self.stamp(after: draft.updatedAt)
            snapshot.draftUpdatedAt = draft.updatedAt
            draftRevision += 1
            saveDraftSoon(after: .zero)
        }
        await follow()
    }

    private func watchDelivery() async {
        if let persistence {
            let deliveryEvents = await persistence.deliveryEvents(for: agentId)
            deliveryWatch?.cancel()
            // Subscribe first, then load the outbox, then drain events. An
            // acknowledgement during the read must win over the older row.
            if let messages = try? await persistence.queuedMessages(for: agentId) {
                if persistence.cloud {
                    let queued = Set(messages.map(\.id))
                    for index in outgoing.indices {
                        let id = outgoing[index].id
                        if !queued.contains(id), !admitting.contains(id) {
                            // An older checkpoint can predate the POST response.
                            // Only a durable outbox row authorizes another send.
                            outgoing[index].accepted = true
                            outgoing[index].failure = nil
                        }
                    }
                }
                for queued in messages {
                    let copy = (queued.id, queued.text, queued.pictures.map { (mimeType: $0.mimeType, data: $0.data) }, false, queued.failure)
                    if let index = outgoing.firstIndex(where: { $0.id == queued.id }) { outgoing[index] = copy }
                    else { outgoing.append(copy) }
                    outgoingModes[queued.id] = queued.mode
                    outgoingFiles[queued.id] = queued.files
                    outgoingTools[queued.id] = queued.toolRequest
                    outgoingReplies[queued.id] = queued.replyTo
                    if queued.replyRefused == true { refusedReplies.insert(queued.id) }
                    else { refusedReplies.remove(queued.id) }
                    outgoingForwards[queued.id] = queued.forward
                    outgoingStickers[queued.id] = queued.sticker
                    if outgoingTimes[queued.id] == nil { outgoingTimes[queued.id] = Date().timeIntervalSince1970 * 1000 }
                }
                if !outgoing.isEmpty { publish() }
            }
            deliveryWatch = Task {
                for await event in deliveryEvents {
                    guard !Task.isCancelled else { return }
                    switch event {
                    case .accepted(let id): sent(id)
                    case .failed(let id, let reason):
                        failed(id, reason)
                        Happenings.errorShown(.messageSend, nil)
                    case .replyRefused(let id, let reason): failed(id, reason, replyRefused: true)
                    case .forwardRefused(let id, let reason): forwardRefused(id, reason)
                    case .retrying(let id):
                        if refusedReplies.remove(id) != nil { outgoingReplies[id] = nil }
                        if let index = outgoing.firstIndex(where: { $0.id == id }), outgoing[index].failure != nil {
                            outgoing[index].failure = nil
                            publish()
                        }
                    case .allowed: deliverWaiting()
                    }
                }
            }
        }
    }

    private func follow() async {
        await watchDelivery()
        let events = await store.conversationEvents(agentId)
        // Only a retitling of an agent's: every warm conversation follows
        // these, and a working agent's update comes with every word.
        let spawned = await store.events(matching: ["agent.created", "agent.updated"]) { event in
            event["type"] != .string("agent.updated") || event["payload"]?["changes"]?["title"] != nil
        }
        let asked = await store.events(matching: ["question."])
        // Stopped while those were asked for: nothing is followed.
        if Task.isCancelled { return }
        children?.cancel()
        children = Task { [weak self] in
            for await event in spawned {
                guard let self, !Task.isCancelled else { return }
                guard case .event(let envelope) = event else { continue }
                await child(envelope)
            }
        }
        questionEvents?.cancel()
        questionEvents = Task { [weak self] in
            for await event in asked {
                guard let self, !Task.isCancelled else { return }
                guard case .event(let envelope) = event else { continue }
                await questionEvent(envelope)
            }
        }
        reload()
        deliverWaiting()
        for await event in events {
            if Task.isCancelled { return }
            switch event {
            case .resync(let from, let stale, let replays):
                anchoring = replays
                // The stream opening: read now, a read on its way asked
                // again only if a pause came since it began (perhaps on a
                // tunnel the suspension left dead); one on a live tunnel,
                // as on a launch straight into a chat, is let land. Open: a
                // read on its way is read again as it lands if it began
                // before the stream (`adopt`).
                if let from, heldEvents != nil {
                    streamFrom = from
                } else if from == nil, !stale, heldEvents != nil {
                    // The stream's `.resync(from:)` says whether it covers.
                } else if replays, !visible, heldEvents == nil {
                    // Off screen, the replay brings what it missed.
                } else if from == nil, readAtOpening == openings {
                    // Read since this stream was asked for: its hello says whether it covers.
                } else if from.map(covered) != true {
                    // Some may be lost: not current again until the read below is in.
                    snapshot.synced = false
                    if persistence?.cloud == true { publish() }
                    reload()
                }
                if from == nil { openings += 1; readAtOpening = nil }
                deliverWaiting()
            case .event(let envelope):
                if heldEvents != nil { heldEvents?.append(envelope) } else { receive(envelope) }
            }
        }
    }

    // MARK: Reads

    private func deliverWaiting() {
        guard persistence?.cloud != true else { return }
        for send in outgoing where !send.accepted && send.failure == nil { deliver(send.id) }
    }

    /// What is pending, and the runs after the newest finished one held
    /// here, whole, while the stream replays what it missed (`anchoring`);
    /// the newest runs otherwise, when none is held, or too many came
    /// since. Events that arrive meanwhile are applied after. Asked again
    /// with backoff until a read lands, saying meanwhile why it didn't.
    private func reload() {
        reading?.cancel()
        if heldEvents == nil { heldEvents = [] }
        let client = client
        let agentId = agentId
        let anchors = anchoring
        anchoring = false
        let speculative = readingAhead
        reading = Task(priority: speculative ? .background : nil) {
            var failures = 0
            var anchored = anchors && !refreshesInFull
            while true {
                if heldEvents == nil { heldEvents = [] }
                let after = anchored && !speculative ? anchor() : nil
                let resets = await store.carrierResets
                // Its engine stopped (signed out): nothing is asked, and the
                // read fails as one on its closed client did.
                guard await store.chatsFirst.wait() else { letHomeAsk(); failed(CancellationError()); return }
                let opening = holdsHome ? openings : nil
                if !speculative { client.chatReads.began() }
                do {
                    let chat: AgentClient.Chat
                    if speculative {
                        chat = try await client.chatReads.warm { [store] in
                            try await client.chat(agentId, after: nil, store: store)
                        }
                    } else {
                        async let page = client.chat(agentId, after: after?.message, store: store)
                        letHomeAsk()
                        chat = try await page
                    }
                    let start = chat.bootstrap
                    var history = chat.history
                    var since = after?.run
                    if since != nil, history.hasMore { history = try await client.messages(agentId); since = nil }
                    if !speculative { client.chatReads.ended() }
                    if Task.isCancelled { return }
                    if let opening { readAtOpening = opening }
                    adopt(start, history, since: since)
                    return
                } catch {
                    if !speculative { client.chatReads.ended() }
                    if Task.isCancelled { return }
                    // Failed speculation is discarded by the warmer. No
                    // retry loop, error banner or account failure report.
                    if speculative { failed(error); return }
                    // A message the computer no longer holds: the newest runs instead, at once.
                    if after != nil, case AgentClientError.status = error { anchored = false; continue }
                    // Let go with its client (a network change): asked again, unsaid.
                    if await store.carrierResets == resets { failed(error) }
                }
                do { try await Task.sleep(for: .seconds(min(30, 1 << min(failures, 5)))) } catch { return }
                failures += 1
            }
        }
    }

    /// A read that didn't land: shown with what came meanwhile.
    private func failed(_ error: Error) {
        reads += 1
        snapshot.synced = false
        snapshot.error = Store.describe(error)
        snapshot.notFound = (error as? AgentClientError)?.status == 404
        if !readingAhead, let account = persistence?.cloudConnection, !snapshot.notFound, !staleReported, !(error is CancellationError) {
            Happenings.post(.cloudSyncFailed(account, .chat))
            staleReported = true
        }
        snapshot.loaded = true
        let held = heldEvents ?? []
        heldEvents = nil
        for event in held { receive(event, publishes: false) }
        // Kept rows show over a failed read, which is asked again by
        // itself; only an empty chat on screen is one seen to fail.
        if visible, transcript.runs.isEmpty, transcript.pending.isEmpty, outgoing.isEmpty {
            Happenings.errorShown(.conversationLoad, error)
        }
        publish()
    }

    /// The newest run held here that has finished, and its last message,
    /// which a read after brings every run since. A placeholder's own ID
    /// (`AgentWire.Message.isLocal`) is unknown to the server: such a run
    /// is passed over.
    private func anchor() -> (run: String, message: String)? {
        for run in transcript.runs.reversed() where transcript.times[run.id]?.endedAt != nil {
            if let last = run.messageIds.last, !AgentWire.Message.isLocal(last) { return (run.id, last) }
        }
        return nil
    }

    /// `since`: `history` holds the runs after that one, which is kept
    /// with every run before it.
    private func adopt(_ start: AgentWire.Bootstrap, _ history: AgentWire.MessagesResponse, since: String? = nil) {
        reads += 1
        // The agent's own mode stands over the draft's: a draft carries
        // whatever mode its device had, picked or not, and would otherwise
        // keep one the agent no longer runs with.
        if let current = start.mode { agentMode = current }
        mode = picked ?? agentMode ?? start.draft?.value?.mode ?? mode
        snapshot.mode = mode
        if let draft = start.draft { adoptDraft(draft, publishes: false) }
        if !readingAhead, mode == nil, defaultMode == nil { defaultMode = readDefaultMode() }
        // A newest-page refresh is not a deletion of older pages already
        // downloaded. Retain them until a complete history says otherwise.
        let refreshed = Set(history.runs.map(\.id))
        var runs: [Transcript.Run] = []
        var messages: [String: AgentWire.Message] = [:]
        var times = transcript.times
        if refreshesInFull {
            refreshesInFull = false
        } else if let since, let index = transcript.runs.firstIndex(where: { $0.id == since }) {
            runs = transcript.runs[...index].filter { !refreshed.contains($0.id) }
        } else if persistence != nil && history.hasMore {
            runs = transcript.runs.filter { !refreshed.contains($0.id) }
        }
        for id in runs.lazy.flatMap(\.messageIds) { messages[id] = transcript[message: id] }
        for run in history.runs {
            var ids = (run.messages ?? []).map(\.id)
            // A read after a message answers its run from after it: the
            // messages held up to it stay, before what came.
            if run.id == since, let held = transcript.run(run.id) {
                let read = Set(ids)
                let kept = held.messageIds.filter { !read.contains($0) }
                for id in kept { messages[id] = transcript[message: id] }
                ids = kept + ids
            }
            runs.append(.init(id: run.id, messageIds: ids))
            times[run.id] = RunTime(run)
            for message in run.messages ?? [] { messages[message.id] = message }
        }
        for message in start.pending ?? [] { messages[message.id] = message }
        takeReactions(history.runs.flatMap { $0.messages ?? [] } + (start.pending ?? []))
        transcript.replace(runs: runs, messages: messages, pending: (start.pending ?? []).map(\.id), times: times)
        let readAt = start.cursor.flatMap { first in history.cursor.map { min(first, $0) } }
        adoptStreams(history, pending: start.pending ?? [], readAt: readAt)
        forgetUnheld()
        let echoed = Set(messages.keys)
        if let persistence, persistence.cloud {
            let confirmed = outgoing.map(\.id).filter { messages[$0]?.role == "user" }
            if !confirmed.isEmpty {
                let agentId = agentId
                Task { for id in confirmed { await persistence.confirmMessage(id, for: agentId) } }
            }
        }
        attachmentCleanup.formUnion(echoed)
        for id in echoed { outgoingReplies[id] = nil; refusedReplies.remove(id) }
        outgoing.removeAll { echoed.contains($0.id) }
        notices.removeAll { echoed.contains($0.id) }
        // A send taken before the daemon started its run keeps the line
        // and the send's clock until the run's own events come.
        let awaiting = activeRun != nil && activeRun?.id == nil && (outgoing.contains { $0.accepted } || !transcript.pending.isEmpty)
        snapshot.working = start.agent.isWorking || awaiting
        snapshot.context = start.context
        if let commands = start.slashCommands { snapshot.slashCommands = commands }
        adoptAgent(start.agent)
        if start.agent.isWorking, let run = history.runs.last, run.status == "running" {
            activeRun = (run.id, run.startedAt)
        } else if !awaiting {
            activeRun = nil
        }
        if since == nil { snapshot.hasMore = history.hasMore }
        // A read joins the window to the newest runs.
        detached = false
        snapshot.hasNewer = false
        snapshot.windowAround = nil
        if let subagents = start.subagents {
            // desktop's `projectSubagents`: an untitled child is "Subagent".
            snapshot.subagentTitles = Dictionary(subagents.map { ($0.id, $0.title ?? "") }, uniquingKeysWith: { first, _ in first })
        }
        snapshot.loaded = true
        let needsCoverage = streamFrom.map { from in readAt.map { $0 < from } ?? true } ?? false
        streamFrom = nil
        snapshot.synced = !needsCoverage
        if snapshot.synced {
            staleReported = false
            readCursor = readAt
            snapshot.syncedAt = Date().timeIntervalSince1970 * 1000
        }
        snapshot.error = nil
        snapshot.notFound = false
        let held = heldEvents ?? []
        heldEvents = nil
        for event in held { receive(event, publishes: false) }
        let early = heldChildren
        heldChildren = []
        for event in early { child(event, publishes: false) }
        for (id, _) in streams.dirty { streamChanged(id) }
        publish()
        if visible { markRead() }
        if needsCoverage { reload() }
    }

    /// A read's messages are whole copies without a `seq`; a finished run's
    /// take no more words, a deletion the read began before stands, and a
    /// message it no longer holds is forgotten (`MessageStreams.Event`).
    private func adoptStreams(_ history: AgentWire.MessagesResponse, pending: [AgentWire.Message], readAt: String?) {
        let now = Self.now()
        for id in Array(streams.ids) where !transcript.holds(id) {
            streams.apply(.absent(id, readCursor: readAt), to: &transcript, now: now)
        }
        for run in history.runs {
            for message in run.messages ?? [] { streams.apply(.history(message, readCursor: readAt), to: &transcript, now: now) }
            guard run.endedAt != nil || run.status != "running" else { continue }
            for message in run.messages ?? [] { streams.apply(.finished(message.id), to: &transcript, now: now) }
        }
        for message in pending { streams.apply(.history(message, readCursor: readAt), to: &transcript, now: now) }
    }

    deinit {
        if holdsHome { store.chatsFirst.asked() }
    }

    private func letHomeAsk() {
        guard holdsHome else { return }
        holdsHome = false
        store.chatsFirst.asked()
    }

    /// The newest read taken began after the stream that began at `from`.
    private func covered(_ from: String) -> Bool { readCursor.map { from <= $0 } == true }

    /// Build the detail off the main thread. A full presentation restores
    /// command output and file hunks as well as a tool's raw fields. Never
    /// show an answer that raced a replacement or removal of the message.
    public func fullToolCall(_ tool: ChatItem.Tool) async -> ToolDetail? {
        guard let location = transcript.location(holdingCall: tool.callId) else { return nil }
        let revision = transcript.revision(ofMessage: location.messageId)
        var whole = tool
        let raw: (arguments: JSONValue?, result: JSONValue?)
        if let expected = tool.summaryRevision {
            guard revision == expected,
                  let data = await expandedCall(tool.callId, in: location.messageId, revision: expected),
                  data.name == tool.name, data.status == tool.status else { return nil }
            whole.presentation = data.presentation ?? tool.presentation
            raw = (data.arguments, data.result)
        } else {
            // A server without summaries supplies raw data with the run.
            let next = location.run + 1
            let before = transcript.runs.indices.contains(next) ? transcript.runs[next].id : nil
            guard let block = try? await client.toolCall(agentId, id: tool.callId, before: before) else { return nil }
            raw = (block["arguments"], block["result"])
        }
        guard !Task.isCancelled, revision == transcript.revision(ofMessage: location.messageId),
              transcript.location(holdingCall: tool.callId)?.messageId == location.messageId else { return nil }
        return ToolDetail(whole, full: raw)
    }

    /// One retry for a dropped request or temporarily unavailable server.
    /// A removed call, permission error or malformed response is final.
    private func expandedCall(_ id: String, in message: String, revision: UInt64) async -> AgentClient.ToolData? {
        do {
            return try await client.toolData(agentId, messageId: message, id: id)
        } catch AgentClientError.status(let status, _, _) {
            guard [500, 502, 503, 504].contains(status) else { return nil }
        } catch let error as URLError {
            guard [.timedOut, .networkConnectionLost, .cannotConnectToHost].contains(error.code) else { return nil }
        } catch { return nil }
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled, transcript.revision(ofMessage: message) == revision,
              transcript.location(holdingCall: id)?.messageId == message else { return nil }
        return try? await client.toolData(agentId, messageId: message, id: id)
    }

    /// The window around `messageId`: the runs holding it, whole, and about
    /// fifty messages either side (sidebar-folders-mentions-presence 3.5),
    /// in place of what is held, for a link or a mention to open on. Events
    /// that come while it is read are laid on it after.
    public func openAround(_ messageId: String) async -> WindowOpening {
        guard creation == nil else { return .failed }
        reading?.cancel()
        reading = nil
        if heldEvents == nil { heldEvents = [] }
        let page: AgentWire.MessagesResponse
        do {
            page = try await client.messages(agentId, around: messageId)
        } catch {
            releaseHeld()
            // A message gone, or never here.
            if (error as? AgentClientError)?.status == 404 { return .missing }
            // A read stopped (offline): the newest runs are asked for again.
            reload()
            return .failed
        }
        var messages: [String: AgentWire.Message] = [:]
        var times: [String: RunTime] = [:]
        for id in transcript.pending { messages[id] = transcript[message: id] }
        for run in page.runs {
            times[run.id] = RunTime(run)
            for message in run.messages ?? [] { messages[message.id] = message }
        }
        transcript.replace(runs: page.runs.map { .init(id: $0.id, messageIds: ($0.messages ?? []).map(\.id)) }, messages: messages,
                           pending: transcript.pending, times: times)
        takeReactions(page.runs.flatMap { $0.messages ?? [] })
        adoptStreams(page, pending: [], readAt: page.cursor)
        forgetUnheld()
        detached = page.hasMoreAfter == true && page.anchorPending != true
        snapshot.hasMore = page.hasMoreBefore ?? page.hasMore
        snapshot.hasNewer = detached
        snapshot.windowAround = messageId
        releaseHeld()
        publish()
        return .opened
    }

    /// The runs after the window's last message, a page at a time; once
    /// there are no more, the conversation is followed from its newest
    /// again with a read after the newest finished run held.
    public func loadNewer() async {
        guard detached, heldEvents == nil, let last = transcript.runs.last?.messageIds.last(where: { !AgentWire.Message.isLocal($0) }),
              let lastRun = transcript.runs.last?.id else { return }
        do {
            let page = try await client.messages(agentId, after: last)
            guard detached, transcript.runs.last?.id == lastRun else { return }
            for run in page.runs {
                times(run)
                if transcript.run(run.id) == nil {
                    transcript.append(read: run)
                } else {
                    for message in run.messages ?? [] {
                        transcript.set(message)
                        transcript.place(message.id, in: run.id)
                    }
                }
            }
            adoptStreams(page, pending: [], readAt: page.cursor)
            takeReactions(page.runs.flatMap { $0.messages ?? [] })
            if !page.hasMore {
                anchoring = true
                reload()
            }
            publish()
        } catch {}
    }

    /// The window let go: the newest runs read again, as on opening.
    public func returnToNewest() {
        guard detached else { return }
        detached = false
        snapshot.hasNewer = false
        snapshot.windowAround = nil
        // Current again once the newest runs are read.
        snapshot.synced = false
        refreshesInFull = true
        reload()
    }

    private func times(_ run: AgentWire.Run) {
        transcript.setTime(RunTime(run), for: run.id)
    }

    /// The events held while a read was on its way, applied now.
    private func releaseHeld() {
        let held = heldEvents ?? []
        heldEvents = nil
        for event in held { receive(event, publishes: false) }
    }

    public func loadOlder() async {
        guard snapshot.hasMore, heldEvents == nil, let first = transcript.runs.first?.id else { return }
        do {
            let page = try await client.messages(agentId, before: first)
            guard transcript.runs.first?.id == first else { return }
            transcript.prepend(page.runs.filter { transcript.run($0.id) == nil })
            takeReactions(page.runs.flatMap { $0.messages ?? [] })
            snapshot.hasMore = page.hasMore
            publish()
            // A page that lands after its reader left goes again with the rest.
            if !visible { trimHistory() }
        } catch {}
    }

    /// History disagreed with an event: read it again, 300 ms on. Once a
    /// word is missed every later one disagrees too, so the wait is never
    /// started again: restarted with each, as it was, the chat stayed
    /// where it broke for as long as the agent kept writing. Events that
    /// come during the read are laid on it after (`Delta.replay_is_free`).
    private func reconcile() {
        guard reloadSoon == nil else { return }
        reloadSoon = Task {
            try? await Task.sleep(for: .milliseconds(300))
            if Task.isCancelled { return }
            reloadSoon = nil
            reload()
        }
    }

    /// The run's messages take no more words; one that ends dirty is read
    /// for once more, now that history has it whole.
    private func settleStreams(ofRun runId: String) {
        var ids = Set(transcript.run(runId)?.messageIds ?? [])
        for (id, run) in streamRuns where run == runId { ids.insert(id) }
        let now = Self.now()
        for id in ids {
            streams.apply(.finished(id), to: &transcript, now: now)
            streamRuns[id] = nil
            if streams.isDirty(id) { behind[id] = nil }
            streamChanged(id)
        }
    }

    /// A copy that stopped fitting waits for a whole one, a partial at
    /// most every 5 s, and is read again once that is overdue
    /// (`MessageStreams.rereadDue`); one whose run finished dirty at once.
    private func streamChanged(_ id: String) {
        guard streams.isDirty(id) else { behind[id] = nil; return }
        if streams.rereadDue(id, now: Self.now(), grace: .infinity) { return readFor(id) }
        // Woken once for every dirty message: restarted with each word,
        // the wait would never end while the agent wrote.
        if streamWake == nil { wakeForStreams(after: .zero) }
    }

    private func wakeForStreams(after delay: Duration) {
        streamWake = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            await self?.checkStreams()
        }
    }

    private func checkStreams() async {
        // Without `capabilities.messagePartials` no partial comes: read at once.
        let grace = await store.sendsMessagePartials() ? MessageStreams.partialGrace : 0
        // Stopped meanwhile: nothing is read.
        guard !Task.isCancelled else { return }
        streamWake = nil
        let now = Self.now()
        var next: Double?
        for (id, since) in streams.dirty {
            if streams.rereadDue(id, now: now, grace: grace) { readFor(id) }
            else if let since { next = min(next ?? .infinity, since + grace - now) }
        }
        if let next, streamWake == nil { wakeForStreams(after: .milliseconds(Int(next.rounded(.up)))) }
    }

    /// The conversation read for message `id`, once until a whole copy
    /// mends it.
    private func readFor(_ id: String) {
        if let since = behind[id] {
            // Read for since it broke: its next whole copy mends it.
            if reads > since { return }
        } else {
            behind[id] = reads
        }
        if persistence?.cloud == true, snapshot.synced { snapshot.synced = false; publish() }
        reconcile()
    }

    /// The calls of `message` still running, or every one it holds.
    private static func runningCalls(_ message: AgentWire.Message?, all: Bool = false) -> Set<String> {
        var calls: Set<String> = []
        for case .toolCall(let id, _, let status, _, _, _, _, _) in message?.content ?? [] where all || status == "running" { calls.insert(id) }
        return calls
    }

    static func now() -> Double { Date().timeIntervalSince1970 * 1000 }

    // MARK: Reactions

    /// The reader's user ID, whose own reactions events move.
    public func setMe(_ userId: String?) { me = userId }

    /// The reactions `messages` were read with: a message without any has none.
    private func takeReactions(_ messages: [AgentWire.Message]) {
        for message in messages where !AgentWire.Message.isLocal(message.id) { reactions[message.id] = message.heldReactions }
    }

    /// Each message's chips on its last row of words.
    private func attachReactions(_ items: inout [ChatItem]) {
        guard reactions.values.contains(where: { !$0.isEmpty }) else { return }
        var last: [String: Int] = [:]
        for (index, item) in items.enumerated() {
            switch item.role {
            case .user, .agent: break
            default: continue
            }
            let messageId = item.enclosingMessageId
            if reactions[messageId]?.isEmpty == false { last[messageId] = index }
        }
        for (messageId, index) in last {
            guard let held = reactions[messageId] else { continue }
            items[index].reactions = ChatItem.Reaction.chips(held)
            items[index].reactionsOn = messageId
        }
    }

    /// `message.reactions.updated`: the next revision applied, a gap read again.
    private func reactionsChanged(_ payload: JSONValue) {
        guard let messageId = payload["messageId"]?.stringValue, transcript.holds(messageId),
              let revision = payload["revision"]?.numberValue.flatMap(Int.init(exactly:)),
              let list = MessageReactions.reactions(payload["reactions"]) else { return }
        var held = reactions[messageId] ?? MessageReactions()
        switch held.apply(revision: revision, reactions: list, change: MessageReactions.Change(payload["change"]), me: me) {
        case .applied: reactions[messageId] = held
        case .stale: return
        case .gap: rereadReactions(messageId)
        }
    }

    private func rereadReactions(_ messageId: String) {
        let (client, agentId) = (client, agentId)
        Task {
            guard let answer = try? await client.reactions(agentId, messageId: messageId) else { return }
            self.tookReactions(answer, for: messageId)
        }
    }

    private func tookReactions(_ answer: ReactionsAnswer, for messageId: String) {
        let held = answer.held
        // An event that came meanwhile stands over an older answer.
        if let current = reactions[messageId], current.revision > held.revision { return }
        reactions[messageId] = held
        publish()
    }

    /// The reader's own `emoji` on `messageId`, added or taken back: shown at
    /// once, then as the server answers. A refusal reads the message's
    /// reactions again and is thrown.
    public func react(_ messageId: String, emoji: String) async throws {
        var held = reactions[messageId] ?? MessageReactions()
        let on = !held.mine.contains(emoji)
        held.toggle(emoji, me: me)
        reactions[messageId] = held
        publish()
        do {
            let answer = try await client.react(agentId, messageId: messageId, emoji: emoji, on: on)
            tookReactions(answer, for: messageId)
        } catch {
            rereadReactions(messageId)
            throw error
        }
    }

    private func windowHolds(_ type: String, _ payload: JSONValue) -> Bool {
        switch type {
        case "message.created", "message.updated", "message.partial", "message.delta", "message.deleted":
            let id = payload["message"]?["id"]?.stringValue ?? payload["messageId"]?.stringValue ?? payload["id"]?.stringValue
            return id.map(transcript.holds) ?? false
        case "run.started":
            return payload["run"]?["id"]?.stringValue.flatMap(transcript.run) != nil
        case "run.boundary":
            return payload["startedRun"]?["id"]?.stringValue.flatMap(transcript.run) != nil
        default:
            return true
        }
    }

    // MARK: Events

    private func receive(_ event: JSONValue, publishes: Bool = true) {
        guard let type = event["type"]?.stringValue else { return }
        let payload = event["payload"] ?? .null
        // A window short of the newest takes only what touches what it
        // holds; the rest comes when its newer pages are read.
        if detached, !windowHolds(type, payload) { return }
        switch type {
        case "message.created", "message.updated", "message.partial", "message.delta", "message.deleted":
            guard let change = MessageStreams.Event(event, decode: { Self.decodeMessage($0, cursor: event["cursor"]?.stringValue) }) else { return }
            let id = change.messageId
            let runId = payload["runId"]?.stringValue
            if let runId { streamRuns[id] = runId }
            let calls = Self.runningCalls(transcript[message: id], all: true)
            let running = Self.runningCalls(transcript[message: id])
            streams.apply(change, to: &transcript, now: Self.now())
            for call in Self.runningCalls(transcript[message: id]).subtracting(calls) where callStarts[call] == nil { callStarts[call] = Self.now() }
            if let message = transcript[message: id] {
                for call in running.subtracting(Self.runningCalls(message)) { callTimes[call] = max(0, Self.now() - (callStarts[call] ?? message.createdAt)) }
            }
            switch change {
            case .created, .updated:
                attachmentCleanup.insert(id)
                outgoing.removeAll { $0.id == id }
                notices.removeAll { $0.id == id }
                UploadProgressBoard.shared.clear(message: id)
                if transcript.holds(id) {
                    if let runId { transcript.place(id, in: runId) } else { transcript.wait(id) }
                }
            case .partial, .delta:
                if transcript.holds(id), let runId { transcript.place(id, in: runId) }
            case .deleted:
                madeMessages[id] = nil
                streamRuns[id] = nil
            default:
                break
            }
            streamChanged(id)
        case "message.reactions.updated":
            reactionsChanged(payload)
        case "run.started":
            guard let runId = payload["run"]?["id"]?.stringValue else { return }
            transcript.accept(payload["acceptedMessageIds"]?.arrayValue?.compactMap(\.stringValue) ?? [], into: runId)
            snapshot.working = true
            activeRun = (runId, payload["run"]?["startedAt"]?.numberValue)
            transcript.setTime(RunTime(payload["run"]), for: runId)
            refreshAgentMode()
        case "run.boundary":
            guard let runId = payload["startedRun"]?["id"]?.stringValue else { return }
            transcript.accept(payload["acceptedMessageIds"]?.arrayValue?.compactMap(\.stringValue) ?? [], into: runId)
            snapshot.working = true
            activeRun = (runId, payload["startedRun"]?["startedAt"]?.numberValue)
            if let finished = payload["finishedRun"]?["id"]?.stringValue {
                transcript.setTime(RunTime(payload["finishedRun"]), for: finished)
                settleStreams(ofRun: finished)
            }
            transcript.setTime(RunTime(payload["startedRun"]), for: runId)
            refreshAgentMode()
        case "run.finished":
            let finished = payload["run"]?["id"]?.stringValue
            let time = RunTime(payload["run"])
            if let finished {
                transcript.setTime(time, for: finished)
                settleStreams(ofRun: finished)
            }
            if time.standalone { break }
            snapshot.working = false
            settle()
            if visible { markRead() }
            trimHistory()
        case "agent.updated":
            guard let changes = payload["changes"] else { return }
            // A working agent's comes with every word, mostly saying
            // nothing new: only a change is drawn.
            let before = agentState
            if let status = changes["status"]?.stringValue {
                self.status = status
                snapshot.working = status != "idle"
                if status == "idle" { settle() }
            }
            // Present and null clears; absent leaves it.
            if let value = changes["wait"] { wait = value == .null ? nil : Self.decode(AgentWire.AgentWait.self, value) }
            if let value = changes["retrying"] { retrying = value == .null ? nil : Self.decode(AgentWire.AgentRetrying.self, value) }
            if let value = changes["pendingQuestionId"] {
                question = value.stringValue != nil
                waitsOn(value.stringValue)
            }
            if let running = changes["subagents"]?["running"]?.numberValue.flatMap(Int.init(exactly:)) { subagentsRunning = running }
            if let value = changes["title"] { snapshot.title = value.stringValue }
            // It took content, while it is open here perhaps.
            if parentAgentId == nil, let about = AgentWire.About(of: changes) { snapshot.about = about.document }
            if agentState == before { return }
        case "agent.draft.updated":
            guard let draft = payload["draft"].flatMap({ Self.decode(AgentWire.Draft.self, $0) }) else { return }
            adoptDraft(draft, publishes: false)
        case "agent.context.updated":
            // A complete replacement; null clears it (a fresh conversation).
            guard let value = payload["context"] else { return }
            let context = value == .null ? nil : Self.decode(AgentWire.ContextUsage.self, value)
            guard value == .null || context != nil, context != snapshot.context else { return }
            snapshot.context = context
        case "agent.slash_commands.updated":
            guard let commands = AgentWire.SlashCommand.catalog(payload["slashCommands"]), commands != snapshot.slashCommands else { return }
            snapshot.slashCommands = commands
        default:
            return
        }
        guard publishes else { return }
        // Apply every event, but build rows in batches while speculative.
        // Intent flushes the latest state before the chat is shown.
        if readingAhead || (type == "message.delta" && !visible) { publishSoon() } else { publish() }
    }

    private func publishSoon() {
        guard publishing == nil else { return }
        publishing = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            publishing = nil
            publish()
        }
    }

    /// A subagent of this one made or retitled: what its references and
    /// its messages are called by, without reading the conversation again.
    private func child(_ event: JSONValue, publishes: Bool = true) {
        // Mid-read, the bootstrap's list would replace it: it waits for it.
        if heldEvents != nil { return heldChildren.append(event) }
        let payload = event["payload"] ?? .null
        switch event["type"]?.stringValue {
        case "agent.created":
            guard let agent = payload["agent"], agent["parentAgentId"]?.stringValue == agentId, let id = agent["id"]?.stringValue else { return }
            snapshot.subagentTitles[id] = agent["title"]?.stringValue ?? ""
        case "agent.updated":
            guard let id = payload["agentId"]?.stringValue, snapshot.subagentTitles[id] != nil,
                  let title = payload["changes"]?["title"] else { return }
            snapshot.subagentTitles[id] = title.stringValue ?? ""
        default:
            return
        }
        if publishes { publish() }
    }

    /// An event's message; a placeholder without an ID of its own is named
    /// by the event's `cursor`, or a fresh one without.
    static func decodeMessage(_ value: JSONValue, cursor: String? = nil) -> AgentWire.Message? {
        guard let data = try? JSONEncoder().encode(value),
              let message = try? JSONDecoder().decode(AgentWire.Message.self, from: data) else { return nil }
        return AgentWire.Message.localIds([message], at: "event:\(cursor ?? UUID().uuidString)")[0]
    }

    /// `message.delta` applied exactly as the API says, or nil where the
    /// message must be read again. Only the block's UTF-16 view is walked,
    /// from the offset: copied out whole on every word, a long answer cost
    /// its length again per word, a third of the iPhone 12's time as a
    /// reconnect replayed the words it missed.
    static func grow(_ message: AgentWire.Message, block index: Int, offset: Int, append: String) -> AgentWire.Message? {
        growing(message, block: index, offset: offset, append: append)?.message
    }

    /// `grow`, and whether the word was new: a word replayed changes nothing.
    static func growing(_ message: AgentWire.Message, block index: Int, offset: Int, append: String) -> (message: AgentWire.Message, changed: Bool)? {
        var message = message
        guard message.content.indices.contains(index) else { return nil }
        let text: String
        switch message.content[index] {
        case .text(let current), .reasoning(let current): text = current
        default: return nil
        }
        switch growth(text, count: text.utf16.count, offset: offset, append: append) {
        case nil: return nil
        case .same: return (message, false)
        case .append(let suffix):
            if case .reasoning = message.content[index] { message.content[index] = .reasoning(text + suffix) } else { message.content[index] = .text(text + suffix) }
            return (message, true)
        }
    }

    /// What a word at UTF-16 `offset` does to a block's `text` of `count`
    /// UTF-16 units: what to append, nothing (replayed), or nil where the
    /// message must be read again. Only a word that overlaps what is there
    /// walks the text, from the offset.
    enum Growth: Equatable { case append(String), same }

    static func growth(_ text: String, count: Int, offset: Int, append: String) -> Growth? {
        guard offset >= 0, count >= offset else { return nil }
        let after = count - offset
        if after == 0 { return .append(append) }
        let units = text.utf16
        let start = units.index(units.startIndex, offsetBy: offset)
        let added = append.utf16
        if after >= added.count {
            guard units[start...].starts(with: added) else { return nil }
            return .same
        }
        guard added.starts(with: units[start...]) else { return nil }
        return .append(String(decoding: added.dropFirst(after), as: UTF16.self))
    }

    // MARK: Sending

    /// Draws the message and sends it. A new task's first message is drawn
    /// at once, before the task is made: it goes once the computer has made
    /// it, and if the computer refuses, it stays, failed, to be retried
    /// under the same names (`NewTask`), which never makes a second task.
    ///
    /// `previews` are pictures still being read, an iCloud photo coming
    /// down: drawn from their thumbnails, each with its ring, and nothing
    /// goes until `prepared` hands over the pictures themselves. `forward`: a
    /// channel message sent on with it, `text` being the comment, if any.
    @discardableResult
    public func send(id: String = ClientID.make(), text: String, pictures: [(mimeType: String, data: Data)] = [], attachments: [OutgoingAttachment] = [],
                     previews: [PreviewAttachment] = [], toolRequest: AgentWire.ToolCallRequest? = nil, forward: MessageForward? = nil, replyTo: AgentReply? = nil, sticker: Sticker? = nil) async -> Bool {
        if let replyTo {
            guard forward == nil, replyTo.conversation == nil || replyTo.conversation == agentId,
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pictures.isEmpty || !attachments.isEmpty || !previews.isEmpty || sticker != nil else { return false }
        }
        // A Cloud message is accepted only with all of its owned bytes.
        guard persistence?.cloud != true || previews.isEmpty else { return false }
        guard !outgoing.contains(where: { $0.id == id }), transcript[message: id] == nil else { return false }
        // A draft made before Private was chosen: the computer has it
        // first, so its first message never publishes it shared.
        if let task = unpublished ?? creation {
            do { try await task.settlePrivacy() } catch {
                snapshot.error = Store.describe(error)
                publish()
                return false
            }
        }
        // Sent from a window far back: the conversation is followed from its newest again.
        returnToNewest()
        admitting.insert(id)
        defer { admitting.remove(id) }
        var inline = pictures
        var files: [QueuedFile] = []
        do {
            try stage(attachments, id: id, inline: &inline, files: &files)
        } catch {
            snapshot.error = Store.describe(error)
            Happenings.errorShown(.attachmentUpload, error)
            publish()
            return false
        }
        outgoingFiles[id] = files
        outgoingTools[id] = toolRequest
        outgoingReplies[id] = replyTo
        outgoingForwards[id] = forward
        outgoingStickers[id] = sticker
        if !previews.isEmpty { held[id] = previews }
        outgoing.append((id, text, inline, false, nil))
        outgoingModes[id] = mode
        outgoingTimes[id] = Date().timeIntervalSince1970 * 1000
        if let persistence, persistence.cloud {
            do {
                try await checkpointClaim(for: "conversation:\(agentId)").value
                var message = queuedMessage(id: id, text: text, pictures: inline)
                message.checkSkill = skillChecks[id]
                let task = creation
                try await persistence.enqueueMessage(message, making: task)
                if let task, !task.isDraft { await task.sent() }
                skillChecks[id] = nil
            } catch {
                // The composer still owns the text and originals. There must
                // be no second, retryable copy if the SQLite write failed.
                outgoing.removeAll { $0.id == id }
                outgoingFiles[id] = nil
                outgoingModes[id] = nil
                outgoingTimes[id] = nil
                outgoingTools[id] = nil
                outgoingReplies[id] = nil
                outgoingForwards[id] = nil
                outgoingStickers[id] = nil
                attachmentCleanup.insert(id)
                snapshot.error = L.native_conversation_couldNotSaveThis
                publish()
                return false
            }
        } else if !(await saveConversationNow()) {
            held[id] = nil
            failed(id, L.native_conversation_couldNotSaveThis)
            return false
        }
        // Written here: this chat's notifications are read.
        client.pushClears.cleared(agentId: agentId)
        if let unpublished {
            // The draft's first message publishes it; what it went with is
            // what the person's next session starts on, as a made task's is.
            self.unpublished = nil
            await unpublished.sent()
            if creation == nil, !startRecorded, let started = mode {
                startRecorded = true
                let persistence = persistence
                Task { try? await persistence?.sessionStarted(started) }
            }
        }
        // Drawn now; it goes once the task is made and its pictures are read.
        if persistence?.cloud == true {
            admitting.remove(id)
            publish()
        } else if creation != nil || held[id] != nil {
            admitting.remove(id)
            publish()
            deliver(id)
        } else if let persistence {
            do {
                try await checkpointClaim(for: "conversation:\(agentId)").value
                try await persistence.enqueueMessage(queuedMessage(id: id, text: text, pictures: inline))
            }
            catch { failed(id, L.native_conversation_couldNotSaveThis_2); return false }
            publish()
        } else {
            admitting.remove(id)
            publish()
            deliver(id)
        }
        reviewProgress?.acceptedSend()
        return true
    }

    /// The pictures a held send waited for, read in full, in its previews'
    /// order: staged as any send's are, and the message goes. Pictures that
    /// couldn't be read are left out, and a message left with nothing is
    /// taken back.
    /// `attachments` by the previews' ids.
    public func prepared(_ id: String, _ attachments: [String: OutgoingAttachment]) async {
        guard let previews = held.removeValue(forKey: id), let index = outgoing.firstIndex(where: { $0.id == id }) else { return }
        let attachments = previews.compactMap { attachments[$0.id] }
        // The previews' rings; the pictures' own start again under their keys.
        UploadProgressBoard.shared.clear(message: id)
        var inline = outgoing[index].pictures
        var files = outgoingFiles[id] ?? []
        do {
            try stage(attachments, id: id, inline: &inline, files: &files)
        } catch {
            failed(id, Store.describe(error))
            return
        }
        guard let index = outgoing.firstIndex(where: { $0.id == id }) else { return }
        outgoing[index].pictures = inline
        outgoingFiles[id] = files
        if outgoing[index].text.isEmpty, inline.isEmpty, files.isEmpty, outgoingForwards[id] == nil {
            outgoing.remove(at: index)
            outgoingModes.removeValue(forKey: id)
            outgoingTimes.removeValue(forKey: id)
            outgoingReplies.removeValue(forKey: id)
            outgoingTools.removeValue(forKey: id)
            outgoingFiles.removeValue(forKey: id)
            attachmentCleanup.insert(id)
            publish()
            return
        }
        publish()
        deliver(id)
    }

    /// Copies `attachments` in for message `id`, after any it has: small
    /// pictures inline, the rest as files.
    private func stage(_ attachments: [OutgoingAttachment], id: String, inline: inout [(mimeType: String, data: Data)], files: inout [QueuedFile]) throws {
        let staged = try AttachmentRules.stage(attachments, messageID: id,
            directory: persistence?.attachmentDirectory ?? temporaryAttachments, first: inline.count + files.count)
        var inlineBytes = inline.reduce(0) { $0 + $1.data.count }
        for file in staged {
            let supportedImage = ["image/jpeg", "image/png", "image/gif", "image/webp"].contains(file.mimeType)
            if supportedImage, file.size <= AttachmentRules.maxInlineImageBytes,
               inlineBytes + file.size <= AttachmentRules.maxInlineImageTotalBytes {
                let bytes = try Data(contentsOf: file.fileURL)
                guard bytes.count == file.size else { throw AttachmentRules.invalid("The attachment changed while being read.") }
                inline.append((file.mimeType, bytes)); inlineBytes += bytes.count
            } else { files.append(file) }
        }
    }

    /// Draws `result` at once as the person's message with ID `id`, the
    /// one the server will tell the origin agent under: the server's copy
    /// takes its place when it comes. Nothing is sent from here.
    public func notice(_ result: GenUIActionResult, id: String) {
        guard transcript[message: id] == nil else { return }
        notices.removeAll { $0.id == id }
        notices.append((id, result))
        publish()
    }

    /// Takes an optimistic action message back: the server told no one.
    public func withdraw(_ id: String) {
        guard notices.contains(where: { $0.id == id }) else { return }
        notices.removeAll { $0.id == id }
        publish()
    }

    /// Sends a failed message again, with the mode the composer shows now:
    /// a refusal is usually about the mode (its provider switched off, its
    /// model gone, and the person has picked another since), and the same
    /// one again would only be refused again, holding every later message
    /// in the conversation behind it.
    public func retry(_ id: String) {
        // Either row of a forward and its comment.
        let id = String(id.prefix { $0 != "/" })
        guard let index = outgoing.firstIndex(where: { $0.id == id }), outgoing[index].failure != nil else { return }
        if refusedReplies.remove(id) != nil { outgoingReplies[id] = nil }
        outgoing[index].failure = nil
        if let mode { outgoingModes[id] = mode }
        publish()
        if let persistence, persistence.cloud {
            let mode = outgoingModes[id]
            Task {
                do { try await persistence.retryMessage(id, mode: mode) }
                catch { failed(id, L.native_conversation_couldNotSaveThis_2) }
            }
            return
        }
        // Not made yet: the task is asked for again, under the same names.
        if creation != nil {
            deliver(id)
            return
        }
        if let persistence {
            let send = outgoing[index]
            Task {
                guard await saveConversationNow() else { failed(id, L.native_conversation_couldNotSaveThis_2); return }
                guard await checkSkill(id) else { return }
                let payload = queuedMessage(id: id, text: send.text, pictures: send.pictures)
                do {
                    try await persistence.enqueueMessage(payload)
                    try await persistence.retryMessage(id, mode: payload.mode)
                } catch { failed(id, L.native_conversation_couldNotSaveThis_2) }
            }
            return
        }
        deliver(id)
    }

    /// Takes one picture or file (`key`, its piece's id) out of a message
    /// the computer hasn't taken yet, and sends the rest of it; one left
    /// with nothing is taken back whole.
    public func removeAttachment(_ id: String, key: String) async {
        // A picture still being read: it is left out when the rest come.
        if var previews = held[id], let at = previews.indices.first(where: { UploadProgressBoard.previewKey(id, $0) == key }) {
            previews.remove(at: at)
            held[id] = previews
            UploadProgressBoard.shared.clear(message: id)
            publish()
            return
        }
        guard let piece = UploadProgressBoard.piece(key, message: id),
              let found = outgoing.first(where: { $0.id == id }), !found.accepted else { return }
        // Nothing still sending writes the message as it was.
        if let task = delivering[id] {
            task.cancel()
            await task.value
        }
        var withdrawn = false
        if let persistence {
            guard let result = try? await persistence.removeAttachment(id, piece), result.removed else { return }
            withdrawn = result.message == nil
        }
        guard let index = outgoing.firstIndex(where: { $0.id == id }), !outgoing[index].accepted else { return }
        switch piece {
        case .picture(let at):
            guard outgoing[index].pictures.indices.contains(at) else { return }
            outgoing[index].pictures.remove(at: at)
        case .file(let at):
            guard outgoingFiles[id]?.indices.contains(at) == true else { return }
            outgoingFiles[id]?.remove(at: at)
        }
        // What is left starts again under its new keys.
        UploadProgressBoard.shared.clear(message: id)
        let send = outgoing[index]
        if withdrawn || (send.text.isEmpty && send.pictures.isEmpty && (outgoingFiles[id] ?? []).isEmpty && outgoingForwards[id] == nil) {
            outgoing.remove(at: index)
            outgoingModes.removeValue(forKey: id)
            outgoingTimes.removeValue(forKey: id)
            outgoingReplies.removeValue(forKey: id)
            outgoingTools.removeValue(forKey: id)
            attachmentCleanup.insert(id)
            publish()
            return
        }
        publish()
        if persistence == nil, send.failure == nil { deliver(id) }
    }

    private func deliver(_ id: String) {
        guard delivering[id] == nil, !admitting.contains(id), held[id] == nil else { return }
        let client = client
        delivering[id] = Task {
            defer { delivering.removeValue(forKey: id) }
            do {
                if let persistence, !(await persistence.deliveryAllowed) { return }
                guard await saveConversationNow() else { failed(id, L.native_conversation_couldNotSaveThis_2); return }
                // A new task: its conversation exists once the computer has
                // made it, under the ID the computer gave it. Refused (after
                // its own retries), the message shows failed, to retry.
                if let creation {
                    do { agentId = try await creation.make() }
                    catch {
                        failed(id, Store.describe(error))
                        return
                    }
                    // What it started on is what the person's next session
                    // starts on, on every device (`ModelPreferences`).
                    if outgoingModes[id] == nil {
                        outgoingModes[id] = try await sendingMode()
                        guard await saveConversationNow() else { failed(id, L.native_conversation_couldNotSaveThis_2); return }
                    }
                    if !startRecorded, let started = outgoingModes[id] {
                        startRecorded = true
                        try? await persistence?.sessionStarted(started)
                    }
                    guard await checkSkill(id) else { return }
                }
                if let persistence, !(await persistence.deliveryAllowed) { return }
                guard let outgoingIndex = outgoing.firstIndex(where: { $0.id == id }) else { return }
                let send = outgoing[outgoingIndex]
                if let persistence {
                    try await checkpointClaim(for: "conversation:\(agentId)").value
                    try await persistence.enqueueMessage(queuedMessage(id: id, text: send.text, pictures: send.pictures))
                    return
                }
                let mode: AgentWire.Mode?
                if let selected = outgoingModes[id] { mode = selected }
                else if display == .automatonReplies { mode = nil }
                else {
                    mode = try await sendingMode(); outgoingModes[id] = mode
                    guard await saveConversationNow() else { failed(id, L.native_conversation_couldNotSaveThis_2); return }
                }
                // The same ID again is the same message: a retry never doubles it.
                var attempt = 0
                while true {
                    try Task.checkCancellation()
                    if let persistence, !(await persistence.deliveryAllowed) { return }
                    do {
                        var payload = queuedMessage(id: id, text: send.text, pictures: send.pictures)
                        payload.mode = mode
                        try await client.deliverMessage(payload) { _ in }
                        break
                    } catch let error as AgentClientError where (error.status ?? 500) < 500 {
                        throw error
                    } catch {
                        attempt += 1
                        if attempt == 3 { throw error }
                        try await Task.sleep(for: .milliseconds(600 * attempt))
                    }
                }
                sent(id)
            } catch {
                // Stopped to take a picture out (`removeAttachment`), which sends the rest.
                if error is CancellationError { return }
                if persistence != nil, !(error is AgentClientError) || (error as? AgentClientError)?.status.map({ $0 >= 500 }) == true {
                    // Offline sends stay queued and resume on the account's
                    // next resync, with the same daemon message ID.
                    publish()
                } else if outgoingReplies[id] != nil, let error = error as? AgentClientError, let reason = AgentReply.refusal(error) {
                    failed(id, reason, replyRefused: AgentReply.permanentlyRefused(error))
                } else if outgoingForwards[id] != nil, let error = error as? AgentClientError, MessageForward.isRefused(error) {
                    forwardRefused(id, MessageForward.refusal(error))
                } else {
                    failed(id, Store.describe(error))
                    Happenings.errorShown(.messageSend, error)
                }
            }
        }
    }

    private func queuedMessage(id: String, text: String, pictures: [(mimeType: String, data: Data)]) -> QueuedMessage {
        var message = QueuedMessage(id: id, agentID: agentId, text: text, pictures: pictures.map { .init(mimeType: $0.mimeType, data: $0.data) }, mode: outgoingModes[id], files: outgoingFiles[id],
                                    toolRequest: outgoingTools[id], forward: outgoingForwards[id], replyTo: outgoingReplies[id], sticker: outgoingStickers[id])
        if display == .automatonReplies { message.modeless = true }
        return message
    }

    private func restoreConversation() async {
        guard let persistence, let value = try? await persistence.keptConversation("conversation:\(agentId)"),
              let kept = try? KeptConversation.decode(value) else { return }
        refreshesInFull = kept.schema != KeptConversation.schema
        takeReactions(Array(kept.messages.values))
        transcript.replace(runs: kept.runs.map { .init(id: $0.id, messageIds: $0.messageIds) }, messages: kept.messages, pending: kept.pending,
                           times: Dictionary(kept.runs.compactMap { run in run.time.map { (run.id, $0) } }, uniquingKeysWith: { _, last in last }))
        forgetUnheld()
        outgoing = kept.outgoing.map { ($0.id, $0.text, $0.pictures.map { ($0.mimeType, $0.data) }, $0.accepted, $0.failure) }
        outgoingModes = Dictionary(kept.outgoing.compactMap { send in send.mode.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        outgoingFiles = Dictionary(kept.outgoing.compactMap { send in send.files.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        outgoingTimes = Dictionary(kept.outgoing.compactMap { send in send.at.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        outgoingTools = Dictionary(kept.outgoing.compactMap { send in send.toolRequest.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        outgoingReplies = Dictionary(kept.outgoing.compactMap { send in send.replyTo.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        outgoingForwards = Dictionary(kept.outgoing.compactMap { send in send.forward.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        outgoingStickers = Dictionary(kept.outgoing.compactMap { send in send.sticker.map { (send.id, $0) } }, uniquingKeysWith: { first, _ in first })
        if let commands = kept.slashCommands { snapshot.slashCommands = commands }
        mode = picked ?? kept.mode
        snapshot.mode = mode
        snapshot.hasMore = kept.hasMore
        snapshot.syncedAt = kept.syncedAt
        if kept.ordinary == true, display == .full { snapshot.wasOrdinary = true }
        snapshot.loaded = true
        lastKept = kept
        publish()
    }

    private func keepConversation() {
        // Speculation alone never puts a new transcript on disk. An open
        // takes over this same conversation and its usual checkpointing.
        guard !readingAhead else { return }
        conversationDirty = true
        // A window far back isn't the conversation to open on next time.
        guard persistence != nil, !detached else { return }
        // The run ended during a working wait: what it wrote is kept soon.
        if keeping != nil, keepingLong, !snapshot.working {
            keeping?.cancel()
            keeping = nil
        }
        guard keeping == nil else { return }
        keeping = Task {
            while conversationDirty {
                // While the agent works its words change it many times a
                // second, and each save writes the whole conversation: then
                // it is kept every 20 s (at 5 s, saves of the warm chats were
                // an eighth of the phone's time while agents wrote). A send
                // is saved at once (`saveConversationNow`), the end of a run
                // half a second after it, and what streamed since the last
                // save is read again from the computer.
                keepingLong = snapshot.working
                let pause: Duration = keepingLong ? .seconds(20) : .milliseconds(500)
                do { try await Task.sleep(for: pause) } catch { return }
                keepingLong = false
                conversationDirty = false
                _ = await persistConversation()
            }
            keeping = nil
        }
    }

    private func saveConversationNow() async -> Bool {
        keeping?.cancel()
        await keeping?.value
        keeping = nil
        conversationDirty = false
        let saved = await persistConversation()
        if conversationDirty { keepConversation() }
        return saved
    }

    /// The runs the phone keeps of a conversation: desktop's window on one
    /// nobody reads (connectHappyAgent's `trimHistory`), its newest page.
    /// Older runs stay while the conversation is open, and are read again
    /// once someone scrolls back to them after it was closed.
    static let keptRuns = 100

    /// What of `runs` the phone keeps (`keptRuns`): the newest, their
    /// messages and the pending ones; `trimmed` when older runs were left out.
    static func kept(runs: [(id: String, messageIds: [String])], messages: [String: AgentWire.Message], pending: [String]) -> (runs: [(id: String, messageIds: [String])], messages: [String: AgentWire.Message], trimmed: Bool) {
        guard runs.count > keptRuns else { return (runs, messages, false) }
        let newest = Array(runs.suffix(keptRuns))
        let ids = Set(newest.flatMap(\.messageIds) + pending)
        return (newest, messages.filter { ids.contains($0.key) }, true)
    }

    private func persistConversation() async -> Bool {
        guard let persistence, snapshot.loaded || !outgoing.isEmpty else { return true }
        let window = Self.kept(runs: transcript.runs.map { ($0.id, $0.messageIds) }, messages: transcript.messages, pending: transcript.pending)
        let kept = KeptConversation(runs: window.runs.map { .init(id: $0.id, messageIds: $0.messageIds, time: transcript.times[$0.id]) }, messages: window.messages, pending: transcript.pending,
            outgoing: outgoing.filter({ held[$0.id] == nil && (!persistence.cloud || !admitting.contains($0.id)) }).map { .init(id: $0.id, text: $0.text, pictures: $0.pictures.map { .init(mimeType: $0.mimeType, data: $0.data) }, accepted: $0.accepted, failure: $0.failure, mode: outgoingModes[$0.id], files: outgoingFiles[$0.id], at: outgoingTimes[$0.id],
                toolRequest: outgoingTools[$0.id], forward: outgoingForwards[$0.id], replyTo: outgoingReplies[$0.id], sticker: outgoingStickers[$0.id]) }, mode: mode, hasMore: snapshot.hasMore || window.trimmed, slashCommands: snapshot.slashCommands, syncedAt: snapshot.syncedAt,
            schema: KeptConversation.schema, ordinary: snapshot.wasOrdinary ? true : nil)
        // When it was last read rides along with what changed, never a write of its own.
        var compared = kept
        compared.syncedAt = lastKept?.syncedAt
        guard compared != lastKept || conversationWrite != nil else { return true }
        let key = "conversation:\(agentId)"
        let claim = checkpointClaim(for: key)
        let owner = checkpointOwner
        let cleanedIDs = attachmentCleanup.subtracting(kept.outgoing.map(\.id))
        do {
            let value = try JSONEncoder().encode(kept)
            // A forced save can enter while a debounced save is suspended.
            // Chain writes so an older snapshot cannot follow this checkpoint
            // and restore a reference after its files have been removed.
            let preceding = conversationWrite
            let write = Task {
                _ = try? await preceding?.value
                try await claim.value
                return try await persistence.keepConversation(key, value: value, owner: owner)
            }
            conversationWrite = write
            let committed = try await write.value
            if conversationWrite == write {
                conversationWrite = nil
                if committed { lastKept = kept }
            }
            // Another instance now owns this cache. Sends still enter the
            // account outbox before the composer clears, but this old view
            // cannot overwrite the new checkpoint or delete its files.
            guard committed else { return true }
            for id in cleanedIDs {
                guard !id.isEmpty, id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }) else { continue }
                try? FileManager.default.removeItem(at: persistence.attachmentDirectory.appendingPathComponent(id, isDirectory: true))
                outgoingFiles.removeValue(forKey: id)
                attachmentCleanup.remove(id)
            }
            return true
        } catch {
            checkpointClaims.removeValue(forKey: key)
            snapshot.error = L.native_conversation_couldNotSaveThis_3; return false
        }
    }

    private func checkpointClaim(for key: String) -> Task<Void, Error> {
        if let claim = checkpointClaims[key] { return claim }
        let persistence = persistence
        let owner = checkpointOwner
        let claim = Task<Void, Error> {
            if let persistence { try await persistence.claimConversation(key, owner: owner) }
        }
        checkpointClaims[key] = claim
        return claim
    }

    // MARK: Slash commands

    /// New work's first message as one of the connection's global skills
    /// (`AgentClient.globalSkills`), sent as a skill always goes in a chat
    /// (`run`): `/name args` with its `read_skill` request, drawn at once,
    /// making the task or bot as any first message does. Once it is made,
    /// the new agent's own commands are read: one without that skill (a
    /// project skill took the name, or it was turned off meanwhile) gets
    /// the words alone, as an ordinary message.
    @discardableResult
    public func sendFirstSkill(id: String = ClientID.make(), _ command: AgentWire.SlashCommand, arguments: String?) async -> Bool {
        let message = SlashCommands.skillMessage(command, arguments: arguments)
        skillChecks[id] = command.name
        let accepted = await send(id: id, text: message.text, toolRequest: message.toolRequest)
        if !accepted { skillChecks[id] = nil }
        return accepted
    }

    /// The made agent's commands against the skill message `id` asks for,
    /// if it is one (`sendFirstSkill`): missing, its request is taken off
    /// and the words go alone. An older computer that sends no catalog is
    /// taken at its word. False when the message can't go yet: the
    /// commands couldn't be read, and it shows failed, to retry.
    private func checkSkill(_ id: String) async -> Bool {
        guard let name = skillChecks[id] else { return true }
        let commands: [AgentWire.SlashCommand]?
        do { commands = try await client.bootstrap(agentId).slashCommands }
        catch {
            failed(id, Store.describe(error))
            return false
        }
        skillChecks[id] = nil
        guard let commands, !commands.contains(where: { $0.name == name && $0.isSkill }) else { return true }
        outgoingTools[id] = nil
        guard await saveConversationNow() else {
            failed(id, L.native_conversation_couldNotSaveThis_2)
            return false
        }
        return true
    }

    /// Runs one of the agent's commands. A skill goes as a message (desktop
    /// aa8a2529), drawn at once and kept like any other; every other command
    /// is asked of the module that offers it, with the mode a message would
    /// go with, and shows in the transcript through the events it causes.
    public func run(_ command: AgentWire.SlashCommand, arguments: String?) async -> SlashCommandOutcome {
        if command.isSkill {
            let message = SlashCommands.skillMessage(command, arguments: arguments)
            return await send(text: message.text, toolRequest: message.toolRequest) ? .accepted : .notSaved
        }
        do {
            let mode = try await sendingMode()
            let commands = try await client.invokeSlashCommand(agentId, name: command.name, arguments: command.hasArguments ? arguments : nil, mode: mode, mutationId: ClientID.make())
            if let commands, commands != snapshot.slashCommands {
                snapshot.slashCommands = commands
                publish()
            }
            return .accepted
        } catch let error as AgentClientError {
            switch error.status {
            case 404:
                // Gone since the palette was drawn: it isn't offered again.
                snapshot.slashCommands.removeAll { $0.name == command.name }
                publish()
                return .unavailable
            case 409: return .busy
            case let status? where status < 500 && status != 408 && status != 429: return .refused
            default: return .unreachable
            }
        } catch {
            return .unreachable
        }
    }

    /// The next message goes with this model, account and effort.
    public func setMode(_ mode: AgentWire.Mode) {
        picked = mode
        self.mode = mode
        snapshot.mode = mode
        publish()
        // A draft is its text with the mode it goes with, empty or not
        // (desktop's `saveMode`): saved at once with this one.
        draft = Draft(text: draft.text, updatedAt: Self.stamp(after: draft.updatedAt), synced: false)
        snapshot.draftUpdatedAt = draft.updatedAt
        draftRevision += 1
        saveDraftSoon(after: .zero)
    }

    /// A run began, perhaps sent from elsewhere with another mode: the
    /// agent's own is read again (`GET /v0/agents/:id/mode`) and shown
    /// unless the person picked one here.
    private func refreshAgentMode() {
        guard creation == nil, modeRefresh == nil else { return }
        modeRefresh = Task { [client, agentId] in
            let current = try? await client.agentMode(agentId)
            modeRefresh = nil
            guard let current else { return }
            agentMode = current
            guard picked == nil, mode != current else { return }
            mode = current
            snapshot.mode = current
            publish()
        }
    }

    /// What a message goes with when nothing was picked: what the person's
    /// next session starts on (`ModelPreferences`), read from this
    /// computer's settings as this phone last has them.
    private func readDefaultMode() -> Task<AgentWire.Mode, Error> {
        Task { [client, persistence] in
            try await client.defaultMode(ModelPreferences(await persistence?.userSettings() ?? [:]))
        }
    }

    private func sendingMode() async throws -> AgentWire.Mode {
        if let mode { return mode }
        let task = defaultMode ?? readDefaultMode()
        defaultMode = task
        do {
            let mode = try await task.value
            // A pick made while the default was read wins.
            if let picked = self.mode { return picked }
            self.mode = mode
            if snapshot.mode == nil {
                snapshot.mode = mode
                publish()
            }
            return mode
        } catch {
            defaultMode = nil
            throw error
        }
    }

    /// Accepted: it shows as waiting until its echo or its run arrives.
    private func sent(_ id: String) {
        UploadProgressBoard.shared.clear(message: id)
        guard let index = outgoing.firstIndex(where: { $0.id == id }) else { return }
        outgoing[index].accepted = true
        // Until the run says when it began, the clock counts from the send.
        if activeRun == nil { activeRun = (nil, Date().timeIntervalSince1970 * 1000) }
        snapshot.working = true
        publish()
    }

    private func failed(_ id: String, _ reason: String, replyRefused: Bool = false) {
        guard let index = outgoing.firstIndex(where: { $0.id == id }) else { return }
        outgoing[index].failure = reason
        if replyRefused, outgoingReplies[id] != nil {
            refusedReplies.insert(id)
            snapshot.forwardRefusal = reason
            snapshot.canRetryRefusal = true
            snapshot.forwardRefusals += 1
        }
        publish()
    }

    /// What `id` forwards is gone: said once, and what the person wrote with
    /// it stays unsent, to go again on its own; alone, there is nothing left.
    private func forwardRefused(_ id: String, _ reason: String) {
        guard let index = outgoing.firstIndex(where: { $0.id == id }), outgoingForwards.removeValue(forKey: id) != nil else { return }
        snapshot.forwardRefusal = reason
        snapshot.forwardRefusals += 1
        snapshot.canRetryRefusal = !queuedMessage(id: id, text: outgoing[index].text, pictures: outgoing[index].pictures).isEmpty
        if !snapshot.canRetryRefusal {
            outgoing.remove(at: index)
            outgoingModes.removeValue(forKey: id)
            outgoingTimes.removeValue(forKey: id)
            outgoingFiles.removeValue(forKey: id)
            attachmentCleanup.insert(id)
        } else {
            outgoing[index].failure = reason
        }
        publish()
    }

    // MARK: Draft

    /// This phone's kept drafts: the one kept for this conversation shows
    /// at once, and goes to the computer if it never did.
    public func useDrafts(_ drafts: Drafts) async {
        self.drafts = drafts
        defer {
            snapshot.localDraftLoaded = true
            publish()
        }
        // A new task's is kept under the ID named for it here.
        guard let kept = await drafts.draft(agentId), kept.updatedAt > draft.updatedAt else {
            // Typed on the screen before this one, which kept its words to
            // itself: they arrive for this one.
            if !draft.text.isEmpty { snapshot.draftArrivals += 1 }
            return
        }
        draft = kept
        snapshot.draft = kept.text
        snapshot.draftUpdatedAt = kept.updatedAt
        snapshot.draftArrivals += 1
        if !kept.synced { saveDraftSoon(after: .zero) }
    }

    /// Typed here, at `at` (ms since 1970, never going back): kept and
    /// saved after the keystrokes pause, a clear at once.
    public func setDraft(_ text: String, at: Double) {
        guard at > lastDraftEdit else { return }
        lastDraftEdit = at
        guard text != draft.text else { return }
        draft = Draft(text: text, updatedAt: max(at, draft.updatedAt + 1), synced: false)
        snapshot.draft = text
        snapshot.draftUpdatedAt = draft.updatedAt
        draftRevision += 1
        saveDraftSoon(after: text.isEmpty ? .zero : Self.draftDebounce)
    }

    /// The screen goes: what waits for the pause is saved now.
    public func flushDraft() {
        if !draft.synced { saveDraftSoon(after: .zero) }
    }

    private static func stamp(after previous: Double) -> Double {
        max((Date().timeIntervalSince1970 * 1000).rounded(), previous + 1)
    }

    private func saveDraftSoon(after delay: Duration) {
        draftSave?.cancel()
        let revision = draftRevision
        draftSave = Task {
            if delay > .zero {
                try? await Task.sleep(for: delay)
                if Task.isCancelled { return }
            }
            await saveDraft(revision)
        }
    }

    private func saveDraft(_ revision: Int) async {
        let local = draft
        do {
            // A new task's draft stays on this phone until its first message
            // makes the task, then goes under the ID the computer gave it.
            if let creation {
                guard let made = await creation.madeAgentId else {
                    await drafts?.keep(agentId, local)
                    return
                }
                agentId = made
            }
            await drafts?.keep(agentId, local)
            // Cleared, it is still the mode the next message goes with.
            let value = AgentWire.DraftValue(text: local.text, mode: try await sendingMode())
            let saved = try await client.saveDraft(agentId, value: value, updatedAt: local.updatedAt, mutationId: ClientID.make())
            // Typed or taken meanwhile: that one is saved next.
            guard revision == draftRevision else { return }
            if (saved.updatedAt ?? 0) > local.updatedAt {
                // Written later on another device: it stands.
                adoptDraft(saved, publishes: true)
            } else {
                draft.synced = true
                await drafts?.keep(agentId, draft)
            }
        } catch {
            // Kept unsynced here: it goes on the next keystroke, opening or read.
        }
    }

    /// The computer's draft, from a read, an event or a save's answer: it
    /// replaces this phone's unless this phone's is newer, which goes up.
    private func adoptDraft(_ remote: AgentWire.Draft, publishes: Bool) {
        let stamp = remote.updatedAt ?? 0
        let text = remote.value?.text ?? ""
        // Older, or this phone's own coming back: this phone's stands, and
        // goes up with its own save.
        if stamp < draft.updatedAt || (stamp == draft.updatedAt && text == draft.text) {
            if stamp == draft.updatedAt { draft.synced = true }
            return
        }
        draftSave?.cancel()
        draftRevision += 1
        draft = Draft(text: text, updatedAt: stamp, synced: true)
        // Its mode only fills in for an agent whose own isn't known, and
        // never replaces a pick made here.
        if let mode = remote.value?.mode, picked == nil, agentMode == nil {
            self.mode = mode
            snapshot.mode = mode
        }
        snapshot.draftUpdatedAt = stamp
        // Only new words are set in the composer; a mode alone isn't.
        if snapshot.draft != text {
            snapshot.draft = text
            snapshot.draftArrivals += 1
        }
        if creation == nil, let drafts {
            let agentId = agentId
            let kept = draft
            Task { await drafts.keep(agentId, kept) }
        }
        if publishes { publish() }
    }

    public func abort() async {
        try? await client.abort(agentId)
    }

    /// Desktop's failure card actions: the failed turn run again, or with
    /// `mode` moved to that model and continued there. The card shows what
    /// was done at once; the continued run comes as events.
    public func resolveFailure(_ messageId: String, switchTo mode: AgentWire.Mode? = nil) async throws {
        guard !AgentWire.Message.isLocal(messageId) else { return }
        let answered = try await client.resolveFailure(agentId, messageId: messageId, switchTo: mode, mutationId: ClientID.make())
        let message = AgentWire.Message.localIds([answered], at: "failure:\(UUID().uuidString)")[0]
        transcript.set(message)
        // Moved there: the next message goes with it too, here and where
        // the draft is read again.
        if let mode { setMode(mode) } else { publish() }
    }

    // MARK: Questions

    /// The agent waits on question `id`, or on none: one it isn't showing
    /// yet is read; one it stopped waiting on leaves the end of the
    /// transcript and settles where it was asked.
    private func waitsOn(_ id: String?) {
        guard let id else {
            askingRead?.cancel(); askingRead = nil
            if let asking, asking.phase != .submitting { self.asking = nil }
            return
        }
        guard asking?.question.id != id, askingRead == nil else { return }
        let client = client
        let agentId = agentId
        askingRead = Task {
            let question = try? await client.question(agentId)
            guard !Task.isCancelled else { return }
            askingRead = nil
            if let question, question.status == "pending" { ask(question) }
        }
    }

    private func ask(_ question: AgentWire.Question) {
        guard question.agentId == nil || question.agentId == agentId, answered[question.id] == nil else { return }
        if asking?.question.id == question.id { return }
        asking = ChatItem.Ask(question: question, phase: .pending)
        publish()
        // Answered here before a relaunch and not yet taken: still sending.
        guard let persistence else { return }
        Task {
            guard let answers = await persistence.pendingAnswer(question.id),
                  let kept = await persistence.intents.pending().first(where: { $0.kind == .answer && $0.target == question.id }),
                  self.asking?.question.id == question.id, self.asking?.phase == .pending else { return }
            self.asking?.phase = .submitting
            publish()
            await settleAnswer(kept, question: question, answers: answers, persistence: persistence)
        }
    }

    /// Waits for the computer to take or refuse an answer on its way.
    private func settleAnswer(_ kept: Intent, question: AgentWire.Question, answers: [String: [String]], persistence: SyncEngine) async {
        // The person waits on it: tried at once, then kept until it goes.
        Task { await persistence.intents.attempt(kept.id) }
        let taken = await persistence.intents.outcome(kept.id)
        guard self.asking?.question.id == question.id else { return }
        if taken {
            var question = question
            question.status = "answered"
            question.answers = answers
            settle(question: question)
        } else {
            self.asking?.phase = .failed("")
            publish()
        }
    }

    /// Someone answered it, here or elsewhere, or the run stopped needing it.
    private func settle(question: AgentWire.Question) {
        if question.status == "answered" { answered[question.id] = question }
        if asking?.question.id == question.id { asking = nil }
        publish()
    }

    private func questionEvent(_ event: JSONValue) {
        let payload = event["payload"] ?? .null
        switch event["type"]?.stringValue {
        case "question.created":
            guard let question = payload["question"].flatMap({ Self.decode(AgentWire.Question.self, $0) }), question.agentId == agentId,
                  question.status == "pending" else { return }
            ask(question)
        case "question.updated":
            guard let id = payload["questionId"]?.stringValue, var question = asking?.question, question.id == id,
                  let status = payload["changes"]?["status"]?.stringValue, status != "pending" else { return }
            question.status = status
            if let answers = payload["changes"]?["answers"].flatMap({ Self.decode([String: [String]].self, $0) }) { question.answers = answers }
            settle(question: question)
        default:
            return
        }
    }

    /// Answers the question the agent waits on, each prompt by its ID
    /// (desktop's `answerInputRun`): shown as sending at once, settled when
    /// the computer takes it. A refusal says why, and the answer may go
    /// again; one that lost to another answer shows that one.
    public func answer(_ answers: [String: [String]]) async {
        guard var asking, asking.phase != .submitting, asking.phase != .answered else { return }
        asking.phase = .submitting
        self.asking = asking
        publish()
        if let persistence {
            // Kept and sent as one, offline or not; shown as sending until
            // the computer takes it, and through a relaunch.
            guard let kept = await persistence.answer(asking.question.id, agentId: agentId, answers: answers) else {
                if self.asking?.question.id == asking.question.id { self.asking?.phase = .failed(""); publish() }
                return
            }
            await settleAnswer(kept, question: asking.question, answers: answers, persistence: persistence)
            return
        }
        do {
            let returned = try await client.answerQuestion(agentId, questionId: asking.question.id, answers: answers, mutationId: ClientID.make())
            // What was asked stays as it was asked; the reply may carry only its outcome.
            var question = asking.question
            question.status = returned.status
            question.answers = returned.answers ?? answers
            settle(question: question)
        } catch {
            if case .status(409, _, _)? = error as? AgentClientError {
                // Answered or abandoned already: what stands now is read again.
                let current = try? await client.question(agentId)
                if current?.id == asking.question.id { self.asking?.phase = .pending; publish() }
                else { self.asking = nil; publish() }
                return
            }
            guard self.asking?.question.id == asking.question.id else { return }
            self.asking?.phase = .failed(Store.describe(error))
            publish()
        }
    }

    /// Read at once on this phone, and kept until the computer hears
    /// (`SyncEngine.markRead`); standalone, asked directly.
    private func markRead() {
        let client = client
        let agentId = agentId
        if let persistence {
            Task { await persistence.markRead(agentId) }
            return
        }
        Task { try? await client.markRead(agentId) }
    }

    // MARK: Snapshot

    /// `columns` as the presentation asks, or 0 for desktop's justified
    /// rows when it asks for none or for a layout the phone doesn't know.
    static func columns(_ layout: JSONValue?, count: Int) -> Int {
        if layout?["type"]?.stringValue == "columns", let columns = layout?["columns"]?.numberValue, columns == 1 || columns == 2 { return Int(columns) }
        return 0
    }

    /// An agent's text with its layout blocks as the trees they make of
    /// media shown earlier. A block that places nothing shown is its words
    /// alone (`MediaReadable`) and a line saying its pictures can't be
    /// shown, never its HTML; one that places some but lost content to a
    /// limit is the Markdown it is. One still arriving is held back until
    /// it closes.
    static func pieces(_ text: String, shown: [String: Media], streaming: Bool) -> [ChatItem.Piece] {
        made(text, shown: shown, streaming: streaming).pieces
    }

    /// `pieces`, and whether a layout block was among them: only then can
    /// what was shown earlier change them.
    private static func made(_ text: String, shown: [String: Media], streaming: Bool) -> (pieces: [ChatItem.Piece], layout: Bool) {
        var layouts = false
        var pieces: [ChatItem.Piece] = []
        func markdown(_ text: String) {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return }
            if case .text(let previous)? = pieces.last { pieces[pieces.count - 1] = .text(previous + "\n\n" + trimmed) } else { pieces.append(.text(trimmed)) }
        }
        // A reference tag still arriving is held back, not flashed as raw text.
        let text = streaming ? HappyReferences.droppingPartialTag(text) : text
        for segment in MediaBlocks.split(text) {
            switch segment {
            case .markdown(let text):
                markdown(text)
            case .layout(let layout):
                layouts = true
                if !layout.complete {
                    if !streaming { markdown(layout.raw) }
                    continue
                }
                // Each `src` names one item; the same item twice is the same index.
                var media: [Media] = []
                let parsed = MediaTree.parse(html: layout.raw) { source in
                    guard let found = shown[source] else { return nil }
                    if let index = media.firstIndex(where: { $0.key == found.key }) { return index }
                    media.append(found)
                    return media.count - 1
                }
                if parsed.placed.isEmpty {
                    markdown(MediaReadable.markdown(html: layout.raw))
                    pieces.append(.mediaUnavailable)
                    continue
                }
                guard !parsed.truncated else { markdown(layout.raw); continue }
                pieces.append(.tree(media, parsed.tree))
            }
        }
        return (pieces, layouts)
    }

    // MARK: Rows, made again only where something moved

    /// A run's rows as last made, and what from: its revision
    /// (`Transcript`), whether it was streaming, and `itemContext`. A run
    /// nothing moved in is drawn as it was without looking into it.
    private struct MadeRun {
        var revision: UInt64
        var streaming: Bool
        var context: UInt64
        var items: [ChatItem]
        /// Media its calls showed, by path, for a later layout block.
        var shows: [String: Media]
        /// A layout block in it named media shown before it, which may
        /// have moved: made again on each publish.
        var readsShown: Bool
        /// It has something of this agent's own (`produced`).
        var produces: Bool
    }

    /// A message's rows as last made, as `MadeRun`, with each block's part.
    private struct MadeMessage {
        var revision: UInt64
        var streaming: Bool
        var turn: String?
        var context: UInt64
        var items: [ChatItem] = []
        var shows: [String: Media] = [:]
        var readsShown = false
        var produces = false
        var tools = 0
        /// Each text block's pieces and each call's row, by block index.
        var blocks: [Int: MadeBlock] = [:]
        /// Each run of words' row, by its ID, with what it was made from.
        var segments: [String: (key: SegmentKey, item: ChatItem)] = [:]
    }

    /// A block's part of its message's rows, at the block's revision.
    private struct MadeBlock {
        var revision: UInt64
        var streaming: Bool
        var context: UInt64
        /// Made for an agent's own words, not dialogue.
        var agentRole: Bool
        var callId = ""
        /// A text block's pieces; for a call, what it showed, before any
        /// proposal shown earlier in the message is left out.
        var pieces: [ChatItem.Piece]
        /// What a call showed, by path; nil for a call that showed nothing.
        var shows: [String: Media]?
        /// A call's own row, and the pieces it was made with; nil, once
        /// `decided`, for a call drawn as no row.
        var row: (item: ChatItem, showing: [ChatItem.Piece])?
        var decided = false
        /// A layout block named shown media: never taken again.
        var layout = false
    }

    /// What a run of words' row is made from: its blocks at their
    /// revisions, and what else its pieces read. The same again, the row
    /// is the same.
    private struct SegmentKey: Equatable {
        var blocks: [UInt64]
        var proposed: Set<String>
        var manager: String?
        var streaming: Bool
        var role: ChatItem.Role
        var delivery: ChatItem.Delivery
        var time: Double?
        var author: String?
        var turn: String?
    }

    /// How a send stands, which alone moves its row.
    private struct SendKey: Equatable {
        var delivery: ChatItem.Delivery
        var time: Double?
        var files: [URL]
        var previews: [String]
        var forward: MessageForward?
        var replyTo: AgentReply?
    }

    /// Rows of messages and runs let go of are forgotten (after a read, a trim).
    private func forgetUnheld() {
        madeRuns = madeRuns.filter { transcript.run($0.key) != nil }
        madeMessages = madeMessages.filter { transcript[message: $0.key] != nil }
    }

    private func madeRun(_ run: Transcript.Run, streaming: Bool, shown: inout [String: Media]) -> MadeRun {
        let revision = transcript.revision(ofRun: run.id)
        if let old = madeRuns[run.id], old.revision == revision, old.streaming == streaming, old.context == itemContext, !old.readsShown {
            shown.merge(old.shows) { _, new in new }
            return old
        }
        var made = MadeRun(revision: revision, streaming: streaming, context: itemContext, items: [], shows: [:], readsShown: false, produces: false)
        var tools = 0
        var lastAgent: ChatItem?
        for id in run.messageIds {
            guard let message = transcript[message: id] else { continue }
            let rows = madeMessage(message, shown: &shown, streaming: streaming, turn: run.id)
            // While this run is open only its last agent message can
            // still change. A later message, even a hidden one, seals it.
            if message.role == "agent", id == run.messageIds.last, transcript.times[run.id]?.endedAt == nil,
               transcript.times[run.id]?.standalone != true {
                let lastContent = message.content.last { block in
                    switch block {
                    case .text(let text): !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    case .toolCall: true
                    default: false
                    }
                }
                let afterTool: Bool = if case .toolCall? = lastContent { true } else { false }
                made.items += rows.items.map { row in
                    row.derived(afterTool ? 63 : 61) {
                        $0.unfinished = true
                        $0.canAnswerWhileWorking = afterTool
                    }
                }
            } else {
                made.items += rows.items
            }
            made.shows.merge(rows.shows) { _, new in new }
            made.readsShown = made.readsShown || rows.readsShown
            made.produces = made.produces || rows.produces
            tools += rows.tools
            if let last = rows.items.last(where: { $0.role == .agent }) { lastAgent = last }
        }
        // Ended: how, after how long, and the answer to copy (desktop's
        // `turnStatus`). A standalone run was no turn.
        if let time = transcript.times[run.id], !time.standalone, let ended = time.endedAt {
            let answer = lastAgent.map(\.text).flatMap { $0.isEmpty ? nil : $0 }
            let turnEnd = ChatItem.TurnEnd(reason: time.reason ?? "completed", durationMs: time.startedAt.map { max(0, ended - $0) }, tools: tools, copyText: answer, endedAt: ended)
            let item = ChatItem(id: "\(run.id):status", role: .turnEnd(turnEnd), pieces: [], delivery: .sent, turn: run.id)
            if let kept = madeRuns[run.id]?.items.last, kept == item { made.items.append(kept) } else { made.items.append(item.stamped()) }
        }
        madeRuns[run.id] = made
        return made
    }

    private func madeMessage(_ message: AgentWire.Message, shown: inout [String: Media], streaming: Bool, turn: String?) -> MadeMessage {
        let revision = transcript.revision(ofMessage: message.id)
        let old = madeMessages[message.id]
        if let old, old.revision == revision, old.streaming == streaming, old.turn == turn, old.context == itemContext, !old.readsShown {
            shown.merge(old.shows) { _, new in new }
            return old
        }
        var made = MadeMessage(revision: revision, streaming: streaming, turn: turn, context: itemContext)
        made.produces = message.role != "user" && !message.content.isEmpty && (message.metadata?.senderAgentId ?? agentId) == agentId
        if message.role == "agent" {
            made.tools = message.content.reduce(0) { if case .toolCall = $1 { $0 + 1 } else { $0 } }
        }
        items(message, old: old, made: &made, shown: &shown)
        let manager = message.role == "agent" && message.metadata?.senderAgentId == parentAgentId && parentAgentId != nil
        if manager {
            for index in made.items.indices {
                made.items[index] = made.items[index].derived(62) {
                    $0.fromManager = manager
                }
            }
        }
        madeMessages[message.id] = made
        return made
    }

    /// What an `agent.updated` can change of what is drawn.
    private struct AgentState: Equatable {
        var status: String
        var working: Bool
        var wait: AgentWire.AgentWait?
        var retrying: AgentWire.AgentRetrying?
        var question: Bool
        var asking: String?
        var subagentsRunning: Int
        var title: String?
        var about: ServerDocument.Ref?
        var run: String?
        var startedAt: Double?
    }

    private var agentState: AgentState {
        AgentState(status: status, working: snapshot.working, wait: wait, retrying: retrying, question: question, asking: asking?.question.id,
                   subagentsRunning: subagentsRunning, title: snapshot.title, about: snapshot.about, run: activeRun?.id, startedAt: activeRun?.startedAt)
    }

    private func publish() {
        publishing?.cancel(); publishing = nil
        keepConversation()
        var items: [ChatItem] = []
        // What a layout block's `<img src>` can name: media shown earlier.
        var shown: [String: Media] = [:]
        var produced = false
        let last = transcript.lastRunId
        for run in transcript.runs {
            // The newest run while the agent works may end mid-block.
            let made = madeRun(run, streaming: snapshot.working && run.id == last, shown: &shown)
            items += made.items
            if run.id == activeRun?.id { produced = made.produces }
        }
        // A window short of the newest ends on where the newer messages come (desktop's divider).
        if detached { items.append(ChatItem(id: ChatItem.newerDividerId, role: .divider(ChatItem.newerMessages), pieces: [], delivery: .sent)) }
        // A question waiting on the person is pinned to the end, under the work.
        if let asking { items.append(ChatItem(id: asking.question.id, role: .question(asking), pieces: [], delivery: .sent)) }
        for id in transcript.pending {
            if let message = transcript[message: id] { items += madeMessage(message, shown: &shown, streaming: false, turn: nil).items }
        }
        var sends: [String: (key: SendKey, items: [ChatItem])] = [:]
        for send in outgoing {
            // A send's words and pictures stay as sent: only how it stands
            // and what of it is on its way move its row.
            let delivery: ChatItem.Delivery = send.failure.map { .failed($0) } ?? (send.accepted ? .pending : .sending)
            let key = SendKey(delivery: delivery, time: outgoingTimes[send.id], files: (outgoingFiles[send.id] ?? []).map(\.fileURL), previews: (held[send.id] ?? []).map(\.id), forward: outgoingForwards[send.id], replyTo: outgoingReplies[send.id])
            if let kept = madeSends[send.id], kept.key == key {
                sends[send.id] = kept
                items += kept.items
                continue
            }
            var pieces: [ChatItem.Piece] = send.text.isEmpty ? [] : [.text(send.text)]
            if let sticker = outgoingStickers[send.id] { pieces = [.sticker(sticker.media)] }
            for (offset, picture) in send.pictures.enumerated() {
                pieces.append(.picture(id: "\(send.id):\(offset + 1)", mimeType: picture.mimeType, data: picture.data))
            }
            for (offset, file) in (outgoingFiles[send.id] ?? []).enumerated() {
                pieces.append(.sentFile(ChatItem.SentFile(id: UploadProgressBoard.fileKey(send.id, offset), name: AttachmentRules.safeName(file.name),
                    mimeType: file.mimeType, file: file.fileURL, width: file.width, height: file.height)))
            }
            for (offset, preview) in (held[send.id] ?? []).enumerated() {
                pieces.append(.sentFile(ChatItem.SentFile(id: UploadProgressBoard.previewKey(send.id, offset), name: "",
                    mimeType: "image/jpeg", file: preview.thumbnail, width: preview.width, height: preview.height)))
            }
            var made: [ChatItem] = []
            if let forward = outgoingForwards[send.id] {
                // As it will land: over the person's own words, or alone.
                var item = ChatItem(id: pieces.isEmpty ? send.id : ChatItem.forwardId(send.id), role: .user, pieces: forward.pieces, delivery: delivery, time: outgoingTimes[send.id])
                item.forwarded = forward.landed(id: send.id, in: "", by: "", at: 0).forwardedFrom.map { .init($0) }
                made.append(item.stamped())
            }
            if !pieces.isEmpty || made.isEmpty {
                var item = ChatItem(id: send.id, role: .user, pieces: pieces, delivery: delivery, time: outgoingTimes[send.id])
                item.replyTo = outgoingReplies[send.id]?.quote
                made.append(item.stamped())
            }
            sends[send.id] = (key, made)
            items += made
        }
        madeSends = sends
        snapshot.actionResults = items.compactMap { if case .actionResult(let result) = $0.role { result } else { nil } }
        for notice in notices where transcript[message: notice.id] == nil {
            items.append(ChatItem(id: notice.id, role: .actionResult(notice.result), pieces: [], delivery: .pending, time: notice.result.at).stamped())
            snapshot.actionResults.append(notice.result)
        }
        snapshot.display = display
        if display == .automatonReplies {
            snapshot.log = AutomatonTranscript.log(items)
            items = AutomatonTranscript.shown(items)
        } else {
            snapshot.log = []
        }
        attachReactions(&items)
        snapshot.items = items
        // Only steering for a run already going: a send that starts one is
        // its first message, not next in line.
        var queued = 0
        if snapshot.working {
            for item in items.reversed() {
                guard item.role == .user, item.delivery == .pending || item.delivery == .sending else { break }
                // A forward and its comment are one message.
                if !item.leadsComment { queued += 1 }
            }
            // Before the run says it began, the first of them is what starts it.
            if activeRun?.id == nil { queued = max(0, queued - 1) }
        }
        snapshot.queued = queued
        snapshot.activity = Activity.project(
            working: snapshot.working, status: status, wait: wait, retrying: retrying, question: question,
            subagentsRunning: subagentsRunning, produced: produced, startedAt: activeRun?.startedAt
        )
        if display == .automatonReplies {
            snapshot.activity = AutomatonTranscript.activity(replyPendingSince: replyPendingSince)
            snapshot.queued = 0
        }
        continuation.yield(snapshot)
        fillReplies()
    }

    /// The turn is over: nothing of it carries into the next one.
    private func settle() {
        activeRun = nil
        callStarts = [:]
        status = "idle"
        wait = nil
        retrying = nil
    }

    private func adoptAgent(_ agent: AgentWire.Agent) {
        // A read says only working or idle; which kind of work is in the
        // events, so a read mid-turn keeps what they last said.
        if !(agent.status == "working" && status != "idle") { status = agent.status }
        wait = agent.wait
        retrying = agent.retrying
        question = agent.pendingQuestionId != nil
        if agent.id == agentId { waitsOn(agent.pendingQuestionId) }
        subagentsRunning = agent.subagents?.running ?? 0
        if agent.id == agentId {
            parentAgentId = agent.parentAgentId
            snapshot.parentAgentId = agent.parentAgentId
            snapshot.title = agent.title
            snapshot.about = agent.parentAgentId == nil ? agent.about?.document : nil
        }
    }

    /// The agent that sent `message`, when it is neither this one nor the
    /// one that manages it (desktop's `senderAgentOf`, relation "other"),
    /// and its one line on what it sent.
    static func collaborator(_ message: AgentWire.Message, agentId: String, parentAgentId: String?) -> (agentId: String, explanation: String?)? {
        guard let sender = message.metadata?.senderAgentId, sender != agentId, sender != parentAgentId else { return nil }
        let explanation = message.metadata?.senderAgentExplanation
        return (sender, explanation?.isEmpty == true ? nil : explanation)
    }

    /// What another agent said, without the line the daemon puts ahead of
    /// it for the receiving model (`inboundAgentText`): the row names the
    /// sender already.
    static func inboundText(_ text: String, agentId: String) -> String {
        let lead = "Message from agent \(agentId):"
        guard text.hasPrefix(lead) else { return text }
        return String(text.dropFirst(lead.count).drop(while: \.isWhitespace))
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ value: JSONValue) -> T? {
        guard let data = try? JSONEncoder().encode(value) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// A message's rows: a person's words, a failure, another agent's
    /// message, or the agent's words split where each tool call it made
    /// stands as its own row (desktop's `agent_text` and `tool_call`
    /// elements), in the order it made them.
    ///
    /// Made into `made`, in its run `made.turn`, from `old`, the rows last
    /// made of it: each block whose revision hasn't moved gives its part
    /// as it did, and each row whose blocks haven't is the same row, so a
    /// word arriving makes again only the row it lands in.
    private func items(_ message: AgentWire.Message, old: MadeMessage?, made: inout MadeMessage, shown: inout [String: Media]) {
        let turn = made.turn
        if let whole = wholeRows(message, turn: turn) { made.items = whole; return }
        // The agent that manages this one gives it its work: desktop reads
        // that as dialogue, in the lane the person's own words take.
        let manager = message.role == "agent" ? message.metadata?.senderAgentId.flatMap { $0 == agentId ? nil : $0 } : nil
        let role: ChatItem.Role
        switch message.role {
        case "user": role = .user
        case "agent": role = manager == nil ? .agent : .user
        default: return
        }
        let agentRole = role == .agent
        let delivery: ChatItem.Delivery = role == .user && message.status == "pending" ? .pending : .sent
        let time = role == .user ? message.createdAt : nil
        let author = message.role == "user" ? message.metadata?.userId : nil
        let streaming = made.streaming || message.status == "streaming"
        var pieces: [ChatItem.Piece] = []
        // The words before the first call keep the message's ID; each run
        // of words after a call is named by the block it starts at.
        var segment = message.id
        var segmentBlocks: [UInt64] = []
        var segmentLayout = false
        var proposed: Set<String> = []
        var proposedBefore: Set<String> = []
        func flush(next: String) {
            if !pieces.isEmpty {
                let key = SegmentKey(blocks: segmentBlocks, proposed: proposedBefore, manager: manager, streaming: streaming, role: role, delivery: delivery, time: time, author: author, turn: turn)
                let item: ChatItem
                if !segmentLayout, let kept = old?.segments[segment], kept.key == key {
                    item = kept.item
                } else {
                    let made = ChatItem(id: segment, role: role, pieces: pieces, delivery: delivery, turn: turn, time: time, author: author, madeAt: agentRole ? message.createdAt : nil)
                    item = made.stamped()
                }
                // Made from shown media, which may move: made again each time.
                if !segmentLayout { made.segments[segment] = (key, item) }
                made.items.append(item)
            }
            pieces = []
            segmentBlocks = []
            segmentLayout = false
            proposedBefore = proposed
            segment = next
        }
        /// A call's own row: as it was while its block, its run and what it
        /// showed are; else made again.
        func row(_ block: inout MadeBlock, showing: [ChatItem.Piece], make: () -> ChatItem.Role?) -> ChatItem? {
            if let kept = block.row, kept.showing == showing {
                guard kept.item.turn != turn else { return kept.item }
                var item = kept.item
                item.turn = turn
                block.row = (item.stamped(), showing)
                return block.row?.item
            }
            guard block.decided == false || block.row != nil, let role = make() else {
                block.decided = true
                block.row = nil
                return nil
            }
            block.decided = true
            var item = ChatItem(id: block.callId, role: role, pieces: showing, delivery: .sent, turn: turn, madeAt: message.createdAt)
            if case .tool = role { item.presentationMessageId = message.id }
            block.row = (item.stamped(), showing)
            return block.row?.item
        }
        // A message's pictures and videos are one gallery, its other files cards.
        func appendMedia(_ one: Media) {
            if one.item.isSticker {
                pieces.append(.sticker(one))
            } else if one.isVisual, case .gallery(let media, let columns) = pieces.last, media.allSatisfy(\.isMessageMedia) {
                pieces[pieces.count - 1] = .gallery(media + [one], columns: columns)
            } else {
                pieces.append(one.isVisual ? .gallery([one], columns: 0) : .file(one))
            }
        }
        // What a person forwarded here is a row over their own words, or the
        // message's own with none. The server's words around it, to the
        // model, are never shown.
        let forwarded = role == .user && manager == nil ? message.metadata?.forwarded : nil
        if let forwarded {
            made.items.append(forwardRow(message, forwarded, role: role, delivery: delivery, turn: turn, time: time, author: author, old: old))
        }
        let hidden = message.role == "user" ? (message.metadata?.hiddenBlocks ?? 0) : 0
        for (index, block) in message.content.enumerated() where index >= hidden {
            let revision = transcript.revision(ofBlock: index, in: message.id)
            let kept = old?.blocks[index].flatMap { $0.revision == revision && $0.context == itemContext && $0.agentRole == agentRole ? $0 : nil }
            switch block {
            case .text(let text):
                segmentBlocks.append(revision)
                guard agentRole else {
                    let trimmed = (manager.map { Self.inboundText(text, agentId: $0) } ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty else { continue }
                    pieces.append(.text(trimmed))
                    continue
                }
                // Split into pieces once per word that reaches it; a block
                // with a layout block reads shown media, which may move.
                if let kept, kept.streaming == streaming, !kept.layout {
                    made.blocks[index] = kept
                    pieces += kept.pieces
                    continue
                }
                let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                let split = trimmed.isEmpty ? (pieces: [ChatItem.Piece](), layout: false) : Self.made(trimmed, shown: shown, streaming: streaming)
                made.blocks[index] = MadeBlock(revision: revision, streaming: streaming, context: itemContext, agentRole: agentRole, pieces: split.pieces, layout: split.layout)
                if split.layout { segmentLayout = true; made.readsShown = true }
                pieces += split.pieces
            case .image(let mimeType, let data):
                segmentBlocks.append(revision)
                let key = "\(message.id):\(index)"
                if pictures[key] == nil { pictures[key] = Data(base64Encoded: data) }
                if let bytes = pictures[key] { pieces.append(.picture(id: key, mimeType: mimeType, data: bytes)) }
            case .imageBlob(let mimeType, let blob):
                segmentBlocks.append(revision)
                appendMedia(Media(messageId: message.id, index: index, mimeType: mimeType, blob: blob))
            case .file(let file):
                segmentBlocks.append(revision)
                appendMedia(Media(file: file))
            case .toolCall(let id, let name, let status, let presentation, let arguments, let output, let result, let review):
                var call = kept ?? MadeBlock(revision: revision, streaming: false, context: itemContext, agentRole: agentRole, callId: id, pieces: [])
                let summaryRevision = message.summarizedCalls?.contains(id) == true ? made.revision : nil
                if case .tool(let prior) = call.row?.item.role, prior.summaryRevision != summaryRevision {
                    call.row = nil
                    call.decided = false
                }
                if kept == nil {
                    var added: [String: Media] = [:]
                    if let shows = presentation.flatMap({ Self.shows($0, toolCallId: id, name: name, arguments: arguments, shown: &added) }) {
                        call.pieces = shows
                        call.shows = added
                    }
                }
                func tool() -> ChatItem.Tool {
                    var tool = ChatItem.Tool(name: name, status: status, presentation: presentation, callId: id, arguments: arguments, result: result, review: review, startedAt: callStarts[id] ?? message.createdAt, tookMs: callTimes[id])
                    tool.summaryRevision = summaryRevision
                    return tool
                }
                if let added = call.shows {
                    shown.merge(added) { _, new in new }
                    made.shows.merge(added) { _, new in new }
                    // One proposal card across every version: a revision redraws its rows.
                    let showing = call.pieces.filter { piece in
                        if case .sidebarProposal(let artifactId) = piece { return proposed.insert(artifactId).inserted }
                        return true
                    }
                    guard agentRole else {
                        segmentBlocks.append(revision)
                        pieces += showing
                        made.blocks[index] = call
                        continue
                    }
                    // Desktop's media and artifact rows: the call's line with
                    // what it showed under it, a row of its own, so it stays
                    // when the turn folds.
                    flush(next: "\(message.id)/\(index + 1)")
                    if let item = row(&call, showing: showing, make: { .tool(tool()) }) { made.items.append(item) }
                    made.blocks[index] = call
                    continue
                }
                guard agentRole else { continue }
                let item = row(&call, showing: []) {
                    guard name == AgentWire.Question.toolName else { return .tool(tool()) }
                    // Pending, it waits at the transcript's end; answered,
                    // it settles here, as what was asked and answered.
                    if asking?.question.id == id { return nil }
                    let question = answered[id] ?? AgentWire.Question.asked(id: id, arguments: arguments, output: output)
                    if let question, question.status == "answered" { return .question(ChatItem.Ask(question: question, phase: .answered)) }
                    return status == "running" ? nil : .tool(tool())
                }
                made.blocks[index] = call
                guard let item else { continue }
                flush(next: "\(message.id)/\(index + 1)")
                made.items.append(item)
            case .reasoning(let text):
                guard agentRole, showsThinking else { continue }
                // Its own row, between the words before it and after it.
                var thought = kept ?? MadeBlock(revision: revision, streaming: streaming, context: itemContext, agentRole: agentRole, callId: "\(message.id)/\(index):thinking",
                                                pieces: [.text(text.trimmingCharacters(in: .whitespacesAndNewlines))])
                made.blocks[index] = thought
                guard thought.pieces != [.text("")] else { continue }
                flush(next: "\(message.id)/\(index + 1)")
                if let item = row(&thought, showing: thought.pieces, make: { .thinking }) { made.items.append(item) }
                made.blocks[index] = thought
            case .compaction, .configuration, .unknown:
                continue
            }
        }
        flush(next: "")
        if role == .user, manager == nil, let reply = message.metadata?.replyTo, !made.items.isEmpty {
            var item = made.items[0]
            item.replyTo = reply.quote
            made.items[0] = old?.items.first.flatMap { $0 == item ? $0 : nil } ?? item.stamped()
        }
    }

    // The two below stand apart for their stack: a row is a large value, and
    // an unoptimized build keeps room for every one a function makes, more
    // than a background thread's half a megabyte with all of them in `items`.

    /// The rows of a message that is one thing whole; nil for one read
    /// block by block, empty for one that shows nothing.
    @inline(never)
    private func wholeRows(_ message: AgentWire.Message, turn: String?) -> [ChatItem]? {
        if let problem = message.unreadable {
            return [ChatItem(id: message.id, role: .unreadable(ChatItem.Unreadable(messageId: message.id, problem: problem)), pieces: [], delivery: .sent, turn: turn).stamped()]
        }
        if message.role == "service" {
            // A compaction is a step of its run, as desktop's projection
            // makes it a `compact` call.
            let compactions = message.content.compactMap { block -> AgentWire.Compaction? in
                guard case .compaction(let compaction) = block else { return nil }
                return compaction
            }.enumerated().map { index, compaction in
                ChatItem(id: index == 0 ? message.id : "\(message.id)/\(index)", role: .tool(Self.compactionTool(compaction, startedAt: message.createdAt)), pieces: [], delivery: .sent, turn: turn, madeAt: message.createdAt).stamped()
            }
            if !compactions.isEmpty { return compactions }
            // A configuration change is a line per setting that changed.
            let changes = message.content.flatMap { block -> [ConfigurationChange] in
                guard case .configuration(let configuration) = block else { return [] }
                return ConfigurationChange.of(configuration)
            }
            if !changes.isEmpty {
                return changes.map { ChatItem(id: $0.id(messageId: message.id), role: .configuration($0), pieces: [], delivery: .sent, turn: turn, madeAt: message.createdAt).stamped() }
            }
            // Only a failure is shown, as desktop's card; other service
            // messages are the daemon's housekeeping.
            guard let failure = Failure.of(message) else { return [] }
            return [ChatItem(id: message.id, role: .failure(failure), pieces: [.text(failure.reason)], delivery: .sent, turn: turn, madeAt: message.createdAt).stamped()]
        }
        if message.role == "user", message.metadata?.senderAgentId == agentId {
            // Stamped with this agent as its sender: never the person's words.
            let text = message.content.compactMap { block -> String? in if case .text(let text) = block { text } else { nil } }.joined(separator: "\n")
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            let explanation = message.metadata?.senderAgentExplanation.flatMap { $0.isEmpty ? nil : $0 }
            return [ChatItem(id: message.id, role: .own(explanation: explanation, pipelineRun: message.metadata?.pipelineRun),
                                   pieces: trimmed.isEmpty ? [] : [.text(trimmed)], delivery: .sent, turn: turn, madeAt: message.createdAt).stamped()]
        }
        if message.role == "user", message.metadata?.senderAgentId == nil, let answer = message.metadata?.genUiForm {
            // The answer the server wrote for the person: the card above shows the values.
            let text = message.content.compactMap { block -> String? in if case .text(let text) = block { text } else { nil } }.joined(separator: "\n")
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return [ChatItem(id: message.id, role: .formAnswer(answer), pieces: trimmed.isEmpty ? [] : [.text(trimmed)],
                                   delivery: message.status == "pending" ? .pending : .sent, turn: turn, time: message.createdAt,
                                   author: message.metadata?.userId ?? answer.submittedBy, madeAt: message.createdAt).stamped()]
        }
        if message.role == "user", message.metadata?.senderAgentId == nil, let action = message.metadata?.genUiAction, action.isKnown {
            // The person's own words to the agent, drawn as what they tell of.
            let text = message.content.compactMap { block -> String? in if case .text(let text) = block { text } else { nil } }.joined(separator: "\n")
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return [ChatItem(id: message.id, role: .actionResult(action), pieces: trimmed.isEmpty ? [] : [.text(trimmed)],
                                   delivery: message.status == "pending" ? .pending : .sent, turn: turn, time: message.createdAt,
                                   author: message.metadata?.userId, madeAt: message.createdAt).stamped()]
        }
        if message.role == "user" || message.role == "agent", let sender = Self.collaborator(message, agentId: agentId, parentAgentId: parentAgentId) {
            // Its words as they came, read only when opened; desktop trims the
            // daemon's addressing line from an agent-role message alone.
            let text = message.content.compactMap { block -> String? in if case .text(let text) = block { text } else { nil } }.joined(separator: "\n")
            let body = message.role == "agent" ? Self.inboundText(text, agentId: sender.agentId) : text
            let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
            return [ChatItem(id: message.id, role: .collaborator(agentId: sender.agentId, explanation: sender.explanation), pieces: trimmed.isEmpty ? [] : [.text(trimmed)], delivery: .sent, turn: turn, madeAt: message.createdAt).stamped()]
        }
        return nil
    }

    /// What a person forwarded here, over their own words or alone.
    @inline(never)
    private func forwardRow(_ message: AgentWire.Message, _ forwarded: AgentWire.ForwardedMessage, role: ChatItem.Role, delivery: ChatItem.Delivery, turn: String?,
                            time: Double?, author: String?, old: MadeMessage?) -> ChatItem {
        let quoted = message.content.prefix(max(0, forwarded.blocks))
        var files: [Media] = []
        var pictures: [ChatItem.Piece] = []
        for (index, block) in quoted.enumerated() {
            switch block {
            case .file(let file): files.append(Media(file: file))
            case .imageBlob(let mime, let blob): files.append(Media(messageId: message.id, index: index, mimeType: mime, blob: blob))
            case .image(let mime, let data):
                if let bytes = Data(base64Encoded: data) { pictures.append(.picture(id: "\(message.id):\(index)", mimeType: mime, data: bytes)) }
            default: break
            }
        }
        pictures += MessageForward.embeds(forwarded.embeds, messageId: message.id, inAgent: true)
        let commented = message.content.dropFirst(quoted.count).contains { block in
            if case .text(let text) = block { return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            return true
        }
        var item = ChatItem(id: commented ? ChatItem.forwardId(message.id) : message.id, role: role, pieces: MessageForward.pieces(text: forwarded.text, files: files, cards: pictures), delivery: delivery,
                            turn: turn, time: time, author: author)
        item.forwarded = .init(forwarded.from)
        // As it was made last: the row is planned again only when it changed.
        return old?.items.first.flatMap { $0 == item ? $0 : nil } ?? item.stamped()
    }

    static func compactionTool(_ compaction: AgentWire.Compaction, startedAt: Double? = nil) -> ChatItem.Tool {
        let status = ["running", "completed", "failed"].contains(compaction.status) ? compaction.status : "completed"
        return ChatItem.Tool(name: "compact", status: status, presentation: AgentWire.Presentation(
            type: "compaction", tokensBefore: compaction.tokensBefore, tokensAfter: compaction.tokensAfter
        ), startedAt: startedAt)
    }

    /// What a call showed the person, as pieces of the message: pictures
    /// and files, an artifact's card, a sidebar proposal. Nil for
    /// a call that showed nothing, which is a tool row.
    private static func shows(_ presentation: AgentWire.Presentation, toolCallId id: String, name: String, arguments: JSONValue?,
                              shown: inout [String: Media]) -> [ChatItem.Piece]? {
        if presentation.type == "gen_ui" {
            let pictures = GenUIPicture.list(presentation.images)
            let recorded = name == GenUIMessage.requestSecret ? GenUIRecordedCard(ownerOnly: arguments?["changeOwner"]?.boolValue == true) : nil
            let card = ChatItem.Piece.genUI(toolCallId: id, document: GenUIMessage.document(presentation.document, pictures: Set(pictures.keys)), pictures: pictures,
                                            recorded: recorded, form: presentation.form)
            if let widget = presentation.widget, !widget.id.isEmpty { return [.widget(widgetId: widget.id, name: widget.name, snapshot: card)] }
            return [card]
        }
        if presentation.type == "artifact", let artifactId = presentation.artifactId, presentation.artifactType == "sidebar_proposal" {
            return [.sidebarProposal(artifactId: artifactId)]
        }
        if presentation.type == "artifact", let artifactId = presentation.artifactId {
            // A `story` artifact is Stories', which this app doesn't have:
            // its call is a tool row like any other.
            if presentation.artifactType == "story" { return nil }
            return [.artifact(Artifact(
                id: artifactId, version: presentation.version ?? 1, type: presentation.artifactType ?? "unknown",
                title: presentation.title ?? "", followsLatest: presentation.shows == "latest"
            ))]
        }
        guard presentation.type == "media" else { return nil }
        let media = (presentation.items ?? []).enumerated().map { Media(toolCallId: id, index: $0.offset, item: $0.element) }
        for one in media {
            // Named by a later layout block, by either path; the latest wins.
            if let source = one.item.source {
                shown[source.path] = one
                shown[source.absolutePath] = one
            }
        }
        if let tree = MediaTree.decode(presentation.layout, itemCount: media.count) { return [.tree(media, tree)] }
        var pieces: [ChatItem.Piece] = []
        let visual = media.filter { $0.isVisual && !$0.item.isSticker }
        if !visual.isEmpty { pieces.append(.gallery(visual, columns: columns(presentation.layout, count: visual.count))) }
        for one in media where one.item.isSticker { pieces.append(.sticker(one)) }
        for one in media where !one.isVisual { pieces.append(.file(one)) }
        return pieces
    }
}
