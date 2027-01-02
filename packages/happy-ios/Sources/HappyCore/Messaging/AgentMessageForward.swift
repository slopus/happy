import Foundation
import HappyWire

extension ChatItem {
    /// Text after a tool, the presentation itself, and a quoted row all
    /// address the enclosing server message. A trace has no such action.
    public var forwardMessageId: String? { unfinished ? nil : visibleMessageId }

    /// Once the agent has called a tool after writing, its words can be
    /// answered while that call (including an open form) waits.
    public var replyMessageId: String? { unfinished && !canAnswerWhileWorking ? nil : visibleMessageId }

    private var visibleMessageId: String? {
        guard delivery == .sent, !deleted else { return nil }
        let source: String
        switch role {
        case .user, .agent, .collaborator, .own:
            guard !pieces.isEmpty else { return nil }
            source = enclosingMessageId
        case .tool(let tool):
            guard tool.status == "completed", tool.presentation?.read != true, !pieces.isEmpty || tool.forwardSpace != nil,
                  let presentationMessageId else { return nil }
            source = presentationMessageId
        default: return nil
        }
        return source.isEmpty || AgentWire.Message.isLocal(source) ? nil : source
    }
}

extension MessageForward {
    /// Only the reference is sent. Build the local copy from the same
    /// visible pieces as the transcript, never a tool's input or response.
    public init?(_ item: ChatItem, in items: [ChatItem], agentId: String, ownerUserId: String? = nil, agentName: String? = nil,
                 channelAgent: String = ChannelAgent.unnamed, name: (String) -> String? = { _ in nil }) {
        guard !agentId.isEmpty, let id = item.forwardMessageId else { return nil }
        let rows = items.filter { $0.forwardMessageId == id }
        let ordinary = rows.filter { $0.forwarded == nil }
        let quoted = rows.first { $0.forwarded != nil }
        guard let writer = ordinary.first ?? quoted else { return nil }
        let author = writer.author ?? ownerUserId ?? ""
        let agent: MessagingWire.Message.Agent?
        switch writer.role {
        case .user where !writer.fromManager: agent = nil
        case .collaborator, .user: agent = .init(ownerUserId: author)
        default: agent = .init(ownerUserId: author, name: agentName)
        }

        var preview = ForwardPreview()
        for row in ordinary { preview.append(row) }
        var original: MessagingWire.Message.ForwardedFrom?
        if let quoted, let from = quoted.forwarded {
            if ordinary.isEmpty {
                original = .init(authorUserId: from.author, agent: from.byAgent ? .init(ownerUserId: from.author, name: from.agentName) : nil,
                                 channelId: from.channelId, messageId: from.messageId, viaAgent: from.withAI ? .init() : nil, origin: from.origin)
                preview.append(quoted)
            } else {
                let person = name(from.author) ?? L.native_messagingRules_someone
                let label = from.agentName ?? (from.byAgent ? "\(channelAgent) (for \(person))" : person)
                preview.quote(quoted, label: label)
            }
        }
        guard !preview.words.isEmpty || !preview.files.isEmpty || !preview.embeds.isEmpty else { return nil }
        self.init(.init(id: id, channelId: "", seq: 0, authorUserId: author, kind: agent == nil ? .user : .agent,
                        text: preview.words.joined(separator: "\n\n"), attachments: preview.files, createdAt: writer.time ?? writer.madeAt ?? 0,
                        agent: agent, embeds: preview.embeds, forwardedFrom: original), agentId: agentId)
    }
}

private extension ChatItem.Tool {
    var forwardSpace: ChatItem.Piece? {
        switch name {
        case "create_space", "save_space_draft", "publish_space", "share_space", "fork_space":
            guard let space = result?["space"], let id = space["id"]?.stringValue, !id.isEmpty else { return nil }
            return .space(id: id, title: space["title"]?.stringValue ?? "")
        default: return nil
        }
    }
}

extension MessageForward {
    /// These keys identify local tiles only. Old drafts may still hold the
    /// original numbered placeholders, so recognize the whole prefix.
    public static func isPreviewDigest(_ digest: String) -> Bool { digest.hasPrefix("preview-") }
}

struct ForwardPreview {
    var attachments: [String?] = []
    var words: [String] = []
    var files: [MessagingWire.File] = []
    var embeds: [MessagingWire.Message.Embed] = []
    private var seen = Set<String>()

    /// Mirrors the server's English quote, including empty lines and the
    /// number of files belonging to the original, which come last.
    mutating func quote(_ row: ChatItem, label: String) {
        let count = files.count
        let start = words.count
        append(row)
        let quoted = words[start...].joined(separator: "\n\n")
        words.removeSubrange(start...)
        var heading = "Forwarded from \(label)"
        let added = files.count - count
        if added > 0 { heading += added == 1 ? ", with 1 file" : ", with \(added) files" }
        if !quoted.isEmpty { heading += ":\n> " + quoted.replacingOccurrences(of: "\n", with: "\n> ") }
        words.append(heading)
    }

    mutating func append(_ row: ChatItem) {
        if case .tool(let tool) = row.role, let space = tool.forwardSpace { append(space) }
        for piece in row.pieces {
            if case .text(let text) = piece {
                if case .tool = row.role { continue }
                let body: String
                if case .collaborator(let agentId, _) = row.role { body = Conversation.inboundText(text, agentId: agentId) }
                else { body = text }
                if !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { words.append(body) }
            } else { append(piece) }
        }
    }

    mutating func append(_ piece: ChatItem.Piece) {
        switch piece {
        // The missing-image notice is local UI, not part of the forwarded message.
        case .text, .sentFile, .mediaUnavailable: break
        case .picture(_, let mime, let data):
            append(.init(kind: "image", name: "", mimeType: mime, size: Double(data.count)))
        case .gallery(let media, _), .tree(let media, _):
            for one in media where seen.insert(one.key).inserted { append(one.item, attachment: one.attachment) }
        case .sticker(let one), .file(let one): append(one.item, attachment: one.attachment)
        case .artifact(let card):
            embeds.removeAll { if case .artifact(let id, _, _, _) = $0 { id == card.id } else { false } }
            embeds.append(.artifact(id: card.id, version: card.followsLatest ? nil : card.version, title: card.title, artifactKind: card.type))
        case .sidebarProposal(let id): embeds.append(.artifact(id: id, version: nil, title: "", artifactKind: "sidebar_proposal"))
        case .space(let id, let title):
            embeds.removeAll { if case .space(let old, _) = $0 { old == id } else { false } }
            embeds.append(.space(id: id, title: title))
        case .widget(_, _, let snapshot): append(snapshot)
        case .genUI(_, let document, let pictures, _, _):
            var json: [String: JSONValue] = ["genuiRender": .number(1), "fallback": .string(document.fallback), "elements": .object(document.elements)]
            if let root = document.root { json["root"] = .string(root) }
            let media = pictures.values.sorted { $0.index < $1.index }.map {
                MessagingWire.Message.Embed.GenUIMedia(index: $0.index, digest: "preview-\(UUID().uuidString)",
                                                      width: $0.width.flatMap(Int.init(exactly:)), height: $0.height.flatMap(Int.init(exactly:)))
            }
            embeds.append(.genui(document: .object(json), media: media))
        }
    }

    /// Keep the file's display metadata, without the agent's paths, call
    /// identifiers or payload. Delivery supplies the destination's digests.
    mutating func append(_ item: AgentWire.MediaItem, attachment: String? = nil) {
        attachments.append(attachment)
        let kind: MessagingWire.File.Kind = item.kind == "image" ? .photo : item.kind == "video" ? .video : .document
        var file = MessagingWire.File(digest: "preview-\(UUID().uuidString)", name: item.name, mime: item.mimeType,
                                      size: item.size.flatMap(Int.init(exactly:)) ?? 0, kind: kind, animated: item.animated, sticker: item.sticker)
        let width = item.width.flatMap(Int.init(exactly:)) ?? 0
        let height = item.height.flatMap(Int.init(exactly:)) ?? 0
        if kind == .photo { file.photo = .init(width: width, height: height, thumbhash: item.thumbhash) }
        if kind == .video { file.video = .init(width: width, height: height, durationMs: 0, hasAudio: false) }
        files.append(file)
    }
}
