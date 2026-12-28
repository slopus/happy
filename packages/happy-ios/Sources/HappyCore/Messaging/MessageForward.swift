import Foundation
import HappyWire

/// A message waiting over a chat's composer, or on its way there, to be
/// forwarded: whole, so its bar reads at once and the chat shows it where
/// it will land before the server has it.
public struct MessageForward: Codable, Equatable, Sendable {
    /// Keep the draft and its optional source behind one reference. Older
    /// drafts store only `message` and `isPublic`, always for a channel.
    private struct Snapshot: Codable, Equatable, Sendable {
        var message: MessagingWire.Message
        var isPublic: Bool
        var source: MessagingWire.ForwardSource?
    }
    private var boxed: Boxed<Snapshot>
    public var message: MessagingWire.Message {
        get { boxed.value.message }
        set { boxed.value.message = newValue }
    }
    public var isPublic: Bool { boxed.value.isPublic }
    public var source: MessagingWire.ForwardSource {
        boxed.value.source ?? .channel(channelId: message.channelId, messageId: message.id)
    }

    public init(_ message: MessagingWire.Message, isPublic: Bool) {
        boxed = .value(Snapshot(message: message, isPublic: isPublic))
    }

    init(_ message: MessagingWire.Message, agentId: String) {
        boxed = .value(Snapshot(message: message, isPublic: false, source: .agent(agentId: agentId, messageId: message.id)))
    }

    public init(from decoder: Decoder) throws { boxed = .value(try Snapshot(from: decoder)) }
    public func encode(to encoder: Encoder) throws { try boxed.encode(to: encoder) }

    public var author: (userId: String, byAgent: Bool, agentName: String?) {
        if let from = message.forwardedFrom { return (from.authorUserId, from.agent != nil, from.agent?.name) }
        return (message.authorUserId, message.isAgent, message.agent?.name)
    }

    /// Whether whoever wrote it first had their agent write it, as them.
    public var withAI: Bool { (message.forwardedFrom.map(\.viaAgent) ?? message.viaAgent) != nil }

    /// Whether `error` says the original can't be forwarded any more: it was
    /// deleted, or is no longer the person's to read.
    static func isRefused(_ error: AgentClientError) -> Bool {
        switch error {
        case .status(404, _, _), .status(409, "deleted"?, _), .status(409, "service_message"?, _),
             .status(409, "unfinished"?, _), .status(409, "empty"?, _): true
        default: false
        }
    }

    /// `isRefused` in words.
    static func refusal(_ error: AgentClientError) -> String {
        switch error {
        case .status(404, _, _): L.native_messaging_forwardUnavailable
        case .status(409, "deleted"?, _): L.native_messaging_messageDeleted
        case .status(409, "empty"?, _): L.native_messaging_forwardEmpty
        case .status(409, "service_message"?, _): L.native_messaging_forwardService
        case .status(409, "unfinished"?, _): L.native_messaging_forwardUnfinished
        default: Store.describe(error)
        }
    }

    /// What an agent's conversation shows of it: its words and files, as
    /// its server's copy has them (`AgentWire.ForwardedMessage`).
    var pieces: [ChatItem.Piece] {
        let files = message.attachments.map { file in
            var media = Media(channelFile: file)
            if case .channel(let channel, _) = source { media.origin = .init(channelId: channel, file: file) }
            return media
        }
        return Self.pieces(text: message.text, files: files, cards: Self.embeds(message.embeds, messageId: message.id))
    }

    /// The original's words, then its stickers, its pictures as one gallery, then its
    /// other files; one that was only a card says so, as a quote of it does.
    static func pieces(text: String, files: [Media], cards: [ChatItem.Piece] = []) -> [ChatItem.Piece] {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let visual = files.filter { $0.isVisual && !$0.item.isSticker }
        var pieces: [ChatItem.Piece] = words.isEmpty ? [] : [.text(words)]
        pieces += files.filter(\.item.isSticker).map { .sticker($0) }
        if !visual.isEmpty { pieces.append(.gallery(visual, columns: 0)) }
        pieces += files.filter { !$0.isVisual }.map { .file($0) }
        pieces += cards
        return pieces.isEmpty ? [.text(MessageExcerpt.card.words)] : pieces
    }

    /// What an agent's message carries besides its words and files, as the
    /// chat's pieces: an artifact's or Space's card, and a Gen UI card
    /// whose pictures are the channel's files by digest.
    public static func embeds(_ embeds: [MessagingWire.Message.Embed], messageId: String, inAgent: Bool = false) -> [ChatItem.Piece] {
        embeds.enumerated().map { index, embed -> ChatItem.Piece in
            switch embed {
            case .artifact(let id, let version, let title, let kind):
                var artifact = Artifact(id: id, version: version ?? 1, type: kind, title: title, followsLatest: version == nil)
                artifact.pinned = version != nil
                return .artifact(artifact)
            case .space(let id, let title):
                return .space(id: id, title: title)
            case .genui(let json, let media):
                var pictures: [String: GenUIPicture] = [:]
                for one in media {
                    var picture = GenUIPicture(file: "media/\(one.index)", index: one.index, mimeType: "image/*", width: one.width.map(Double.init), height: one.height.map(Double.init))
                    picture.digest = inAgent && one.digest.hasPrefix("sha256:") ? String(one.digest.dropFirst(7)) : one.digest
                    pictures[picture.file] = picture
                }
                return .genUI(toolCallId: "\(messageId)#\(index)", document: GenUIMessage.document(json, pictures: Set(pictures.keys)), pictures: pictures)
            }
        }
    }

    /// The message as the server will make it in `channelId`: the
    /// forwarder's, with the original's words, files and cards, naming who
    /// wrote it first.
    public func landed(id: String, in channelId: String, by userId: String, at time: Double) -> MessagingWire.Message {
        MessagingWire.Message(
            id: id, channelId: channelId, seq: 0, authorUserId: userId, text: message.text, attachments: message.attachments, createdAt: time, version: "", embeds: message.embeds,
            forwardedFrom: message.forwardedFrom ?? .init(authorUserId: message.authorUserId, agent: message.agent, createdAt: message.createdAt,
                                                          channelId: isPublic ? message.channelId : nil, messageId: isPublic ? message.id : nil, viaAgent: message.viaAgent, origin: origin)
        )
    }

    /// Whether an agent's is a task's is the server's to say; either opens alike.
    private var origin: MessagingWire.Message.ForwardedOrigin {
        switch source {
        case .channel(let channelId, let messageId): .channel(channelId: channelId, messageId: messageId)
        case .agent(let agentId, let messageId): .agent(agentId: agentId, messageId: messageId)
        }
    }
}
