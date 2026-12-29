#if canImport(UIKit)
import Foundation
import HappyCore
import HappyWire
import ImageIO

/// A channel's transcript in the chat's own model (`ChatItem`), planned and
/// drawn as an agent's conversation is (`ChatPlanner`, `AgentChatUltraList`):
/// every message a person's, the reader's own bubbles at the right and
/// everyone else's at the left as Telegram draws a group's (their name in
/// the first bubble of a run, their face beside the last, the run's
/// bubbles close together), a pill over each day's first message and
/// "Unread messages" over the first the reader hadn't read, and what is on
/// its way after the rest. Made off the main thread.
enum ChannelChat {
    static let dividerId = "divider"
    /// A day's pill's item ID: this, then the day's first message's.
    static let dayPrefix = "day:"

    /// The calls the channel's call messages refer to, as the calls store
    /// holds them: each read one's card, by call ID, and those gone.
    struct Calls: Equatable, Sendable {
        var held: [String: HappyCallEntry] = [:]
        var gone: Set<String> = []
    }

    /// The feed's messages and sends as the chat's items, a day's pill over
    /// each day's first. A send keeps its ID once posted, so its row stays
    /// the same row.
    /// `calls`: the calls its call messages refer to. A call's card stands
    /// where its message is, keyed by the message; one not read yet shows
    /// what the message says, one gone a line saying so, and one deleted
    /// nothing.
    /// `receipts`: how far each of the reader's own messages has been read,
    /// where the server keeps read receipts; nil where it doesn't.
    /// `channels`: the channels the reader's phone knows, by ID, with
    /// their names, which a forwarded message's line says; `references`:
    /// what the references quoted words make read as.
    nonisolated static func items(_ feed: ChannelFeed.State, me: String?, firstUnread: String?, calls: Calls = Calls(), receipts: [String: ReadReceipt]? = nil,
                                  channels: [String: String] = [:], references: References = References(), now: Date = Date(),
                                  calendar: Calendar = .current) -> [ChatItem] {
        var items: [ChatItem] = []
        var previous: MessagingWire.Message?
        var lastTime: Double?
        func dayPill(_ time: Double, before id: String) {
            if let lastTime, MessagingRules.sameDay(lastTime, time, calendar: calendar) { return }
            let label = Strings.Messaging.day(MessagingRules.day(time, now: now, calendar: calendar), calendar: calendar)
            items.append(ChatItem(id: dayPrefix + id, role: .divider(label), pieces: [], delivery: .sent))
        }
        // What replies answer: as the history holds it, else as it came beside them.
        let held = feed.referenced.merging(feed.messages.lazy.map { ($0.id, $0) }) { _, last in last }
        for message in feed.messages {
            // A call deleted went with its message: nothing of it stays.
            if message.isCall, message.status != .active { continue }
            dayPill(message.createdAt, before: message.id)
            if let lastTime, !MessagingRules.sameDay(lastTime, message.createdAt, calendar: calendar) { previous = nil }
            lastTime = message.createdAt
            if message.id == firstUnread {
                items.append(ChatItem(id: dividerId, role: .divider(Strings.Messaging.unreadMessages), pieces: [], delivery: .sent))
                previous = nil
            }
            // A call is its card, in no run.
            if message.isCall {
                let role: ChatItem.Role
                if let callId = message.call?.callId, !calls.gone.contains(callId) {
                    role = .call(calls.held[callId] ?? .unread(callId: callId, startedBy: message.authorUserId, startedAt: message.createdAt))
                } else {
                    role = .callUnavailable
                }
                items.append(ChatItem(id: message.id, role: role, pieces: [], delivery: .sent, time: message.createdAt, author: message.authorUserId))
                previous = nil
                continue
            }
            // A service message is its own line, in no run.
            if message.isService {
                items.append(ChatItem(id: message.id, role: .service(message), pieces: [], delivery: .sent, time: message.createdAt))
                previous = message
                continue
            }
            let deleted = message.status == .deleted
            let pieces = deleted ? [.text(Strings.Messaging.deleted)] : pieces(message)
            // A member's agent's message is Happy's, in the agent's own words (Markdown).
            var item = ChatItem(id: message.id, role: message.isAgent ? .agent : .user, pieces: pieces, delivery: .sent, time: message.createdAt, author: message.authorUserId)
            item.agentOwner = message.agent?.ownerUserId
            item.withAI = message.viaAgent != nil
            if !deleted {
                item.replyTo = message.replyToId.map { quote($0, held[$0], references: references) }
                item.forwarded = message.forwardedFrom.map { ChatItem.Forwarded($0, channels: channels) }
            }
            // The server holds it: one check, two once read where receipts say so.
            if message.isOwn(me) { item.receipt = deleted ? .sent : receipts?[message.id] ?? .sent }
            item.mentions = deleted ? [] : message.mentions
            item.mentionsChannel = !deleted && message.mentionsChannel
            item.edited = message.editedAt != nil && !deleted
            item.deleted = deleted
            item.continues = !MessagingRules.startsGroup(message, after: previous)
            if !deleted, let held = message.heldReactions {
                item.reactions = ChatItem.Reaction.chips(held)
                item.reactionsOn = message.id
            }
            items.append(item)
            previous = message
        }
        // A window short of the newest: the newer messages come under this.
        if feed.hasNewer {
            items.append(ChatItem(id: ChatItem.newerDividerId, role: .divider(ChatItem.newerMessages), pieces: [], delivery: .sent))
            previous = nil
        }
        var lastAuthor = previous?.isService == true || previous?.isAgent == true ? nil : previous?.authorUserId
        for pending in feed.pending {
            dayPill(pending.createdAt, before: pending.id)
            if let lastTime, !MessagingRules.sameDay(lastTime, pending.createdAt, calendar: calendar) { lastAuthor = nil }
            // A forward shows as it will land, before the server has it.
            let landed = pending.forward?.landed(id: pending.id, in: "", by: me ?? "", at: pending.createdAt)
            var pieces: [ChatItem.Piece] = landed.map { Self.pieces($0) } ?? (pending.text.isEmpty ? [] : [.text(pending.text)])
            if let sticker = pending.sticker { pieces.append(.sticker(sticker.media)) }
            pieces += (pending.files ?? []).map { file in
                // Its size and blur as measured when it was prepared; a
                // draft from an older build reads its header (a recording's
                // poster's, which is upright).
                let picture = file.poster ?? file.url
                let read = file.width == nil && (file.mime.hasPrefix("image/") || file.poster != nil) ? MessagingDraftMedia.pixels(picture) : nil
                return .sentFile(ChatItem.SentFile(id: file.id, name: file.name, mimeType: file.mime, file: picture,
                                                   width: file.width ?? read?.width, height: file.height ?? read?.height, thumbhash: file.thumbhash))
            }
            var item = ChatItem(id: pending.id, role: .user, pieces: pieces, delivery: pending.failed ? .failed(Strings.Messaging.notSent) : .sending,
                                time: pending.createdAt, author: me)
            item.replyTo = pending.replyToId.map { quote($0, held[$0], references: references) }
            item.forwarded = landed?.forwardedFrom.map { ChatItem.Forwarded($0, channels: channels) }
            item.mentions = pending.mentions
            item.mentionsChannel = pending.mentionsChannel == true
            item.continues = lastAuthor != nil && lastAuthor == me && pending.createdAt - (lastTime ?? 0) <= MessagingRules.groupWindow
            items.append(item)
            lastAuthor = me
            lastTime = pending.createdAt
        }
        // A run ends where the next message doesn't go on from it: at
        // another author's, a pause, a pill, or the transcript's end.
        for index in items.indices {
            items[index].endsRun = index + 1 == items.count || !items[index + 1].continues
        }
        return items
    }

    /// What a message says: its words, stickers, pictures, files and cards.
    nonisolated static func pieces(_ message: MessagingWire.Message) -> [ChatItem.Piece] {
        var pieces: [ChatItem.Piece] = message.text.isEmpty ? [] : [.text(message.text)]
        let files = message.attachments.map(media)
        pieces += files.filter(\.item.isSticker).map { .sticker($0) }
        let visual = files.filter { $0.isVisual && !$0.item.isSticker }
        if !visual.isEmpty { pieces.append(.gallery(visual, columns: 0)) }
        pieces += files.filter { !$0.isVisual }.map { .file($0) }
        // An agent's, and a person's forward of one.
        return pieces + embeds(message)
    }

    nonisolated static func embeds(_ message: MessagingWire.Message) -> [ChatItem.Piece] {
        MessageForward.embeds(message.embeds, messageId: message.id)
    }

    /// The quote over a reply: who wrote what it answers, its words on one
    /// line and its first picture; when it was deleted, only that; and
    /// when it isn't held, only where it is.
    nonisolated static func quote(_ id: String, _ original: MessagingWire.Message?, references: References = References()) -> ChatItem.ReplyQuote {
        guard let original else { return ChatItem.ReplyQuote(messageId: id, author: nil, text: "") }
        guard original.status == .active else { return ChatItem.ReplyQuote(messageId: id, author: nil, text: Strings.Messaging.deletedMessage, deleted: true) }
        return ChatItem.ReplyQuote(messageId: id, author: original.authorUserId, byAgent: original.isAgent, withAI: original.viaAgent != nil, text: excerpt(original, references: references),
                                   media: MessageExcerpt.thumbnail(original).map(media))
    }

    /// What `message` is called on one line: its words, or what it is.
    nonisolated static func excerpt(_ message: MessagingWire.Message, references: References) -> String {
        Strings.Messaging.excerpt(MessageExcerpt(message) { HappyReferences.plain($0, instanceId: references.instanceId, server: references.server, view: references.view) })
    }

    /// The day each item falls on, by ID, as its day's pill names it:
    /// a pill's own, and every item after it until the next.
    nonisolated static func days(_ items: [ChatItem]) -> [String: String] {
        var days: [String: String] = [:]
        var current: String?
        for item in items {
            if item.id.hasPrefix(dayPrefix), case .divider(let label) = item.role { current = label }
            if let current { days[item.id] = current }
        }
        return days
    }

    /// The reader, and each person's name and face; `showsAuthors` is
    /// whether the transcript names and shows them (`MessagingRules.showsAuthors`).
    nonisolated static func people(_ people: [String: TeamUser], me: String?, showsAuthors: Bool = true, agent: ChannelAgent = ChannelAgent()) -> ChatPeople {
        ChatPeople(me: me, names: people.mapValues(\.name), marks: people.mapValues { mark($0.id, photo: $0.photo?.thumbhash, has: $0.photo != nil) }, showsAuthors: showsAuthors, messaging: true, agent: agent)
    }

    /// A person's face: their picture over its ThumbHash, else their placeholder.
    nonisolated static func mark(_ userId: String, photo thumbhash: String?, has photo: Bool) -> Row.Mark {
        photo ? .image(path: TeamUser.photoPath(userId), thumbhash: thumbhash) : .placeholder(seed: PersonSeed.seed(userId: userId, otherwise: userId))
    }

    /// A file of a message as the chat's media: a picture or recording in
    /// the gallery, anything else a card, known by its digest.
    nonisolated static func media(_ file: MessagingWire.File) -> Media { Media(channelFile: file) }
}
#endif
