#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// What every row's text is drawn in: the person's text size, read from
/// the list's traits on the main thread (nil: the designed size), and the
/// words of the language the screen was built in. Part of every row's
/// input, so a new size plans every row again, as a new width does.
struct ChatRowText: Equatable, Sendable {
    var environment: TextEnvironment?
    var words: ChatWords

    static let designed = ChatRowText(environment: nil, words: .english)
}

/// The settings and session facts that change how every row looks.
struct ChatRowStyle: Equatable, Sendable {
    var bubble: BubbleColor = .gray
    var compactTools = false
    /// Absent flavor is Claude: its SDK echoes slash commands as chips.
    var claudeFlavor = true
    var maxContentWidth: CGFloat = .greatestFiniteMagnitude
    /// metadata.path: tool paths under it are shown relative to it.
    var root: String?
    var flavor: String?
    /// `settings.showLineNumbersInToolViews`.
    var showLineNumbers = false
    /// PermissionFooter's `optionsScroll` maxHeight, min(260, 35% of the
    /// window): a taller list of buttons scrolls.
    var permissionListMaxHeight = PermissionFooterLayout.Metrics.maxListHeight
    var text = ChatRowText.designed
    /// The account's diff documents and syntax colour.
    var render: RenderServices
}

/// Everything one row is drawn from. Equal inputs at the same width give
/// the same plan, which is what the measuring cache relies on.
struct ChatRowInput: Equatable, Sendable {
    var item: ChatListItem
    /// Outbox state, for a message this device hasn't delivered yet.
    var delivery: OutboxDelivery?
    /// For a work header, whether its group is open; for a tool, whether
    /// the reader opened its body.
    var expanded = false
    /// For a tool: the permission button whose reply is on its way.
    var permissionBusy: PermissionButton.Kind?
    /// For a question tool: its form and what has been picked.
    var question: ChatQuestionState?
    /// For a diff tool: the files the reader opened past "Show N more
    /// lines", by diff.
    var diffExpanded: [Int: Set<Int>] = [:]
    /// For a user's message: its status line and dimming, decided at the
    /// time the inputs were made (the pending grace runs on the clock).
    var userStatus: UserMessageStatus?
    /// For the person's own message: its clock or checks (`outgoing`).
    var outgoing: MessageDelivery?
    /// For the person's own message: the time it shows, in ms, which is
    /// the first it showed (`ChatRowsApplied.times`); nil is its `createdAt`.
    var time: Int64?
    /// For an agent's message: copied a moment ago, so its button shows a tick.
    var copied = false
    /// The heights the row's diagrams reported, by their place in the row.
    var mermaid: [Int: CGFloat] = [:]
    var style: ChatRowStyle

    var id: String { item.id }
}

/// Builds a row's plan from its input: measures the text with TextKit,
/// places it with the pure layouts in HappyLayout, and lists what to draw.
/// Runs on the measuring actor, never on the main thread.
enum ChatRowRenderer {
    /// Rows that render as nothing (MessageView returns null): the SDK's
    /// caveats and goal confirmations, and the echo of a slash command the
    /// SDK re-emits as a chip.
    static func isShown(_ item: ChatListItem, style: ChatRowStyle) -> Bool {
        if case .message(.toolCall(let call)) = item { return !ChatToolDisplay.isHidden(call.tool.name) }
        guard case .message(.userText(let message)) = item else { return true }
        if style.claudeFlavor && LocalCommandMessage.isSlashCommandEcho(message.text, hasLocalId: message.localId != nil) {
            return false
        }
        switch LocalCommandMessage(message.displayText ?? message.text) {
        case .caveat, .goalConfirmation: return false
        default: return true
        }
    }

    static func plan(_ input: ChatRowInput, width: CGFloat) -> ChatRowPlan {
        let diagrams = ChatMermaidHeights(row: input.id, heights: input.mermaid)
        switch input.item {
        case .workHeader(let group, let placement):
            return workHeader(input.id, group: group, placement: placement, expanded: input.expanded, width: width, style: input.style)
        case .message(let message):
            switch message {
            case .userText(let user):
                let status = input.userStatus ?? userStatus(user, delivery: input.delivery, now: Int64(Date().timeIntervalSince1970 * 1000))
                return userText(user, delivery: input.delivery, status: status, outgoing: input.outgoing, time: input.time, diagrams: diagrams, width: width, style: input.style)
            case .agentText(let agent): return agentText(agent, copied: input.copied, diagrams: diagrams, width: width, style: input.style)
            case .toolCall(let call):
                let views = ChatToolViews(question: input.question, diffExpanded: input.diffExpanded, diagrams: diagrams, delivery: input.delivery)
                return toolCall(call, expanded: input.expanded, busy: input.permissionBusy, views: views, width: width, style: input.style)
            case .agentEvent(let event): return agentEvent(event, width: width, style: input.style)
            case .unsupported(let unsupported): return unsupportedRow(unsupported, width: width, style: input.style)
            }
        }
    }

    /// ChatFooter, just past the newest message: padding only, or the
    /// "permissions shown in terminal only" box while the terminal has
    /// control.
    static func footer(controlledByUser: Bool, width: CGFloat, in environment: TextEnvironment?) -> ChatRowPlan {
        guard controlledByUser else {
            return ChatRowPlan(id: footerId, size: ChatFooterLayout(width: width, warning: nil).size, items: [])
        }
        let text = MeasuredText(ChatTextStyles.chatFooterWarning.string(Strings.Chat.controlledByTerminal, color: Palette.boxWarningText, in: environment))
        let layout = ChatFooterLayout(width: width, warning: text.measurable)
        var items: [ChatDrawItem] = []
        if let box = layout.warning, let icon = layout.icon, let label = layout.label {
            items.append(.box(ChatBox(frame: box, fill: Palette.boxWarningBackground, radius: ChatFooterLayout.Metrics.warningRadius)))
            items.append(.icon(.ionicons("information-circle"), size: ChatFooterLayout.Metrics.iconSize, frame: icon, tint: Palette.boxWarningText))
            items.append(.text(text.layout(for: label), label))
        }
        return ChatRowPlan(id: footerId, size: layout.size, items: items, accessibilityLabel: Strings.Chat.controlledByTerminal)
    }

    static let footerId = "chat-footer"

    // MARK: User messages

    /// The status of a user's message at `now` (ms): sent, waiting on the
    /// agent or the outbox, or refused.
    static func userStatus(_ message: UserTextMessage, delivery: OutboxDelivery?, now: Int64) -> UserMessageStatus {
        let failure = message.sendError ?? { if case .failed(let reason) = delivery { return reason } else { return nil } }()
        return UserMessageStatus(
            pending: message.pending, undelivered: delivery != nil, queuedWhileBusy: message.meta?.queuedWhileBusy == true,
            createdAt: message.createdAt, failure: failure, now: now
        )
    }

    /// The mark on the person's own message, nil on another's: the clock
    /// while it is in this device's outbox, one check once the server has
    /// it, two once the agent took it in (its receipt, or with no receipts
    /// its answer after it).
    static func outgoing(_ message: UserTextMessage, delivery: OutboxDelivery?, receipts: Bool, answered: Bool) -> MessageDelivery? {
        guard message.author == nil || message.author?.owner == true else { return nil }
        if message.sendError != nil { return .failed }
        switch delivery {
        case .failed: return .failed
        case .queued, .sending: return .sending
        case nil: break
        }
        if message.pending || !receipts && !answered { return .received }
        return .accepted
    }

    static func userText(
        _ message: UserTextMessage, delivery: OutboxDelivery?, status messageStatus: UserMessageStatus, outgoing: MessageDelivery? = nil, time shownAt: Int64? = nil, diagrams: ChatMermaidHeights,
        width: CGFloat, style: ChatRowStyle
    ) -> ChatRowPlan {
        let palette = bubblePalette(style.bubble)
        let text = style.text
        let environment = text.environment
        let author = message.author.flatMap { $0.owner == true ? nil : $0 }
        let authorText = author.map { MeasuredText(ChatTextStyles.userAuthor.string($0.name, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1) }

        let parsed = LocalCommandMessage(message.displayText ?? message.text)
        var markdown: MarkdownPiece?
        var chipText: MeasuredText?
        var sentText: MeasuredText?
        let content: UserMessageLayout.Content
        let copyText: String
        switch parsed {
        case .goalRun(let goal):
            let piece = MarkdownPiece(goal, color: Palette.userMessageText, selectable: false, diagrams: diagrams, syntax: style.render.codeSyntax, in: environment)
            sentText = MeasuredText(ChatTextStyles.goalSent.string(text.words.sentAsGoal, color: Palette.textSecondary, in: environment))
            content = .goal(piece.blocks, sentLabel: sentText!.measurable)
            markdown = piece
            copyText = goal
        case .commandRun(let name, let arguments):
            chipText = MeasuredText(ChatTextStyles.commandChip.string("/\(name)", color: Palette.userMessageText, in: environment), maxLines: 1)
            let piece = arguments.map { MarkdownPiece($0, color: Palette.userMessageText, selectable: false, diagrams: diagrams, syntax: style.render.codeSyntax, in: environment) }
            content = .command(chip: chipText!.measurable, arguments: piece?.blocks)
            markdown = piece
            copyText = arguments.map { "/\(name) \($0)" } ?? "/\(name)"
        case .text(let markdownText):
            let piece = MarkdownPiece(markdownText, color: Palette.userMessageText, selectable: false, diagrams: diagrams, syntax: style.render.codeSyntax, in: environment)
            content = .text(piece.blocks)
            markdown = piece
            copyText = markdownText
        case .caveat, .goalConfirmation:
            return ChatRowPlan(id: message.id, size: CGSize(width: width, height: 0), items: [])
        }

        let time = outgoing.flatMap { _ in MessageTime.text(Double(shownAt ?? message.createdAt), ink: Palette.deliveryInk, in: environment) }
        let deliveryStatus = outgoing.map { _ in MessageTime.status(time, in: environment) }
        let trailing: Measurable? = if case .text = content { markdown?.trailing } else { nil }
        let layout = UserMessageLayout(.init(
            width: width, maxContentWidth: style.maxContentWidth, author: authorText?.measurable, content: content,
            delivery: deliveryStatus, trailing: trailing, trailingLift: markdown?.trailingLift ?? 0
        ))
        var items: [ChatDrawItem] = []
        var hits: [ChatHit] = []
        if let frame = layout.author, let authorText { items.append(.text(authorText.layout(for: frame), frame)) }
        if let bubble = layout.bubble {
            items.append(.box(ChatBox(frame: bubble, fill: palette.background, border: palette.border, borderWidth: 1, radius: UserMessageLayout.Metrics.bubbleRadius)))
        }
        // LongPressCopyable wraps the bubble and whatever sits under it (a
        // command's chip, a goal's "Sent as goal").
        let copyTarget = [layout.bubble, layout.chip, layout.goalIcon, layout.goalLabel].compactMap { $0 }.reduce(CGRect.null) { $0.union($1) }
        if !copyTarget.isNull {
            hits.append(ChatHit(frame: copyTarget, action: .copyMenu(copyText), hold: true))
        }
        var firstText: CGRect?
        var selectable: [ChatSelectable.Text] = []
        if let placed = layout.markdown, let markdown {
            let drawn = markdown.draw(placed, origin: layout.markdownOrigin)
            items += drawn.items
            hits = drawn.hits + hits
            firstText = drawn.items.lazy.compactMap { if case .text(_, let frame) = $0 { frame } else { nil } }.first
            selectable = drawn.texts
        }
        if let chip = layout.chip, let label = layout.chipLabel, let chipText {
            items.append(.box(ChatBox(frame: chip, fill: palette.background, border: palette.border, borderWidth: UserMessageLayout.Metrics.chipBorder, radius: UserMessageLayout.Metrics.chipRadius)))
            items.append(.text(chipText.layout(for: label), label))
        }
        if let icon = layout.goalIcon, let label = layout.goalLabel, let sentText {
            items.append(.icon(.ionicons("locate-outline"), size: UserMessageLayout.Metrics.goalIconSize, frame: icon, tint: Palette.textSecondary))
            items.append(.text(sentText.layout(for: label), label))
        }

        if let outgoing, let box = layout.delivery, let deliveryStatus {
            let placed = ChatDeliveryMark.items(deliveryStatus, box: box, time: time, state: outgoing, tint: Palette.deliveryInk, message: message.id)
            items += placed.items
            if outgoing == .failed, case .failed = delivery, let localId = message.localId {
                hits.insert(ChatHit(frame: placed.mark.insetBy(dx: -8, dy: -8), action: .retry(localId: localId)), at: 0)
            }
        }

        // The status line is always there at one line's height, so a row
        // never changes height when a message settles. Its height is RN's
        // fixed 14 at every text size (`pendingStatusText`), so a larger
        // size's text is cut at it. On the person's own message the clock
        // says it is on its way.
        let status: String
        var failed = false
        switch messageStatus.line {
        case .none: status = ""
        case .sending: status = outgoing == nil ? text.words.sending : String()
        case .sendsAfterThisTurn: status = text.words.sendsAfterThisTurn
        case .failed(let reason):
            status = text.words.sendFailed(reason)
            failed = true
        }
        if !status.isEmpty {
            let color = failed ? Palette.statusError : Palette.textSecondary
            let line = ChatTextLayout(
                ChatTextStyles.pendingStatus.string(status, color: color, alignment: layout.alignsLeft ? .left : .right, lineBreakMode: .byTruncatingTail, in: environment),
                width: layout.status.width, maxLines: 1
            )
            items.append(.text(line, layout.status))
            if case .failed = delivery, let localId = message.localId {
                hits.insert(ChatHit(frame: layout.status, action: .retry(localId: localId)), at: 0)
            }
        }
        // Another's message the agent hasn't read yet is dimmed once its
        // status shows; a refused one is not, nor one with its own mark.
        return ChatRowPlan(
            id: message.id, size: layout.size, items: items, hits: hits,
            alpha: messageStatus.dimmed && outgoing == nil ? UserMessageLayout.Metrics.pendingOpacity : 1,
            accessibilityLabel: [author?.name, copyText, status.isEmpty ? nil : status].compactMap { $0 }.joined(separator: ", "),
            flight: outgoing == nil || layout.chip != nil || layout.goalLabel != nil ? nil : layout.bubble.map {
                ChatRowFlight(
                    bubble: ChatBox(frame: $0, fill: palette.background, border: palette.border, borderWidth: 1, radius: UserMessageLayout.Metrics.bubbleRadius),
                    text: firstText, status: layout.delivery
                )
            },
            mine: outgoing != nil,
            selection: copyTarget.isNull || selectable.isEmpty ? nil : ChatSelectable(texts: selectable, whole: copyText, frame: copyTarget, card: false)
        )
    }

    static func bubblePalette(_ color: BubbleColor) -> BubblePalette {
        let index = BubbleColor.allCases.firstIndex(of: color) ?? 0
        return BubblePalette.all.indices.contains(index) ? BubblePalette.all[index] : .gray
    }

    // MARK: Agent rows

    /// MessageView's agent text: the markdown, then the copy button, which
    /// shows a tick for a moment after copying.
    static func agentText(_ message: AgentTextMessage, copied: Bool, diagrams: ChatMermaidHeights, width: CGFloat, style: ChatRowStyle) -> ChatRowPlan {
        let markdown = MarkdownPiece(message.text, color: Palette.text, diagrams: diagrams, syntax: style.render.codeSyntax, in: style.text.environment, chatMath: .legacy)
        let layout = AgentTextLayout(width: width, maxContentWidth: style.maxContentWidth, blocks: markdown.blocks)
        let drawn = markdown.draw(layout.markdown, origin: layout.markdownOrigin)
        let slop = AgentTextLayout.Metrics.copyHitSlop
        let copyTarget = CGRect(
            x: layout.copyButton.minX - slop.left, y: layout.copyButton.minY - slop.top,
            width: layout.copyButton.width + slop.left + slop.right, height: layout.copyButton.height + slop.top + slop.bottom
        )
        return ChatRowPlan(
            id: message.id, size: layout.size,
            items: drawn.items + [.icon(.ionicons(copied ? "checkmark" : "copy-outline"), size: AgentTextLayout.Metrics.copyIconSize, frame: layout.copyIcon, tint: Palette.text)],
            hits: [ChatHit(frame: copyTarget, action: .copyMessage(id: message.id, text: message.text))] + drawn.hits,
            accessibilityLabel: message.text,
            revealable: true,
            selection: .covering(drawn.items, texts: drawn.texts, whole: message.text)
        )
    }

    static func agentEvent(_ message: AgentEventMessage, width: CGFloat, style: ChatRowStyle) -> ChatRowPlan {
        let words = style.text.words
        let label: String
        switch message.event {
        case .modeSwitch(let mode): label = words.switchedToMode(mode)
        case .message(let text): label = text
        case .limitReached(let endsAt):
            let formatter = DateFormatter()
            formatter.locale = AppLocalization.locale
            formatter.timeStyle = .short
            formatter.dateStyle = .none
            label = words.usageLimitUntil(formatter.string(from: Date(timeIntervalSince1970: TimeInterval(endsAt))))
        default: label = words.unknownEvent
        }
        return centredLine(message.id, label, style: ChatTextStyles.agentEvent, color: Palette.agentEventText, width: width, rowStyle: style)
    }

    static func unsupportedRow(_ message: UnsupportedMessage, width: CGFloat, style: ChatRowStyle) -> ChatRowPlan {
        centredLine(message.id, Strings.Chat.unsupported(message.kind), style: ChatTextStyles.unsupported, color: Palette.textSecondary, width: width, rowStyle: style)
    }

    static func centredLine(_ id: String, _ label: String, style textStyle: ChatTextStyle, color: ColorToken, width: CGFloat, rowStyle: ChatRowStyle) -> ChatRowPlan {
        let text = MeasuredText(textStyle.string(label, color: color, alignment: .center, in: rowStyle.text.environment))
        let layout = ChatEventLayout(width: width, maxContentWidth: rowStyle.maxContentWidth, label: text.measurable)
        return ChatRowPlan(id: id, size: layout.size, items: [.text(text.layout(for: layout.label), layout.label)], accessibilityLabel: label)
    }

    static func workHeader(_ id: String, group: ChatWorkGroup, placement: ChatListItem.Placement, expanded: Bool, width: CGFloat, style: ChatRowStyle) -> ChatRowPlan {
        let trailing = placement == .trailing
        let duration = (group.completedAt ?? group.startedAt) - group.startedAt
        let words = style.text.words
        let label = trailing ? words.hide : words.workedFor(ChatDisplay.formatWorkDuration(milliseconds: duration))
        let text = MeasuredText(ChatTextStyles.workGroup.string(label, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: style.text.environment), maxLines: 1)
        let layout = WorkGroupHeaderLayout(width: width, maxContentWidth: style.maxContentWidth, label: text.measurable)
        let chevron: Icon = trailing || expanded ? .ionicons("chevron-up") : .ionicons("chevron-forward")
        return ChatRowPlan(
            id: id, size: layout.size,
            items: [
                .text(text.layout(for: layout.label), layout.label),
                .icon(chevron, size: WorkGroupHeaderLayout.Metrics.chevronSize, frame: layout.chevron, tint: Palette.textSecondary),
            ],
            hits: [ChatHit(frame: layout.header, action: .toggleGroup(group.id))],
            accessibilityLabel: label
        )
    }
}

// MARK: Markdown

/// What a document's Markdown shows of its own files (an artifact's):
/// each picture by its address as written, and its size in points once
/// known. Every link answers a tap; the screen resolves it.
struct MarkdownDocument: Sendable {
    struct Picture: Equatable, Sendable {
        var media: ChatMedia
        var size: CGSize?
    }

    var pictures: [String: Picture]
}

/// A markdown text measured block by block: the blocks for a pure layout,
/// and once that layout has placed them, what to draw where.
struct MarkdownPiece {
    enum ChatMathParsing { case legacy, cluster }
    /// One placed block: its marks, its long-press targets, and the texts
    /// in it a lifted message lets a person select.
    struct Drawn {
        var items: [ChatDrawItem]
        var hits: [ChatHit]
        var texts: [ChatSelectable.Text] = []
    }

    typealias Drawer = (MarkdownLayout.Placed, CGPoint) -> Drawn

    let blocks: [MarkdownLayout.Block]
    /// The last line's width of the paragraph the markdown ends with; nil
    /// when it ends with any other block (`MeasuredText.trailing`).
    let trailing: Measurable?
    /// How far that paragraph's last line's glyphs sit up off its foot.
    let trailingLift: CGFloat
    private let drawers: [Drawer]

    static let bullets = ["•", "◦", "▪"]

    /// The marker at `depth`, whatever the parser said: off the planner's
    /// thread, one odd message must never trap the app.
    static func bullet(depth: Int) -> String {
        bullets[min(max(0, depth), bullets.count - 1)]
    }

    /// `selectable`: each paragraph, list item, code block and table cell
    /// answers a long press (MarkdownView's `selectable` Text). Off where
    /// the message copies as a whole instead (`externalCopyHandler`).
    /// `diagrams`: the row the markdown is in, and the heights its
    /// diagrams' pages reported. `syntax` colours its code blocks. The text
    /// is at `environment`'s size; the block margins, the code's padding,
    /// the tables' estimated columns, the images' and the diagrams' boxes
    /// keep theirs, as RN's do. `body` sets paragraphs and lists, `header`
    /// headings (V2 passes desktop's).
    /// `document`: the pictures and links of a document that has files of
    /// its own (an artifact); nil reads them as a conversation does. Only
    /// a document's opening frontmatter is read as YAML.
    /// `links`: what the conversation's Happy links read as, and `server`
    /// the server it is on (`ChatLinks.kind`); without them only web
    /// addresses and settings and file links are links, and no button opens.
    /// A busy link's band is mixed toward `ground`, what the text sits on.
    /// `copied`: what Select Text shows and copies, the message exactly as
    /// written where `markdown` is what it reads as.
    /// `copies`: its code blocks and outermost quotes have copy buttons.
    init(
        _ markdown: String, color: ColorToken, selectable: Bool = true, diagrams: ChatMermaidHeights, syntax: CodeSyntaxService, in environment: TextEnvironment?,
        body: ChatTextStyle = ChatTextStyles.markdownText, header: (Int) -> ChatTextStyle = ChatTextStyles.markdownHeader,
        document: MarkdownDocument? = nil, links: References? = nil, server: String? = nil, ground: ColorToken = Palette.surface, copied: String? = nil,
        chatMath: ChatMathParsing? = nil, copies: ChatBlockCopies? = nil
    ) {
        let copied = copied ?? markdown
        var copyIndex = 0

        /// The next copy button's id, for a block at `depth`.
        func copy(depth: Int) -> ChatBlockCopies.Button? {
            guard depth == 0, let copies else { return nil }
            defer { copyIndex += 1 }
            return copies.button(copyIndex)
        }

        func opens(_ url: String) -> Bool {
            links.map { ChatLinks.opens(url, references: $0, server: server) } ?? false
        }

        func string(_ spans: [MarkdownSpan], style: ChatTextStyle, displayMath: Bool = false) -> NSAttributedString {
            ChatSpans.string(spans, style: style, color: color, in: environment, everyLink: document != nil, links: links, displayMath: displayMath)
        }

        func hold(_ frame: CGRect, _ paragraph: String) -> [ChatHit] {
            selectable ? [ChatHit(frame: frame, action: .markdownSelectable(paragraph: paragraph, markdown: copied), hold: true)] : []
        }

        func text(_ measured: MeasuredText) -> Drawer {
            { placed, origin in
                let frame = placed.frame.offsetBy(dx: origin.x, dy: origin.y)
                let layout = measured.layout(for: placed.frame)
                let items: [ChatDrawItem] = [.text(layout, frame)] + ChatSheen.items(layout, frame: frame, ground: ground)
                return Drawn(items: items, hits: hold(frame, measured.string.chatPlainText), texts: [.init(layout: layout, frame: frame)])
            }
        }

        var diagramIndex = 0
        var paragraph: MeasuredText?
        let parsed = chatMath.map { ChatMarkdown.parse(markdown, joiningSoftBreaks: $0 == .cluster) }
            ?? LegacyMarkdown.parse(markdown, frontmatter: document != nil)

        // `depth`: how many quotes the blocks are in.
        func build(_ parsed: [MarkdownBlock], depth: Int) -> (blocks: [MarkdownLayout.Block], drawers: [Drawer]) {
            var blocks: [MarkdownLayout.Block] = []
            var drawers: [Drawer] = []
            for block in parsed {
                paragraph = nil
                switch block {
                case .text(let spans):
                    let display = spans.count == 1 && spans[0].math?.display == true && spans[0].styles.isEmpty && spans[0].url == nil
                    let measured = MeasuredText(string(spans, style: body, displayMath: display))
                    blocks.append(.text(measured.measurable))
                    drawers.append(text(measured))
                    paragraph = measured

                case .header(let level, let spans):
                    let measured = MeasuredText(string(spans, style: header(level)))
                    blocks.append(.header(level: level, measured.measurable))
                    drawers.append(text(measured))

                case .horizontalRule:
                    blocks.append(.rule)
                    drawers.append { placed, origin in
                        Drawn(items: [.box(ChatBox(frame: placed.frame.offsetBy(dx: origin.x, dy: origin.y), fill: Palette.legacyDivider))], hits: [])
                    }

                case .list(let items):
                    let rows = items.map { item in
                        (MeasuredText(body.string(Self.bullet(depth: item.depth), color: color, in: environment)),
                         MeasuredText(string(item.spans, style: body)), item.depth)
                    }
                    blocks.append(.list(rows.map { .init(depth: $0.2, marker: $0.0.measurable, text: $0.1.measurable) }))
                    drawers.append(Self.listDrawer(rows.map { ($0.0, $0.1, Self.copiedMarker("-", depth: $0.2)) }, ground: ground, hold: hold))

                case .numberedList(let items):
                    let rows = items.map { item in
                        (MeasuredText(body.string("\(item.number).", color: color, in: environment)),
                         MeasuredText(string(item.spans, style: body)), item.depth, item.number)
                    }
                    blocks.append(.list(rows.map { .init(depth: $0.2, marker: $0.0.measurable, text: $0.1.measurable) }))
                    drawers.append(Self.listDrawer(rows.map { ($0.0, $0.1, Self.copiedMarker("\($0.3).", depth: $0.2)) }, ground: ground, hold: hold))

                case .codeBlock(let language, let content):
                    Self.code(language: language, content: content, syntax: syntax, environment: environment, copy: copy(depth: depth), blocks: &blocks, drawers: &drawers, hold: hold)

                case .quote(let inner, let text):
                    let button = copy(depth: depth)
                    let quoted = build(inner, depth: depth + 1)
                    paragraph = nil
                    blocks.append(.quote(quoted.blocks, copies: button != nil))
                    drawers.append { placed, origin in
                        guard case .quote(let quote) = placed else { return Drawn(items: [], hits: []) }
                        let frame = quote.frame.offsetBy(dx: origin.x, dy: origin.y)
                        var items: [ChatDrawItem] = [.box(ChatBox(frame: quote.bar.offsetBy(dx: frame.minX, dy: frame.minY), fill: Palette.legacyDivider, radius: MarkdownLayout.Metrics.quoteBar / 2))]
                        var hits: [ChatHit] = []
                        var texts: [ChatSelectable.Text] = []
                        let inside = CGPoint(x: frame.minX + quote.origin.x, y: frame.minY + quote.origin.y)
                        for (placed, drawer) in zip(quote.content.blocks, quoted.drawers) {
                            let drawn = drawer(placed, inside)
                            items += drawn.items
                            hits += drawn.hits
                            texts += drawn.texts
                        }
                        if let button, let copy = quote.copy, let glyph = quote.glyph {
                            items += button.draw(glyph.offsetBy(dx: frame.minX, dy: frame.minY))
                            hits.insert(button.hit(copy.offsetBy(dx: frame.minX, dy: frame.minY), text: text), at: 0)
                        }
                        return Drawn(items: items, hits: hits, texts: texts)
                    }

                case .mermaid(let content):
                    // MermaidRenderer: the diagram drawn by mermaid in a web page,
                    // as tall as the page last said, from 200 up to 600.
                    let diagram = ChatMermaid(row: diagrams.row, index: diagramIndex, content: content)
                    blocks.append(.mermaid(reported: diagrams.heights[diagramIndex]))
                    diagramIndex += 1
                    drawers.append { placed, origin in
                        Drawn(items: [.mermaid(diagram, frame: placed.frame.offsetBy(dx: origin.x, dy: origin.y))], hits: [])
                    }

                case .options(let options):
                    let labels = options.map { MeasuredText(ChatTextStyles.option.string($0, color: color, in: environment)) }
                    blocks.append(.options(labels.map(\.measurable)))
                    drawers.append { placed, origin in
                        guard case .options(_, let buttons, let frames) = placed else { return Drawn(items: [], hits: []) }
                        var items: [ChatDrawItem] = []
                        var hits: [ChatHit] = []
                        for (index, button) in buttons.enumerated() where index < labels.count {
                            let frame = button.offsetBy(dx: origin.x, dy: origin.y)
                            items.append(.box(ChatBox(frame: frame, fill: Palette.surfaceHighest, radius: MarkdownLayout.Metrics.optionRadius)))
                            items.append(.text(labels[index].layout(for: frames[index]), frames[index].offsetBy(dx: origin.x, dy: origin.y)))
                            hits.append(ChatHit(frame: frame, action: .option(options[index])))
                        }
                        return Drawn(items: items, hits: hits)
                    }

                case .buttons(let spans):
                    // Stacked full-width RoundButtons; one whose link opens
                    // nothing here is its words, a paragraph of its own.
                    var shown: [(url: String, label: MeasuredText)] = []
                    func words() {
                        guard !shown.isEmpty else { return }
                        let links = shown
                        shown = []
                        blocks.append(.buttons(links.map(\.label.measurable)))
                        drawers.append { placed, origin in
                            guard case .buttons(_, let buttons, let frames) = placed else { return Drawn(items: [], hits: []) }
                            var items: [ChatDrawItem] = []
                            var hits: [ChatHit] = []
                            for (index, button) in buttons.enumerated() where index < links.count {
                                let frame = button.offsetBy(dx: origin.x, dy: origin.y)
                                items.append(.box(ChatBox(frame: frame, fill: Palette.roundButtonFill, radius: frame.height / 2)))
                                items.append(.text(links[index].label.layout(for: frames[index]), frames[index].offsetBy(dx: origin.x, dy: origin.y)))
                                hits.append(ChatHit(frame: frame, action: .linkButton(url: links[index].url, label: links[index].label.string.string)))
                            }
                            return Drawn(items: items, hits: hits)
                        }
                    }
                    for span in spans {
                        if let url = span.url, opens(url) {
                            shown.append((url, MeasuredText(ChatTextStyles.linkButton.string(span.text, color: Palette.roundButtonText, in: environment), maxLines: 1)))
                            continue
                        }
                        words()
                        let measured = MeasuredText(ChatSpans.string([MarkdownSpan(text: span.text)], style: body, color: color, in: environment))
                        blocks.append(.text(measured.measurable))
                        drawers.append(text(measured))
                    }
                    words()

                case .table(let headers, let rows):
                    let all = [headers] + rows
                    let measured = all.enumerated().map { rowIndex, row in
                        row.map { MeasuredText(string($0, style: rowIndex == 0 ? ChatTextStyles.tableHeader : ChatTextStyles.tableCell)) }
                    }
                    let lengths = all.map { row in row.map { $0.reduce(0) { $0 + $1.text.utf16.count } } }
                    blocks.append(.table(.init(columnWidths: MarkdownLayout.columnWidths(lengths: lengths), rows: measured.map { $0.map(\.measurable) })))
                    drawers.append { placed, origin in
                        guard case .table(let table) = placed else { return Drawn(items: [], hits: []) }
                        let frame = table.frame.offsetBy(dx: origin.x, dy: origin.y)
                        let scroll = table.scroll.offsetBy(dx: frame.minX, dy: frame.minY)
                        // Cells copy as tab-separated lines.
                        var texts: [ChatSelectable.Text] = []
                        // The border stays put; the grid inside scrolls sideways,
                        // clipped to the border's rounded inside (overflow: hidden).
                        var grid: [ChatDrawItem] = []
                        if let header = table.rows.first {
                            grid.append(.box(ChatBox(frame: header, fill: Palette.surfaceHigh)))
                        }
                        for separator in table.separators {
                            grid.append(.box(ChatBox(frame: separator, fill: Palette.legacyDivider)))
                        }
                        var hits: [ChatHit] = []
                        for (rowIndex, cells) in table.cells.enumerated() where rowIndex < measured.count {
                            for (column, cell) in cells.enumerated() where column < measured[rowIndex].count {
                                let layout = measured[rowIndex][column].layout(for: cell)
                                grid.append(.text(layout, cell))
                                hits += hold(cell, measured[rowIndex][column].string.chatPlainText)
                                let joiner = texts.isEmpty ? "\n\n" : column == 0 ? "\n" : "\t"
                                texts.append(.init(layout: layout, frame: cell.offsetBy(dx: scroll.minX, dy: scroll.minY), joiner: joiner, clip: scroll))
                            }
                        }
                        let content = ChatRowPlan(id: "table", size: table.contentSize, items: grid, hits: hits)
                        return Drawn(items: [
                            .box(ChatBox(frame: frame, border: Palette.legacyDivider, borderWidth: MarkdownLayout.Metrics.tableBorder, radius: MarkdownLayout.Metrics.tableRadius)),
                            .scroller(
                                content, frame: scroll,
                                radius: MarkdownLayout.Metrics.tableRadius - MarkdownLayout.Metrics.tableBorder
                            ),
                        ], hits: [], texts: texts)
                    }

                case .image(let alt, let url) where document != nil:
                    // A document's own picture: in its own shape, loaded by the
                    // screen's media source, and opened in the viewer on a tap.
                    let caption = alt.isEmpty ? nil : MeasuredText(ChatTextStyles.imageCaption.string(alt, color: Palette.textSecondary, in: environment))
                    let picture = document?.pictures[url]
                    blocks.append(.picture(caption: caption?.measurable, size: picture?.size))
                    drawers.append { placed, origin in
                        guard case .image(let frame, let box, let captionFrame) = placed else { return Drawn(items: [], hits: []) }
                        let shifted = frame.offsetBy(dx: origin.x, dy: origin.y)
                        let pictureFrame = box.offsetBy(dx: shifted.minX, dy: shifted.minY)
                        var items: [ChatDrawItem] = []
                        var hits: [ChatHit] = []
                        if let picture {
                            items.append(.media(picture.media, frame: pictureFrame))
                            hits.append(ChatHit(frame: pictureFrame, action: .openMedia(picture.media.key)))
                        } else {
                            // Nothing here can load it: the box alone, as a picture that failed.
                            items.append(.box(ChatBox(frame: pictureFrame, fill: Palette.surfacePressed, border: Palette.divider, borderWidth: 1, radius: ChatMediaView.radius)))
                        }
                        if let caption, let captionFrame {
                            items.append(.text(caption.layout(for: captionFrame), captionFrame.offsetBy(dx: shifted.minX, dy: shifted.minY)))
                        }
                        return Drawn(items: items, hits: hits)
                    }

                case .image(let alt, let url):
                    let caption = alt.isEmpty ? nil : MeasuredText(ChatTextStyles.imageCaption.string(alt, color: Palette.textSecondary, in: environment))
                    let source = URL(string: url)
                    blocks.append(.image(caption: caption?.measurable))
                    drawers.append { placed, origin in
                        guard case .image(let frame, let picture, let captionFrame) = placed else { return Drawn(items: [], hits: []) }
                        let shifted = frame.offsetBy(dx: origin.x, dy: origin.y)
                        let pictureFrame = picture.offsetBy(dx: shifted.minX, dy: shifted.minY)
                        var items: [ChatDrawItem] = [.box(ChatBox(frame: pictureFrame, fill: Palette.surfaceHighest, radius: MarkdownLayout.Metrics.imageRadius))]
                        // `accessibilityLabel={alt || 'Markdown image'}`.
                        if let source { items.append(.webImage(source, frame: pictureFrame, label: alt.isEmpty ? L.native_chat_imageLabel : alt)) }
                        if let caption, let captionFrame {
                            items.append(.text(caption.layout(for: captionFrame), captionFrame.offsetBy(dx: shifted.minX, dy: shifted.minY)))
                        }
                        return Drawn(items: items, hits: [])
                    }
                }
            }
            return (blocks, drawers)
        }

        let built = build(parsed, depth: 0)
        self.blocks = built.blocks
        self.drawers = built.drawers
        trailing = paragraph?.trailing
        trailingLift = paragraph?.lift ?? 0
    }

    func draw(_ layout: MarkdownLayout, origin: CGPoint) -> (items: [ChatDrawItem], hits: [ChatHit], texts: [ChatSelectable.Text]) {
        var items: [ChatDrawItem] = []
        var hits: [ChatHit] = []
        var texts: [ChatSelectable.Text] = []
        for (placed, drawer) in zip(layout.blocks, drawers) {
            let drawn = drawer(placed, origin)
            items += drawn.items
            hits += drawn.hits
            texts += drawn.texts
        }
        return (items, hits, texts)
    }

    /// What a list item's marker copies as: markdown's own, indented two
    /// spaces a level, never the drawn bullet.
    static func copiedMarker(_ marker: String, depth: Int) -> String {
        String(repeating: "  ", count: max(0, depth)) + marker + " "
    }

    /// A list: the marker isn't selectable, the item's text is, and copies
    /// with its marker (`lead`), one item a line.
    private static func listDrawer(
        _ rows: [(marker: MeasuredText, text: MeasuredText, copied: String)], ground: ColorToken, hold: @escaping (CGRect, String) -> [ChatHit]
    ) -> Drawer {
        { placed, origin in
            guard case .list(_, let items) = placed else { return Drawn(items: [], hits: []) }
            var drawn: [ChatDrawItem] = []
            var hits: [ChatHit] = []
            var texts: [ChatSelectable.Text] = []
            for (index, item) in items.enumerated() where index < rows.count {
                let text = item.text.offsetBy(dx: origin.x, dy: origin.y)
                let layout = rows[index].text.layout(for: item.text)
                drawn.append(.text(rows[index].marker.layout(for: item.marker), item.marker.offsetBy(dx: origin.x, dy: origin.y)))
                drawn.append(.text(layout, text))
                drawn += ChatSheen.items(layout, frame: text, ground: ground)
                hits += hold(text, rows[index].text.string.chatPlainText)
                texts.append(.init(layout: layout, frame: text, lead: rows[index].copied, joiner: index == 0 ? "\n\n" : "\n"))
            }
            return Drawn(items: drawn, hits: hits, texts: texts)
        }
    }

    /// A code block, unwrapped like happy-app's: the language on top, the
    /// code scrolling sideways under it.
    private static func code(
        language: String?, content: String, syntax: CodeSyntaxService, environment: TextEnvironment?, copy button: ChatBlockCopies.Button?,
        blocks: inout [MarkdownLayout.Block], drawers: inout [Drawer], hold: @escaping (CGRect, String) -> [ChatHit]
    ) {
        let label = language.map { MeasuredText(ChatTextStyles.codeLanguage.string($0, color: Palette.textSecondary, in: environment), maxLines: 1) }
        let code = ChatTextLayout(unwrapped: ChatSyntax.string(content, language: language, service: syntax, in: environment))
        blocks.append(.code(language: label?.measurable, code: code.size, copies: button != nil))
        drawers.append { placed, origin in
            guard case .code(let placedCode) = placed else { return Drawn(items: [], hits: []) }
            let frame = placedCode.frame.offsetBy(dx: origin.x, dy: origin.y)
            var items: [ChatDrawItem] = [.box(ChatBox(frame: frame, fill: Palette.surfaceHighest, radius: MarkdownLayout.Metrics.codeRadius))]
            if let label, let languageFrame = placedCode.language {
                items.append(.text(label.layout(for: languageFrame), languageFrame.offsetBy(dx: frame.minX, dy: frame.minY)))
            }
            let strip = ChatRowPlan(id: "code", size: placedCode.contentSize, items: [.text(code, placedCode.text)])
            let scroll = placedCode.scroll.offsetBy(dx: frame.minX, dy: frame.minY)
            items.append(.scroller(strip, frame: scroll))
            // The code as written, its lines kept; the language isn't copied.
            let text = ChatSelectable.Text(layout: code, frame: placedCode.text.offsetBy(dx: scroll.minX, dy: scroll.minY), clip: scroll)
            var hits = hold(frame, content)
            if let button, let copy = placedCode.copy, let glyph = placedCode.glyph {
                // On the code's fill, over the code scrolled under it.
                let shown = copy.offsetBy(dx: frame.minX, dy: frame.minY)
                items.append(.box(ChatBox(frame: shown, fill: Palette.surfaceHighest, radius: MarkdownLayout.Metrics.copyInset)))
                items += button.draw(glyph.offsetBy(dx: frame.minX, dy: frame.minY))
                hits.insert(button.hit(shown, text: content), at: 0)
            }
            return Drawn(items: items, hits: hits, texts: [text])
        }
    }
}

/// The copy buttons of a message's code blocks and quotes: each copies its
/// block and shows the turn's check for a moment, as the turn's own does.
struct ChatBlockCopies: Sendable {
    /// What the buttons' ids start with (`button`).
    var id: String
    /// The id of the button copied a moment ago, if any.
    var copied: String?

    struct Button: Sendable {
        var id: String
        var copied: Bool

        /// The turn's glyph, in `glyph`.
        func draw(_ glyph: CGRect) -> [ChatDrawItem] {
            [.icon(.ionicons(copied ? "checkmark-outline" : "copy-outline"), size: MarkdownLayout.Metrics.copyGlyph, frame: glyph, tint: copied ? Palette.success : Palette.textSecondary)]
        }

        /// A finger's room around the button at `frame`.
        func hit(_ frame: CGRect, text: String) -> ChatHit {
            ChatHit(frame: frame.insetBy(dx: -10, dy: -10), action: .copyMessage(id: id, text: text))
        }
    }

    /// The `index`th button, in reading order.
    func button(_ index: Int) -> Button {
        let id = "\(id).\(index)"
        return Button(id: id, copied: copied == id)
    }

    /// Whether `copied` is one of message `item`'s buttons, or the message's own.
    static func belongs(_ copied: String, to item: String) -> Bool {
        copied == item || copied.hasPrefix(item + "#")
    }
}

/// SimpleSyntaxHighlighter over the shared tokenizer, in the file viewer's
/// colours (`FileSyntax`, its `getColors`), so the two cannot drift apart.
enum ChatSyntax {
    /// The block coloured from the account's `service`, or plain when it
    /// has no language, is past the limits, or isn't coloured yet (the row
    /// is drawn again once it is). Every weight of the mono face has the
    /// same advance, so plain and coloured take the same size. In an
    /// `environment`, at its text size.
    static func string(_ code: String, language: String?, service: CodeSyntaxService, in environment: TextEnvironment?) -> NSAttributedString {
        let style = ChatTextStyles.codeBlock
        let result = NSMutableAttributedString()
        let regular = style.font(in: environment)
        let bold = style.with(.plex(.monoSemiBold)).font(in: environment)
        let tokens: [SyntaxToken]
        if case .highlighted(let coloured) = service.tokens(code, language: language) {
            tokens = coloured
        } else {
            tokens = [SyntaxToken(code, .plain)]
        }
        for token in tokens {
            let attributes = style.attributes(color: UIColor(FileSyntax.color(token)), font: token.isBold ? bold : regular, in: environment)
            result.append(NSAttributedString(string: token.text, attributes: attributes))
        }
        return result
    }
}
#endif
