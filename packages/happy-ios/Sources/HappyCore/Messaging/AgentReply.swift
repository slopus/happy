import Foundation
import HappyWire

/// A one-level quote. The server's snapshot, or what this phone can already
/// show before delivery. Only `messageId` travels with the outgoing message.
public struct AgentReply: Codable, Equatable, Sendable {
    private struct Snapshot: Codable, Equatable, Sendable {
        var messageId: String
        var from: MessagingWire.Message.ForwardedFrom
        var text: String
        var truncated: Bool?
        var blocks: Int
        var attachments: [AgentWire.FileBlock]?
        var embeds: [Card]?
        /// Only on local drafts, to prevent attaching them to another chat.
        var conversation: String?
    }

    /// Gen UI is a short description here, never an interactive document.
    private struct Card: Codable, Equatable, Sendable {
        var type: String
        var text: String?
        var title: String?
        var artifactId: String?
        var artifactKind: String?
        var version: Int?
        var spaceId: String?
    }

    private var boxed: Boxed<Snapshot>
    public var messageId: String { boxed.value.messageId }
    public var text: String { boxed.value.text }
    public var truncated: Bool { boxed.value.truncated == true }
    var blocks: Int { max(0, boxed.value.blocks) }
    var conversation: String? { boxed.value.conversation }

    public init(from decoder: Decoder) throws { boxed = .value(try Snapshot(from: decoder)) }
    public func encode(to encoder: Encoder) throws { try boxed.encode(to: encoder) }

    public init?(_ item: ChatItem, in items: [ChatItem], agentId: String, ownerUserId: String? = nil, agentName: String? = nil) {
        guard !agentId.isEmpty, let id = item.replyMessageId else { return nil }
        let rows = items.filter { $0.replyMessageId == id }
        // A comment answers for itself. Without a comment the original
        // message's visible content is all that remains.
        let own = rows.filter { $0.forwarded == nil }
        let visible = own.isEmpty ? rows : own
        guard let first = visible.first else { return nil }
        let author = first.author ?? ownerUserId ?? ""
        let byAgent = first.role != .user || first.fromManager
        let agent = byAgent ? MessagingWire.Message.Agent(agentId: agentId, ownerUserId: author, name: agentName) : nil
        let source = MessagingWire.Message.ForwardedFrom(authorUserId: author, agent: agent, createdAt: first.time ?? first.madeAt ?? 0)
        var contents = ForwardPreview()
        for row in visible { contents.append(row) }
        let words = contents.words.joined(separator: "\n\n")
        guard !words.isEmpty || !contents.files.isEmpty || !contents.embeds.isEmpty else { return nil }
        let files = contents.files.enumerated().map { index, file -> AgentWire.FileBlock in
            let item = Media(channelFile: file).item
            return .init(attachment: contents.attachments[index] ?? file.digest, name: item.name, mimeType: item.mimeType, size: item.size, kind: item.kind,
                         width: item.width, height: item.height, thumbhash: item.thumbhash, animated: item.animated, sticker: item.sticker)
        }
        let cards = contents.embeds.map { embed -> Card in
            switch embed {
            case .genui(let document, _): Card(type: "genui", text: document["fallback"]?.stringValue.map { String($0.prefix(200)) })
            case .artifact(let id, let version, let title, let kind): Card(type: "artifact", title: title, artifactId: id, artifactKind: kind, version: version)
            case .space(let id, let title): Card(type: "space", title: title, spaceId: id)
            }
        }
        let truncated = words.utf16.count > 20_000
        let text = truncated ? String(decoding: words.utf16.prefix(20_000), as: UTF16.self) : words
        boxed = .value(.init(messageId: id, from: source, text: text, truncated: truncated ? true : nil, blocks: 0,
                             attachments: files.isEmpty ? nil : files, embeds: cards.isEmpty ? nil : cards, conversation: agentId))
    }

    public var quote: ChatItem.ReplyQuote {
        let snapshot = boxed.value
        let from = snapshot.from
        let files = (snapshot.attachments ?? []).map(Media.init(file:))
        let raw = from.agent == nil ? text : MessageExcerpt.unmarked(text)
        let line = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let words: String
        if !line.isEmpty { words = String(line.prefix(MessageExcerpt.limit)) }
        else if let file = files.first {
            if let sticker = file.item.sticker { words = MessageExcerpt.sticker(sticker).words }
            else if file.isVisual { words = file.isVideo ? MessageExcerpt.video.words : MessageExcerpt.photo.words }
            else { words = file.item.name }
        } else {
            words = snapshot.embeds?.first?.text.flatMap { $0.isEmpty ? nil : String($0.prefix(MessageExcerpt.limit)) } ?? MessageExcerpt.card.words
        }
        return .init(messageId: messageId, author: from.authorUserId, byAgent: from.agent != nil, agentName: from.agent?.name,
                     text: words, media: files.first(where: \.isVisual))
    }

    static func permanentlyRefused(_ error: AgentClientError) -> Bool {
        guard case .status(409, let code?, _) = error else { return false }
        return code == "reply_deleted" || code == "empty" || code == "service_message"
    }

    static func refusal(_ error: AgentClientError) -> String? {
        switch error {
        case .status(409, "reply_deleted"?, _): L.native_messaging_replyDeleted
        case .status(409, "service_message"?, _), .status(409, "unfinished"?, _), .status(409, "empty"?, _): Store.describe(error)
        default: nil
        }
    }
}
