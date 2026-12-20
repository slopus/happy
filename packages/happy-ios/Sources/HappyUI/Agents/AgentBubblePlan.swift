#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

extension ChatPlanner {
    /// The agent's message with Always use bubbles (`AgentReplyLayout`):
    /// another person's bubble at the left, as a channel draws a member's
    /// @happy agent's, without the name, the quote or the face, since the
    /// whole conversation is the agent's. What it says is drawn as an
    /// agent's message is, its Markdown, pictures, cards, proposals and Gen
    /// UI live, still revealed as it streams, and the time at its foot.
    static func agentBubble(_ item: ChatItem, key: Key, syntax: CodeSyntaxService, proposals: [String: ProposalShown], widgets: [String: WidgetShown],
                            copied: String?) -> ChatRowPlan {
        typealias M = MessageLayout.Metrics
        let environment = key.environment
        let inner = AgentReplyLayout.inner(width: key.width, maxContentWidth: key.maxContentWidth, faces: false)
        let time = item.edited ? MessageTime.edited(item.time, ink: Palette.textSecondary, in: environment) : MessageTime.text(item.time, ink: Palette.textSecondary, in: environment)
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        var placed: AgentReplyLayout?
        let body = Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets, revealable: true, copied: copied, inner: inner) { parts in
            let layout = AgentReplyLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: false, name: nil, quote: nil, parts: parts,
                                          time: time?.size ?? .zero, showsFace: false, top: margins.top, bottom: margins.bottom)
            placed = layout
            return layout.message
        }
        guard let layout = placed else { return body }
        let corners = MessageLayout.Corners.run(own: false, opens: !item.continues, closes: item.endsRun)
        var items: [ChatDrawItem] = [.box(ChatBox(frame: layout.bubble, fill: Palette.otherBubble, radius: M.messagingRadius, radii: corners, depth: Palette.bubbleDepth))]
        items += body.items
        if let time { items.append(.text(time, layout.time)) }
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: body.hits, accessibilityLabel: body.accessibilityLabel, proposals: body.proposals,
                           revealable: true, selection: body.selection)
    }
}
#endif
