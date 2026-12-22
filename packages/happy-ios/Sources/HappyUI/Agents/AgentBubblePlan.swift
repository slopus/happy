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
    /// UI live, still revealed as it streams, and at its foot the time and,
    /// where it ended its turn, how (`endsInBubbles`).
    static func agentBubble(_ item: ChatItem, key: Key, syntax: CodeSyntaxService, proposals: [String: ProposalShown], widgets: [String: WidgetShown]) -> ChatRowPlan {
        typealias M = MessageLayout.Metrics
        let environment = key.environment
        let inner = AgentReplyLayout.inner(width: key.width, maxContentWidth: key.maxContentWidth, faces: false)
        let time = item.edited ? MessageTime.edited(item.time, ink: Palette.textSecondary, in: environment) : MessageTime.text(item.time, ink: Palette.textSecondary, in: environment)
        let ended = item.ended.map { Self.endedText($0, in: environment) }
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        var placed: AgentReplyLayout?
        let body = Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets, revealable: item.role == .agent, inner: inner) { parts in
            let layout = AgentReplyLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: false, name: nil, quote: nil, parts: parts,
                                          time: time?.size ?? .zero, ended: ended?.size, showsFace: false, top: margins.top, bottom: margins.bottom)
            placed = layout
            return layout.message
        }
        guard let layout = placed else { return body }
        let corners = MessageLayout.Corners.run(own: false, opens: !item.continues, closes: item.endsRun)
        var items: [ChatDrawItem] = [.box(ChatBox(frame: layout.bubble, fill: Palette.otherBubble, radius: M.messagingRadius, radii: corners, depth: Palette.bubbleDepth))]
        items += body.items
        if let ended, let frame = layout.ended { items.append(.text(ended.layout(frame), frame)) }
        if let time { items.append(.text(time, layout.time)) }
        // Said after its words, as it is drawn: what streamed only grew.
        let spoken = [body.accessibilityLabel, item.ended.map { $0.label(turnWords) }].compactMap { $0 }.joined(separator: "\n\n")
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: body.hits, accessibilityLabel: spoken, proposals: body.proposals,
                           revealable: body.revealable, selection: body.selection)
    }

    /// The agent's work, whatever `plan` draws, in a bubble of its own
    /// (`QuietBubbleLayout`) with Always use bubbles; without, as it is.
    /// `fills`: the widest bubble, whatever is in it. `foot`: `plan`'s row
    /// keeps no room under itself, so the bubble adds it.
    static func quietBubble(_ item: ChatItem, key: Key, fills: Bool = false, foot: CGFloat = 0, plan: (Key) -> ChatRowPlan) -> ChatRowPlan {
        guard key.bubbles else { return plan(key) }
        var inside = key
        inside.width = QuietBubbleLayout.rowWidth(width: key.width, maxContentWidth: key.maxContentWidth)
        inside.maxContentWidth = .greatestFiniteMagnitude
        let row = plan(inside)
        guard row.size.height > 0 else { return ChatRowPlan(id: row.id, size: CGSize(width: key.width, height: 0), items: []) }
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        let layout = QuietBubbleLayout(width: key.width, maxContentWidth: key.maxContentWidth, right: fills ? nil : row.items.map(\.right).max(), height: row.size.height, foot: foot,
                                       top: margins.top, bottom: margins.bottom)
        let corners = MessageLayout.Corners.run(own: false, opens: !item.continues, closes: item.endsRun)
        let ground = ChatBox(frame: layout.bubble, fill: Palette.quietBubble, border: Palette.quietBubbleEdge, borderWidth: 1, radius: MessageLayout.Metrics.messagingRadius, radii: corners)
        let (dx, dy) = (layout.offset.x, layout.offset.y)
        // A line's tap takes its row's whole width: here, its bubble's.
        let reach = layout.bubble.insetBy(dx: 0, dy: -8)
        let hits = row.hits.compactMap { hit -> ChatHit? in
            let frame = hit.frame.offsetBy(dx: dx, dy: dy).intersection(reach)
            return frame.isEmpty ? nil : ChatHit(frame: frame, action: hit.action, hold: hit.hold)
        }
        return ChatRowPlan(id: row.id, size: layout.size, items: [.box(ground)] + row.items.map { $0.moved(dx: dx, dy: dy) }, hits: hits, accessibilityLabel: row.accessibilityLabel,
                           proposals: row.proposals.map { ($0.artifactId, $0.layout, $0.frame.offsetBy(dx: dx, dy: dy)) }, toggles: row.toggles, selection: row.selection?.moved(dx: dx, dy: dy))
    }
}

extension ChatPlanner.Key {
    /// The ink of the agent's work: darker where it stands in a bubble of its own.
    var workInk: ColorToken { bubbles ? Palette.quietBubbleInk : Palette.textSecondary }
}

extension ChatItem {
    /// Which of the agent's bubbles a row is in with Always use bubbles.
    enum AgentBubble { case words, work }

    /// Its words, or a card that is the reply itself; its work; nil for
    /// anything that stands in neither.
    var agentBubble: AgentBubble? {
        switch role {
        case .agent: .words
        case .tool: isReplyCard ? .words : .work
        case .section, .thinking, .collaborator, .trace, .turnEnd: .work
        case .own(_, let run): run == nil ? .work : nil
        default: nil
        }
    }

    /// A direct Gen UI or an artifact's card: the reply itself, no call's line over it.
    var isReplyCard: Bool {
        guard case .tool(let tool) = role, !pieces.isEmpty else { return false }
        return tool.presentation?.type == "gen_ui" || pieces.allSatisfy { if case .artifact = $0 { true } else { false } }
    }
}

extension ChatDrawItem {
    /// Where its marks end: a line's words may be shorter than their frame.
    fileprivate var right: CGFloat {
        switch self {
        case .text(let layout, let frame): frame.minX + min(frame.width, layout.size.width)
        case .toolLine(let line, let frame): frame.minX + (line.runs.map { $0.frame.minX + min($0.frame.width, $0.text.size.width) }.max() ?? line.glyphFrame.maxX)
        default: markFrame.maxX
        }
    }

    fileprivate func moved(dx: CGFloat, dy: CGFloat) -> ChatDrawItem {
        func at(_ frame: CGRect) -> CGRect { frame.offsetBy(dx: dx, dy: dy) }
        func box(_ box: ChatBox) -> ChatBox {
            var box = box
            box.frame = at(box.frame)
            return box
        }
        return switch self {
        case .box(let it): .box(box(it))
        case .pulse(let it): .pulse(box(it))
        case .text(let layout, let frame): .text(layout, at(frame))
        case .icon(let icon, let size, let frame, let tint): .icon(icon, size: size, frame: at(frame), tint: tint)
        case .spinner(let frame, let tint, let scale): .spinner(at(frame), tint: tint, scale: scale)
        case .shimmer(let text, let frame): .shimmer(text, frame: at(frame))
        case .sheen(let layout, let frame, let run): .sheen(layout, frame: at(frame), run: run)
        case .elapsed(let since, let frame, let text): .elapsed(since: since, frame: at(frame), text: text)
        case .diff(let plan, let frame, let toolId, let chunk, let radius, let corners): .diff(plan, frame: at(frame), toolId: toolId, chunk: chunk, radius: radius, corners: corners)
        case .diffHeader(let plan, let path, let frame): .diffHeader(plan, path: path, frame: at(frame))
        case .scroller(let plan, let frame, let radius, let vertical): .scroller(plan, frame: at(frame), radius: radius, vertical: vertical)
        case .attachment(let attachment, let frame): .attachment(attachment, frame: at(frame))
        case .webImage(let url, let frame, let label): .webImage(url, frame: at(frame), label: label)
        case .mermaid(let diagram, let frame): .mermaid(diagram, frame: at(frame))
        case .media(let media, let frame): .media(media, frame: at(frame))
        case .fileStatus(let status, let frame): .fileStatus(status, frame: at(frame))
        case .embed(let embed, let frame): .embed(embed, frame: at(frame))
        case .delivery(let mark, let frame): .delivery(mark, frame: at(frame))
        case .toolLine(let line, let frame): .toolLine(line, frame: at(frame))
        case .face(let face, let frame): .face(face, frame: at(frame))
        case .cover(let cover, let frame): .cover(cover, frame: at(frame))
        }
    }
}

extension ChatSelectable {
    fileprivate func moved(dx: CGFloat, dy: CGFloat) -> ChatSelectable {
        var moved = self
        moved.frame = frame.offsetBy(dx: dx, dy: dy)
        moved.texts = texts.map { text in
            var text = text
            text.frame = text.frame.offsetBy(dx: dx, dy: dy)
            text.clip = text.clip?.offsetBy(dx: dx, dy: dy)
            return text
        }
        return moved
    }
}
#endif
