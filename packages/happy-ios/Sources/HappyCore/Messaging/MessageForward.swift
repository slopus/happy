import Foundation
import HappyWire

/// A message waiting over a chat's composer, or on its way there, to be
/// forwarded: whole, so its bar reads at once and the chat shows it where
/// it will land before the server has it.
public struct MessageForward: Codable, Equatable, Sendable {
    public var message: MessagingWire.Message {
        get { boxed.value }
        set { boxed.value = newValue }
    }
    private var boxed: Boxed<MessagingWire.Message>
    /// It stands in a public channel, which the forwarded message names.
    public var isPublic: Bool

    public init(_ message: MessagingWire.Message, isPublic: Bool) {
        boxed = .value(message)
        self.isPublic = isPublic
    }

    private enum CodingKeys: String, CodingKey {
        case boxed = "message", isPublic
    }

    /// Who wrote it first, by user ID, though someone else passed it on;
    /// `byAgent`: their @happy agent did.
    public var author: (userId: String, byAgent: Bool) {
        message.forwardedFrom.map { ($0.authorUserId, $0.agent != nil) } ?? (message.authorUserId, message.isAgent)
    }

    public var source: MessagingWire.ForwardSource { .init(channelId: message.channelId, messageId: message.id) }

    /// Whether `error` says the original can't be forwarded any more: it was
    /// deleted, or is no longer the person's to read.
    static func isRefused(_ error: AgentClientError) -> Bool {
        switch error {
        case .status(404, _, _), .status(409, "deleted"?, _), .status(409, "service_message"?, _): true
        default: false
        }
    }

    /// `isRefused` in words.
    static func refusal(_ error: AgentClientError) -> String {
        if case .status(409, "deleted"?, _) = error { return L.native_messaging_messageDeleted }
        return Store.describe(error)
    }

    /// What an agent's conversation shows of it: its words and files, as
    /// its server's copy has them (`AgentWire.ForwardedMessage`).
    var pieces: [ChatItem.Piece] {
        let files = message.attachments.map { file in
            var media = Media(channelFile: file)
            media.origin = .init(channelId: message.channelId, file: file)
            return media
        }
        return Self.pieces(text: message.text, files: files)
    }

    /// The original's words, then its stickers, its pictures as one gallery, then its
    /// other files; one that was only a card says so, as a quote of it does.
    static func pieces(text: String, files: [Media]) -> [ChatItem.Piece] {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let visual = files.filter { $0.isVisual && !$0.item.isSticker }
        var pieces: [ChatItem.Piece] = words.isEmpty ? [] : [.text(words)]
        pieces += files.filter(\.item.isSticker).map { .sticker($0) }
        if !visual.isEmpty { pieces.append(.gallery(visual, columns: 0)) }
        pieces += files.filter { !$0.isVisual }.map { .file($0) }
        return pieces.isEmpty ? [.text(MessageExcerpt.card.words)] : pieces
    }

    /// The message as the server will make it in `channelId`: the
    /// forwarder's, with the original's words, files and cards, naming who
    /// wrote it first.
    public func landed(id: String, in channelId: String, by userId: String, at time: Double) -> MessagingWire.Message {
        MessagingWire.Message(
            id: id, channelId: channelId, seq: 0, authorUserId: userId, text: message.text, attachments: message.attachments, createdAt: time, version: "", embeds: message.embeds,
            forwardedFrom: message.forwardedFrom ?? .init(authorUserId: message.authorUserId, agent: message.agent, createdAt: message.createdAt,
                                                          channelId: isPublic ? message.channelId : nil, messageId: isPublic ? message.id : nil)
        )
    }
}
