#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

extension ChatPlanner {
    /// The agent's message with Always use bubbles (`AgentReplyLayout`):
    /// another person's bubble at the left, as a channel draws a member's
    /// @happy agent's, without the name or the quote, since the whole
    /// conversation is the agent's, and the face only the Chief of Staff's
    /// (`Key.faces`). An automation's (`Key.author`) has its name over the
    /// first of a run and its face, as a member's do. What it says is drawn as an
    /// agent's message is, its Markdown, pictures, cards, proposals and Gen
    /// UI live, still revealed as it streams, each table a card of its own
    /// between bubbles that scrolls across the whole screen, its pictures,
    /// recordings and files between them too, and at its foot the time and,
    /// where it ended its turn, how (`endsInBubbles`).
    static func agentBubble(_ item: ChatItem, key: Key, syntax: CodeSyntaxService, proposals: [String: ProposalShown], widgets: [String: WidgetShown]) -> ChatRowPlan {
        typealias M = MessageLayout.Metrics
        let environment = key.environment
        let inner = AgentReplyLayout.inner(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces)
        let author = item.opensAgent ? key.author : nil
        let name = author.map { Self.authorName($0, color: Palette.agentName, in: environment) }
        let time = item.edited ? MessageTime.edited(item.time, ink: Palette.textSecondary, in: environment) : MessageTime.text(item.time, ink: Palette.textSecondary, in: environment)
        let ended = item.ended.map { Self.endedText($0, in: environment) }
        let reactions = BubbleReactions(item, filled: false, in: environment)
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        var placed: AgentReplyLayout?
        let body = Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets, revealable: item.role == .agent, inner: inner) { parts in
            let layout = AgentReplyLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces, name: name?.layout(width: inner).size, tables: parts,
                                          reactions: reactions?.labels ?? [], time: time?.size ?? .zero, ended: ended?.size, showsFace: item.closesAgent, top: margins.top, bottom: margins.bottom)
            placed = layout
            return layout.message
        }
        guard let layout = placed else { return body }
        let grounds: [ChatDrawItem] = layout.bubbles.map { bubble in
            // Next to a table's card it is as round as at the run's end.
            let corners = MessageLayout.Corners.run(own: false, opens: !(bubble.opens && item.continues), closes: !bubble.closes || item.endsRun)
            return .box(ChatBox(frame: bubble.frame, fill: Palette.agentBubble, radius: M.messagingRadius, radii: corners, depth: Palette.bubbleDepth))
        }
        var marks: [ChatDrawItem] = []
        if let name, let frame = layout.name { marks.append(.text(name.layout(for: frame), frame)) }
        marks += body.items
        // Each bubble right before what stands in it, not all of them first:
        // a tall reply is cut into chunks in drawing order (`ChatChunks`).
        var items: [ChatDrawItem] = []
        var next = 0
        for mark in marks {
            while next < grounds.count, grounds[next].markFrame.minY <= mark.markFrame.minY {
                items.append(grounds[next])
                next += 1
            }
            items.append(mark)
        }
        items += grounds[next...]
        var hits = body.hits
        if let reactions, let placed = layout.reactions {
            items += reactions.items(placed)
            hits.insert(contentsOf: reactions.hits(placed), at: 0)
            // Held, a chip lifts the message, as its words do.
            if body.selection != nil { hits.append(ChatHit(frame: placed.chips.reduce(CGRect.null) { $0.union($1.frame) }, action: .copyMenu(item.text), hold: true)) }
        }
        if let ended, let frame = layout.ended { items.append(.text(ended.layout(frame), frame)) }
        if let time { items.append(.text(time, layout.time)) }
        if let signature = key.signature, let face = layout.face { items.append(.face(signature, frame: face)) }
        // Said after its words, as it is drawn: what streamed only grew.
        let spoken = [Self.signed(body.accessibilityLabel, by: author), item.ended.map { $0.label(turnWords) }].compactMap { $0 }.joined(separator: "\n\n")
        // Held, its bubbles and tables lift as they are, foot and all; a wide table no wider than the screen.
        let shape = layout.bubbles.reduce(body.selection?.frame ?? .null) { $0.union($1.frame) }
            .intersection(CGRect(origin: .zero, size: layout.size))
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: layout.reactions == nil ? spoken : BubbleReactions.spoken(spoken, item.reactions), proposals: body.proposals,
                           revealable: body.revealable, selection: body.selection?.lifting(shape), holdsReactions: layout.reactions != nil)
    }

    /// A finished activity's card, or an artifact's, with Always use
    /// bubbles: a card of its own where the agent's bubbles start
    /// (`AgentCardLayout`), raised as they are, in none of them and with no
    /// time under it.
    static func standingCard(_ item: ChatItem, key: Key, syntax: CodeSyntaxService) -> ChatRowPlan {
        let author = item.opensAgent ? key.author : nil
        let name = author.map { Self.authorName($0, color: Palette.agentName, in: key.environment) }
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        let width = AgentCardLayout.cardWidth(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces)
        var placed: AgentCardLayout?
        let body = Self.body(item, key: key, syntax: syntax, proposals: [:], inner: width, standsAlone: true) { parts in
            let height = item.isArtifactCard ? ArtifactCardLayout.height(width: width)
                : parts.reduce(0) { total, part in if case .page(let height) = part { total + height } else { total } }
            let layout = AgentCardLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces, name: name?.layout(width: width).size,
                                         height: height, showsFace: item.closesAgent, top: margins.top, bottom: margins.bottom)
            placed = layout
            return item.isArtifactCard ? layout.artifactMessage : layout.message
        }
        guard let layout = placed else { return body }
        // An artifact's card draws its own ground (`ChatMediaPlan.draw`).
        var items: [ChatDrawItem] = item.isArtifactCard ? []
            : [.box(ChatBox(frame: layout.card, fill: Palette.agentBubble, radius: MessageLayout.Metrics.messagingRadius, depth: Palette.bubbleDepth))]
        if let name, let frame = layout.name { items.append(.text(name.layout(for: frame), frame)) }
        items += body.items
        if let signature = key.signature, let face = layout.face { items.append(.face(signature, frame: face)) }
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: body.hits, accessibilityLabel: Self.signed(body.accessibilityLabel, by: author),
                           selection: body.selection)
    }

    /// What a call showed the person with Always use bubbles: its line in a
    /// quiet bubble of its own, and its pictures, recordings and files under
    /// it on the wallpaper, in none.
    static func attachments(_ item: ChatItem, of tool: ChatItem.Tool, key: Key, syntax: CodeSyntaxService) -> ChatRowPlan {
        var call = item
        call.pieces = []
        (call.continues, call.endsRun, call.closesAgent) = (false, true, false)
        let line = quietBubble(call, key: key) { Self.tool(tool, id: item.id, key: $0) }
        let shown = Self.body(item, key: key, syntax: syntax, proposals: [:]) {
            AgentCardLayout.attachments(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces, parts: $0)
        }
        let margins = (top: MessageLayout.runMargins(continues: false, endsRun: true).top, bottom: MessageLayout.runMargins(continues: false, endsRun: item.endsRun).bottom)
        let layout = AgentCardLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces, height: shown.size.height, showsFace: item.closesAgent,
                                     top: line.size.height + margins.top, bottom: margins.bottom)
        let (dx, dy) = (layout.offset.x, layout.offset.y)
        var items = line.items + shown.items.map { $0.moved(dx: dx, dy: dy) }
        if let signature = key.signature, let face = layout.face { items.append(.face(signature, frame: face)) }
        let hits = shown.hits.map { ChatHit(frame: $0.frame.offsetBy(dx: dx, dy: dy), action: $0.action, hold: $0.hold) } + line.hits
        let spoken = [line.accessibilityLabel, shown.accessibilityLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n\n")
        // What it showed has no words to lift; a sticker lifts for its pack.
        let selection = shown.selection.flatMap { $0.hasWords ? nil : $0.moved(dx: dx, dy: dy) }
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: spoken, selection: selection)
    }

    /// The agent's work, whatever `plan` draws, in a bubble of its own
    /// (`QuietBubbleLayout`) with Always use bubbles; without, as it is.
    /// `fills`: the widest bubble, whatever is in it. `foot`: `plan`'s row
    /// keeps no room under itself, so the bubble adds it.
    static func quietBubble(_ item: ChatItem, key: Key, fills: Bool = false, foot: CGFloat = 0, plan: (Key) -> ChatRowPlan) -> ChatRowPlan {
        bubble(item, key: key, words: false, fills: fills, foot: foot, plan: plan)
    }

    /// What the agent asks or can't say (a question, a failure, a message
    /// that failed to display), whatever `plan` draws, in its words' bubble.
    static func groundBubble(_ item: ChatItem, key: Key, fills: Bool = false, plan: (Key) -> ChatRowPlan) -> ChatRowPlan {
        bubble(item, key: key, words: true, fills: fills, foot: 0, plan: plan)
    }

    private static func bubble(_ item: ChatItem, key: Key, words: Bool, fills: Bool, foot: CGFloat, plan: (Key) -> ChatRowPlan) -> ChatRowPlan {
        guard key.bubbles else { return plan(key) }
        var inside = key
        inside.width = QuietBubbleLayout.rowWidth(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces, words: words)
        inside.maxContentWidth = .greatestFiniteMagnitude
        let row = plan(inside)
        guard row.size.height > 0 else { return ChatRowPlan(id: row.id, size: CGSize(width: key.width, height: 0), items: []) }
        let margins = MessageLayout.runMargins(continues: item.continues, endsRun: item.endsRun)
        let layout = QuietBubbleLayout(width: key.width, maxContentWidth: key.maxContentWidth, faces: key.faces, words: words, showsFace: item.closesAgent, right: fills ? nil : row.items.map(\.right).max(), height: row.size.height, foot: foot,
                                       top: margins.top, bottom: margins.bottom)
        let corners = MessageLayout.Corners.run(own: false, opens: !item.continues, closes: item.endsRun)
        let radius = MessageLayout.Metrics.messagingRadius
        let ground = words
            ? ChatBox(frame: layout.bubble, fill: Palette.agentBubble, radius: radius, radii: corners, depth: Palette.bubbleDepth)
            : ChatBox(frame: layout.bubble, fill: Palette.quietBubble, border: Palette.quietBubbleEdge, borderWidth: 1, radius: radius, radii: corners)
        let (dx, dy) = (layout.offset.x, layout.offset.y)
        // A line's tap takes its row's whole width: here, its bubble's.
        let reach = layout.bubble.insetBy(dx: 0, dy: -8)
        let hits = row.hits.compactMap { hit -> ChatHit? in
            let frame = hit.frame.offsetBy(dx: dx, dy: dy).intersection(reach)
            return frame.isEmpty ? nil : ChatHit(frame: frame, action: hit.action, hold: hit.hold)
        }
        var items: [ChatDrawItem] = [.box(ground)] + row.items.map { $0.moved(dx: dx, dy: dy) }
        if let signature = key.signature, let face = layout.face { items.append(.face(signature, frame: face)) }
        return ChatRowPlan(id: row.id, size: layout.size, items: items, hits: hits, accessibilityLabel: row.accessibilityLabel,
                           proposals: row.proposals.map { ($0.artifactId, $0.layout, $0.frame.offsetBy(dx: dx, dy: dy)) }, toggles: row.toggles, selection: row.selection?.moved(dx: dx, dy: dy).lifting(layout.bubble))
    }

    /// An automaton's reply without bubbles, the first of its run: its face
    /// and name over its words (`AutomatonReplySignature`).
    static func signedReply(_ item: ChatItem, by author: ChatAuthor, key: Key, syntax: CodeSyntaxService, proposals: [String: ProposalShown], widgets: [String: WidgetShown]) -> ChatRowPlan {
        let name = Self.authorName(author, color: Palette.text, in: key.environment)
        let signature = AutomatonReplySignature(width: key.width, maxContentWidth: key.maxContentWidth, name: name.measurable)
        let body = Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets, revealable: item.role == .agent) {
            MessageLayout.agent(width: key.width, maxContentWidth: key.maxContentWidth, parts: $0, top: signature.top)
        }
        let marks: [ChatDrawItem] = [.face(ChatPersonFace(userId: author.id, mark: author.mark), frame: signature.face), .text(name.layout(for: signature.name), signature.name)]
        return ChatRowPlan(id: body.id, size: body.size, items: marks + body.items, hits: body.hits, alpha: body.alpha, accessibilityLabel: Self.signed(body.accessibilityLabel, by: author),
                           proposals: body.proposals, toggles: body.toggles, flight: body.flight, mine: body.mine, fromAnotherPerson: body.fromAnotherPerson,
                           revealable: body.revealable, selection: body.selection)
    }

    static func authorName(_ author: ChatAuthor, color: ColorToken, in environment: TextEnvironment?) -> MeasuredText {
        MeasuredText(ChatTextStyles.personName.string(author.name, color: color, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1)
    }

    /// Read with who says it first.
    private static func signed(_ label: String?, by author: ChatAuthor?) -> String? {
        guard let author else { return label }
        return [author.name, label ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

extension ChatPlanner.Key {
    /// The ink of the agent's work: darker where it stands in a bubble of its own.
    var workInk: ColorToken { bubbles ? Palette.quietBubbleInk : Palette.textSecondary }
}

extension ChatItem {
    /// Which of the agent's bubbles a row is in with Always use bubbles.
    /// A sticker, a card that stands alone and what a call showed are in none, and so end the
    /// run of bubbles before them, but they are the agent's: the face goes
    /// beside one where it is the last.
    enum AgentBubble { case words, work, sticker, card, attachments }

    /// Its words, or a card that is the reply itself; its work; a sticker;
    /// a card that stands alone; nil for anything else.
    var agentBubble: AgentBubble? {
        switch role {
        case .agent where isSticker, .tool where isSticker: .sticker
        case .tool where standsAlone: .card
        case .tool where showsAttachments: .attachments
        case .agent, .question, .failure, .unreadable: .words
        case .tool: isReplyCard ? .words : .work
        case .section, .thinking, .collaborator, .trace, .turnEnd: .work
        case .own(_, let run): run == nil ? .work : nil
        default: nil
        }
    }

    /// The agent's words, or a card or sticker that is its reply: what can say when, and a bubble how its turn ended.
    var isAnswer: Bool {
        guard !pieces.isEmpty else { return false }
        return role == .agent || (isReplyCard && !standsAlone) || isSticker
    }

    /// Stickers and nothing else, drawn with no bubble and no call's line.
    var isSticker: Bool {
        !pieces.isEmpty && pieces.allSatisfy { if case .sticker = $0 { true } else { false } }
    }

    /// A finished activity's card or an artifact's: a card already, so it
    /// has no bubble around it with Always use bubbles.
    var standsAlone: Bool { isActivityCard || isArtifactCard }

    /// A call that showed pictures, recordings or files, which stand under
    /// its line in no bubble with Always use bubbles.
    var showsAttachments: Bool {
        guard case .tool = role, !pieces.isEmpty, !isSticker else { return false }
        return pieces.allSatisfy { piece in
            switch piece {
            case .gallery, .tree, .file, .sticker: true
            default: false
            }
        }
    }

    /// An artifact a call made or changed: its card and nothing else.
    var isArtifactCard: Bool {
        guard case .tool = role, pieces.count == 1, case .artifact = pieces[0] else { return false }
        return true
    }

    /// The final card of an activity the agent finished: the server shows it
    /// with the `python` call that finished it, as a Gen UI document. No
    /// other card comes with that call.
    var isActivityCard: Bool {
        guard case .tool(let tool) = role, tool.name == "python", tool.presentation?.type == "gen_ui", pieces.count == 1, case .genUI = pieces[0] else { return false }
        return true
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
        case .clock(let clock, let frame): .clock(clock, frame: at(frame))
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
        case .sticker(let sticker, let frame): .sticker(sticker, frame: at(frame))
        }
    }
}

extension ChatSelectable {
    /// Lifted as `shape`, the bubble it has, with no card under it.
    fileprivate func lifting(_ shape: CGRect) -> ChatSelectable {
        var lifted = self
        lifted.frame = shape
        lifted.card = false
        return lifted
    }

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
