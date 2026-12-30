#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

extension ChatPlanner {
    /// A member's @happy agent's message in a channel (`AgentReplyLayout`):
    /// another person's quieter bubble at the left with Happy's face beside
    /// the last of a run, "Happy" and whom it is for over the first, a
    /// quote of what it answers (a tap goes there), then what it posted as
    /// an agent's message is drawn, its Markdown, pictures, cards and Gen UI
    /// (display only), and the time at its foot.
    static func channelAgent(_ item: ChatItem, owner: String, key: Key, syntax: CodeSyntaxService) -> ChatRowPlan {
        let environment = key.environment
        let people = key.people
        let agent = people?.agent ?? ChannelAgent()
        let ownerName = owner == people?.me ? Strings.Messaging.forYou : people?.name(owner) ?? ""
        // Its name on the first of a run, in Happy's colour, whom it is for after it.
        let name: MeasuredText? = item.continues ? nil : {
            let line = NSMutableAttributedString(attributedString: ChatTextStyles.personName.string(agent.name, color: Palette.agentName,
                                                                                                    lineBreakMode: .byTruncatingTail, in: environment))
            line.append(ChatTextStyles.agentOwner.string(" " + Strings.Messaging.happyFor(ownerName), color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment))
            return MeasuredText(line, maxLines: 1)
        }()
        return channelMarkdown(item, own: false, fill: Palette.agentBubble, name: name, face: ChatPersonFace(userId: "happy:\(owner)", mark: agent.mark), said: Strings.Messaging.happyMessage(for: ownerName, agent: agent.name),
                               key: key, syntax: syntax)
    }

    /// An agent's message a person forwarded: drawn as the agent's is, in
    /// the forwarder's bubble with their name and face, "Forwarded from
    /// Happy (for Olga)" over it. The reader's own is at the right with its
    /// checks, on the quiet ground Markdown and cards are drawn for.
    static func channelForward(_ item: ChatItem, key: Key, syntax: CodeSyntaxService) -> ChatRowPlan {
        let people = key.people
        // On its way, or outside a team, an agent's conversation names nobody.
        let own = people == nil || item.author == nil || item.author == people?.me
        let author = item.author ?? ""
        let personName = people?.name(item.author) ?? ""
        let name = own || item.continues || people?.showsAuthors != true ? nil
            : MeasuredText(ChatTextStyles.personName.string(personName, color: Palette.personName(hue: MessagingRules.nameHue(author)), lineBreakMode: .byTruncatingTail, in: key.environment), maxLines: 1)
        let face = ChatPersonFace(userId: author, mark: people?.marks[author] ?? .placeholder(seed: author))
        return channelMarkdown(item, own: own, fill: Palette.otherBubble, name: name, face: face, person: own ? nil : author, said: own ? "" : personName, key: key, syntax: syntax)
    }

    /// `person`: whose profile the name and face open; nil for none. `fill`:
    /// the bubble's ground, an agent's own or that of who forwarded it.
    private static func channelMarkdown(_ item: ChatItem, own: Bool, fill: ColorToken, name: MeasuredText?, face: ChatPersonFace, person: String? = nil, said: String, key: Key,
                                        syntax: CodeSyntaxService) -> ChatRowPlan {
        typealias M = MessageLayout.Metrics
        let environment = key.environment
        let faces = key.people?.showsAuthors == true
        let inner = AgentReplyLayout.inner(width: key.width, maxContentWidth: key.maxContentWidth, faces: faces, own: own)
        let lead = ChannelLead(item, people: key.people, references: key.references, filled: false, in: environment)
        let ink = own ? Palette.deliveryInk : Palette.textSecondary
        let time = MessageTime.of(item, ink: ink, in: environment)
        // The reader's own has its mark after the time.
        let status = own ? MessageTime.status(time, in: environment) : nil
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        let nameSize = name?.layout(width: inner).size
        // Its ground is the quiet one, the reader's own forward's too.
        let reactions = BubbleReactions(item, filled: false, in: environment)
        var placed: AgentReplyLayout?
        let body = Self.body(item, key: key, syntax: syntax, proposals: [:], inner: inner, displayOnly: true) { parts in
            let layout = AgentReplyLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: faces, own: own, name: nameSize, lead: lead?.lead, parts: parts, reactions: reactions?.labels ?? [],
                                          time: status?.size ?? time?.size ?? .zero, showsFace: item.endsRun, top: margins.top, bottom: margins.bottom)
            placed = layout
            return layout.message
        }
        guard let layout = placed else { return body }
        let corners = MessageLayout.Corners.run(own: own, opens: !item.continues, closes: item.endsRun)
        var items: [ChatDrawItem] = [.box(ChatBox(frame: layout.bubble, fill: fill, radius: M.messagingRadius, radii: corners, depth: Palette.bubbleDepth))]
        var hits: [ChatHit] = []
        if let name, let frame = layout.name {
            items.append(.text(name.layout(for: frame), frame))
            if let person { hits.append(ChatHit(frame: frame.insetBy(dx: -4, dy: -4), action: .openPerson(person))) }
        }
        if let lead {
            items += lead.items(forwarded: layout.forwarded, quote: layout.quote)
            hits += lead.hits(forwarded: layout.forwarded, quote: layout.quote)
        }
        items += body.items
        if let reactions, let placed = layout.reactions {
            items += reactions.items(placed)
            hits.insert(contentsOf: reactions.hits(placed), at: 0)
        }
        if let status {
            items += ChatDeliveryMark.items(status, box: layout.time, time: time, state: Self.mark(item), tint: ink, message: item.id).items
        } else if let time {
            items.append(.text(time, layout.time))
        }
        if let frame = layout.face {
            items.append(.face(face, frame: frame))
            if let person { hits.append(ChatHit(frame: frame.insetBy(dx: -4, dy: -4), action: .openPerson(person))) }
        }
        hits += body.hits
        if own, case .failed = item.delivery { hits.append(ChatHit(frame: layout.bubble, action: .retry(localId: item.id))) }
        // A hold anywhere on it lifts it with the channel's actions.
        hits.append(ChatHit(frame: layout.bubble, action: .copyMenu(item.text), hold: true))
        let label = ([said, item.withAI ? Strings.WithAI.mark : ""] + (lead?.labels ?? []) + [body.accessibilityLabel ?? "", own ? item.receipt.map(Strings.Receipts.label) ?? "" : ""]).filter { !$0.isEmpty }.joined(separator: ", ")
        let selection = body.selection.flatMap { $0.texts.isEmpty ? nil : ChatSelectable(texts: $0.texts, whole: item.text, frame: layout.bubble, card: false) }
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: layout.reactions == nil ? label : BubbleReactions.spoken(label, item.reactions), proposals: body.proposals, mine: true, fromAnotherPerson: !own,
                           selection: selection, holdsReactions: layout.reactions != nil)
    }
}

extension ChatItem.Piece {
    /// An artifact's, a Space's or a Gen UI card, which only an agent
    /// posts: in a person's message, one they forwarded.
    var isCard: Bool {
        switch self {
        case .artifact, .space, .genUI: true
        default: false
        }
    }
}
#endif
