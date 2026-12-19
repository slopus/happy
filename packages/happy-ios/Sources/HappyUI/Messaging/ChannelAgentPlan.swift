#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

extension ChatPlanner {
    /// A member's @happy agent's message in a channel (`AgentReplyLayout`):
    /// another person's quieter bubble at the left with Happy's face beside
    /// the last of a run, "Happy" and whom it is for over the first, a one-line
    /// quote of what it answers (a tap goes there), then what it posted as
    /// an agent's message is drawn, its Markdown, pictures, cards and Gen UI
    /// (display only), and the time at its foot.
    static func channelAgent(_ item: ChatItem, owner: String, key: Key, syntax: CodeSyntaxService, copied: String?) -> ChatRowPlan {
        typealias M = MessageLayout.Metrics
        typealias T = MessagingMetrics
        let environment = key.environment
        let people = key.people
        let faces = people?.showsAuthors ?? true
        let inner = AgentReplyLayout.inner(width: key.width, maxContentWidth: key.maxContentWidth, faces: faces)
        let ownerName = owner == people?.me ? Strings.Messaging.forYou : people?.name(owner) ?? ""
        // Its name on the first of a run, in Happy's colour, whom it is for after it.
        let name: MeasuredText? = item.continues ? nil : {
            let line = NSMutableAttributedString(attributedString: ChatTextStyles.personName.string(Strings.Messaging.happy, color: Palette.agentName,
                                                                                                    lineBreakMode: .byTruncatingTail, in: environment))
            line.append(ChatTextStyles.agentOwner.string(" " + Strings.Messaging.happyFor(ownerName), color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment))
            return MeasuredText(line, maxLines: 1)
        }()
        let quote: MeasuredText? = item.replyTo.map { reply in
            let line = NSMutableAttributedString()
            if let author = reply.author {
                let named = Strings.Messaging.quoted(author == people?.me && !reply.byAgent ? Strings.Messaging.you : people?.name(author) ?? "", byAgent: reply.byAgent)
                line.append(ChatTextStyles.personName.string(named + (reply.text.isEmpty ? "" : ": "), color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment))
            }
            let words = reply.author == nil ? Strings.Messaging.originalMessage : reply.text
            line.append(ChatTextStyles.replyQuote.string(words, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment))
            return MeasuredText(line, maxLines: 1)
        }
        let time = item.edited ? MessageTime.edited(item.time, ink: Palette.textSecondary, in: environment) : MessageTime.text(item.time, ink: Palette.textSecondary, in: environment)
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        let nameSize = name?.layout(width: inner).size
        let quoteSize = quote?.layout(width: max(0, inner - T.quoteBar - T.quoteInset)).size
        var placed: AgentReplyLayout?
        let body = Self.body(item, key: key, syntax: syntax, proposals: [:], copied: copied, inner: inner, displayOnly: true) { parts in
            let layout = AgentReplyLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: faces, name: nameSize, quote: quoteSize, parts: parts,
                                          time: time?.size ?? .zero, showsFace: item.endsRun, top: margins.top, bottom: margins.bottom)
            placed = layout
            return layout.message
        }
        guard let layout = placed else { return body }
        let corners = MessageLayout.Corners.run(own: false, opens: !item.continues, closes: item.endsRun)
        var items: [ChatDrawItem] = [.box(ChatBox(frame: layout.bubble, fill: Palette.otherBubble, radius: M.messagingRadius, radii: corners, depth: Palette.bubbleDepth))]
        var hits: [ChatHit] = []
        if let name, let frame = layout.name { items.append(.text(name.layout(for: frame), frame)) }
        if let quote, let reply = item.replyTo, let box = layout.quote, let bar = layout.quoteBar, let frame = layout.quoteText {
            items.append(.box(ChatBox(frame: box, fill: Palette.replyQuoteFill, radius: 4)))
            items.append(.box(ChatBox(frame: bar, fill: Palette.agentName, radius: bar.width / 2)))
            items.append(.text(quote.layout(for: frame), frame))
            hits.append(ChatHit(frame: box.insetBy(dx: 0, dy: -2), action: .openReply(messageId: reply.messageId)))
        }
        items += body.items
        if let time { items.append(.text(time, layout.time)) }
        if let face = layout.face { items.append(.face(ChatPersonFace(userId: "happy:\(owner)", mark: .happy), frame: face)) }
        hits += body.hits
        // A hold anywhere on it lifts it with the channel's actions.
        hits.append(ChatHit(frame: layout.bubble, action: .copyMenu(item.text), hold: true))
        let label = [Strings.Messaging.happyMessage(for: ownerName), quote?.string.string ?? "", body.accessibilityLabel ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
        let selection = body.selection.flatMap { $0.texts.isEmpty ? nil : ChatSelectable(texts: $0.texts, whole: item.text, frame: layout.bubble, card: false) }
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: label, proposals: body.proposals, mine: true, fromAnotherPerson: true,
                           selection: selection)
    }
}
#endif
