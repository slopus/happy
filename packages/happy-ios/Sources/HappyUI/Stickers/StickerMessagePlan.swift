#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

extension ChatPlanner {
    /// A message that is a sticker, where messages have sides: no bubble,
    /// the reader's own at the right and anyone else's at the left under
    /// their name, what it answers or was forwarded from in a small bubble
    /// over it, the time and its mark in a pill at its foot
    /// (`StickerMessageLayout`). Nil for any other message, and for an
    /// agent's in its own conversation, whose reply it stands in (`body`).
    static func sticker(_ item: ChatItem, key: Key) -> ChatRowPlan? {
        typealias M = MessageLayout.Metrics
        guard !item.deleted, !item.pieces.isEmpty else { return nil }
        var media: [Media] = []
        for piece in item.pieces {
            guard case .sticker(let one) = piece else { return nil }
            media.append(one)
        }
        let environment = key.environment
        let people = key.people
        let stickers = media.enumerated().map { ChatSticker($1, message: item.id, index: $0) }
        let showsFaces: Bool
        let name: MeasuredText?
        let face: ChatPersonFace?
        let author: String
        let own: Bool
        switch item.role {
        case .user:
            own = people == nil || item.author == nil || item.author == people?.me
            showsFaces = people?.showsAuthors == true
            let named = !own && showsFaces
            author = own ? "" : people?.name(item.author) ?? ""
            name = named && !item.continues
                ? MeasuredText(ChatTextStyles.personName.string(author, color: Palette.personName(hue: MessagingRules.nameHue(item.author ?? "")), lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1)
                : nil
            face = named && item.endsRun ? item.author.map { ChatPersonFace(userId: $0, mark: people?.marks[$0] ?? .placeholder(seed: $0)) } : nil
        case .agent, .tool:
            own = false
            if let owner = item.agentOwner, let people, people.messaging {
                let agent = people.agent
                // A member's @happy agent's: Happy's name and face, as over its bubble.
                showsFaces = people.showsAuthors
                let ownerName = owner == people.me ? Strings.Messaging.forYou : people.name(owner)
                author = Strings.Messaging.happyMessage(for: ownerName, agent: agent.name)
                name = item.continues ? nil : {
                    let line = NSMutableAttributedString(attributedString: ChatTextStyles.personName.string(agent.name, color: Palette.agentName, lineBreakMode: .byTruncatingTail, in: environment))
                    line.append(ChatTextStyles.agentOwner.string(" " + Strings.Messaging.happyFor(ownerName), color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment))
                    return MeasuredText(line, maxLines: 1)
                }()
                face = item.endsRun ? ChatPersonFace(userId: "happy:\(owner)", mark: agent.mark) : nil
            } else if key.bubbles {
                // Where the agent's bubbles start, its face beside the last
                // thing it sent, an automation's name over the first.
                showsFaces = key.faces
                let signs = item.opensAgent ? key.author : nil
                author = signs?.name ?? ""
                name = signs.map { authorName($0, color: Palette.agentName, in: environment) }
                face = showsFaces && item.closesAgent ? key.signature : nil
            } else {
                return nil
            }
        default: return nil
        }
        let lead = ChannelLead(item, people: people, references: key.references, filled: false, in: environment)
        let ink = Palette.deliveryOnMedia
        let time = MessageTime.of(item, ink: ink, in: environment)
        let status: MessageStatusLayout? = own ? MessageTime.status(time, in: environment)
            : time.map { MessageStatusLayout(time: MessageTime.status($0, in: environment).time.size, marks: false) }
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        let nameWidth = StickerMessageLayout.nameWidth(width: key.width, maxContentWidth: key.maxContentWidth, faces: showsFaces)
        let layout = StickerMessageLayout(
            width: key.width, maxContentWidth: key.maxContentWidth, sizes: stickers.map(\.art.pixels), own: own, faces: showsFaces,
            name: name?.layout(width: nameWidth).size, lead: lead?.lead, showsFace: face != nil, delivery: status, top: margins.top, bottom: margins.bottom
        )
        var failed = false
        if case .failed = item.delivery { failed = true }
        var items: [ChatDrawItem] = []
        var hits: [ChatHit] = []
        // In a channel or DM a person's name and face open their profile.
        let opens = item.role == .user && people?.messaging == true ? item.author : nil
        if let name, let frame = layout.name {
            let drawn = name.layout(for: frame)
            items.append(.text(drawn, frame))
            if let opens {
                hits.append(ChatHit(frame: CGRect(x: frame.minX, y: frame.minY, width: min(frame.width, drawn.size.width), height: frame.height).insetBy(dx: -4, dy: -4), action: .openPerson(opens)))
            }
        }
        if let face, let frame = layout.face {
            items.append(.face(face, frame: frame))
            if let opens { hits.append(ChatHit(frame: frame.insetBy(dx: -4, dy: -4), action: .openPerson(opens))) }
        }
        if let lead, let box = layout.lead {
            items.append(.box(ChatBox(frame: box, fill: Palette.otherBubble, radius: StickerMetrics.leadRadius, depth: Palette.bubbleDepth)))
            items += lead.items(forwarded: layout.forwarded, quote: layout.quote)
            hits += lead.hits(forwarded: layout.forwarded, quote: layout.quote)
        }
        for (sticker, frame) in zip(stickers, layout.stickers) {
            items.append(.sticker(sticker, frame: StickerLayout.drawing(frame)))
            if failed { hits.append(ChatHit(frame: frame, action: .retry(localId: item.id))) }
            else if sticker.art.animated { hits.append(ChatHit(frame: frame, action: .playSticker(sticker.id))) }
        }
        if let status, let pill = layout.pill, let box = layout.delivery {
            items.append(.box(ChatBox(frame: pill, fill: Palette.stickerPill, radius: pill.height / 2)))
            if own {
                let placed = ChatDeliveryMark.items(status, box: box, time: time, state: mark(item), tint: ink, message: item.id)
                items += placed.items
                if failed { hits.insert(ChatHit(frame: placed.mark.insetBy(dx: -8, dy: -8), action: .retry(localId: item.id)), at: 0) }
            } else if let time {
                items.append(.text(time, status.time.offsetBy(dx: box.minX, dy: box.minY)))
            }
        }
        hits.append(ChatHit(frame: layout.frame, action: .copyMenu(""), hold: true))
        let spoken = [author, item.withAI ? Strings.WithAI.mark : ""] + (lead?.labels ?? []) + stickers.map(\.art.label) + [failed ? Strings.sendFailed : "", own ? item.receipt.map(Strings.Receipts.label) ?? "" : ""]
        // It fades and slides in: a copy of it in flight would play it twice.
        let flight = own ? ChatRowFlight(bubble: ChatBox(frame: layout.frame), text: nil, status: layout.delivery, media: true) : nil
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: spoken.filter { !$0.isEmpty }.joined(separator: ", "), flight: flight,
                           mine: item.role == .user || people?.messaging == true, fromAnotherPerson: !own && (item.role == .user || people?.messaging == true),
                           selection: .wordless(layout.frame))
    }
}
#endif
