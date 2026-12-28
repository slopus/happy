import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Happy Messaging's own frames. A channel's transcript is the chat's
// (`MessageLayout.user`, another person's with an `Author`); these are
// what it has besides: its day and unread pills, its service lines, and
// an unread count on home's rows.

/// A pill across a channel's transcript: a day ("Today", "December 3")
/// over its first message, or "Unread messages" over the first the reader
/// hadn't read. Its words in the middle of the column, on a pill.
public struct SeparatorPillLayout: Equatable, Sendable {
    public var size: CGSize
    public var pill: CGRect
    public var label: CGRect

    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, label: CGSize) {
        typealias M = MessagingMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down)
        let pillWidth = min(columnWidth, label.width.rounded(.up) + 2 * M.pillPadding)
        size = CGSize(width: max(0, width), height: M.separatorRow)
        pill = CGRect(x: left + ((columnWidth - pillWidth) / 2).rounded(.down), y: (M.separatorRow - M.pillHeight) / 2, width: pillWidth, height: M.pillHeight)
        self.label = CGRect(x: pill.minX + M.pillPadding, y: pill.minY + ((M.pillHeight - label.height) / 2).rounded(.down),
                            width: max(0, pillWidth - 2 * M.pillPadding), height: label.height)
    }

    /// Where the day pill held at the top goes: `rest` (8 under the
    /// header), unless the next day's pill, its top at `next`, has come up
    /// to it, when it is pushed up ahead of that one.
    public static func stickyY(rest: CGFloat, next: CGFloat?) -> CGFloat {
        typealias M = MessagingMetrics
        guard let next else { return rest }
        return min(rest, next - M.stickyGap - M.pillHeight)
    }
}

/// A message the server posted ("Ann Lee joined the server."): its words
/// centred in the column, `serviceInset` in from its sides, with
/// `serviceVertical` over and under them and no bubble.
public struct ServiceLineLayout: Equatable, Sendable {
    public var size: CGSize
    public var label: CGRect

    /// The width the words wrap at.
    public static func textWidth(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        max(0, min(max(0, width), max(0, maxWidth)) - 2 * MessagingMetrics.serviceInset)
    }

    /// `label`: the words measured at `textWidth`.
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, label: CGSize) {
        typealias M = MessagingMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down)
        let labelWidth = min(Self.textWidth(width: width, maxWidth: maxWidth), label.width.rounded(.up))
        size = CGSize(width: max(0, width), height: label.height + 2 * M.serviceVertical)
        self.label = CGRect(x: left + ((columnWidth - labelWidth) / 2).rounded(.down), y: M.serviceVertical, width: labelWidth, height: label.height)
    }
}

/// An unread count on a home row: a capsule at the right of `lane`, on its
/// middle, the figures centred in it.
public struct MessagingBadgeLayout: Equatable, Sendable {
    public var capsule: CGRect
    public var text: CGRect

    /// The lane a count of `text`'s size takes: as wide as its capsule.
    public static func width(text: CGSize) -> CGFloat {
        max(MessagingMetrics.badgeHeight, text.width + 2 * MessagingMetrics.badgePadding)
    }

    public init(text: CGSize, lane: CGRect, scale: CGFloat = 1) {
        typealias M = MessagingMetrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let width = Self.width(text: text)
        capsule = CGRect(x: lane.maxX - width, y: pixel(lane.midY - M.badgeHeight / 2), width: width, height: M.badgeHeight)
        self.text = CGRect(x: pixel(capsule.midX - text.width / 2), y: pixel(capsule.midY - text.height / 2), width: text.width, height: text.height)
    }
}

/// Happy's message in a channel: what a member's @happy agent posted, in
/// another person's quieter bubble at the left (`MessageLayout.Bubbles.messaging`),
/// Happy's face beside the last of a run. Inside it, on the first of a
/// run, Happy's name and whom it is for, on one line; the quote of the
/// message it answers; then its runs as an agent's message has them
/// (`MessageLayout.Part`: Markdown, pictures, cards, Gen UI), 8 apart; and
/// the time at the foot's end, and, on an answer that ended its turn, how
/// the turn ended at the foot's start, on the time's line. A message of words alone is as wide as they
/// need; anything else takes the bubble's widest, the room the row leaves
/// it up to 480.
///
/// A person's forward of such a message is drawn the same, as theirs:
/// their name and face, or, the reader's `own`, at the right on the line
/// their bubbles end on, where it came from under the name.
public struct AgentReplyLayout: Equatable, Sendable {
    public var size: CGSize
    public var bubble: CGRect
    public var name: CGRect?
    /// Where a forwarded message came from.
    public var forwarded: CGRect?
    /// The quote, a tap on which goes to what it quotes.
    public var quote: ReplyQuoteLayout?
    public var parts: [MessageLayout.Placed]
    /// Its reactions, under its runs, the foot on their last line where it fits.
    public var reactions: BubbleReactionsLayout?
    public var time: CGRect
    /// "Completed in 12s", cut where it would reach the time.
    public var ended: CGRect?
    public var face: CGRect?
    /// Its bubbles, top to bottom: `bubble` alone, unless tables part it
    /// (`init(width:maxContentWidth:faces:tables:...)`).
    public var bubbles: [Bubble]

    /// One bubble of a message its tables part: whether it opens or closes
    /// the message, for its corners in the run.
    public struct Bubble: Equatable, Sendable {
        public var frame: CGRect
        public var opens = true
        public var closes = true
    }

    /// The narrowest screen an agent's conversation shows its agent's face
    /// on (the Chief of Staff's): under it (iPhone SE, mini) the lane's room
    /// is the words'. A tablet's or a split's column counts as its width.
    public static let faceWidth: CGFloat = 380

    /// The widest the bubble's runs are, in a row `width` wide.
    public static func inner(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool, own: Bool = false) -> CGFloat {
        max(0, maxBubble(width: width, maxContentWidth: maxContentWidth, faces: faces, own: own) - 2 * MessageLayout.Metrics.messagingPaddingH)
    }

    private static func maxBubble(width: CGFloat, maxContentWidth: CGFloat, faces: Bool, own: Bool) -> CGFloat {
        typealias M = MessageLayout.Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let edge = !own && faces ? M.faceInset + M.face + M.faceGap : M.faceInset
        return max(0, min(column.width - edge - M.messagingOpposite, M.messagingMaxWidth)).rounded(.down)
    }

    /// `name` is its one line's size, measured no wider than `inner`;
    /// `time` the time's, with its mark on the reader's `own`. `faces`: faces show in the channel
    /// (`MessagingRules.showsAuthors`), and `showsFace` beside this one.
    public init(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool, own: Bool = false, name: CGSize?, lead: MessageLead? = nil, parts: [MessageLayout.Part],
                reactions: [BubbleReactionsLayout.Label] = [], time: CGSize, ended: CGSize? = nil, showsFace: Bool, top: CGFloat, bottom: CGFloat) {
        typealias M = MessageLayout.Metrics
        typealias T = MessagingMetrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let inner = Self.inner(width: width, maxContentWidth: maxContentWidth, faces: faces, own: own)
        let named = name.map(Measurable.fixed)
        // The time, and before it how the turn ended.
        let footWidth = time.width + (ended.map { $0.width + (time.width > 0 ? M.messagingTimeGap : 0) } ?? 0)
        let chips = BubbleReactionsLayout(labels: reactions, available: inner)
        // On the chips' last line, both at its end.
        let footLine = chips.map { $0.lastLine + (footWidth > 0 ? M.messagingTimeGap + footWidth : 0) }
        let shares = footLine.map { footWidth == 0 || $0 <= inner } ?? false
        // Words alone: as wide as the widest of them, the name, the quote and the time.
        let wordsOnly = parts.allSatisfy { if case .markdown = $0 { true } else { false } }
        var content = inner
        if wordsOnly {
            var widest = max(shares ? footLine ?? 0 : footWidth, chips?.width ?? 0, MessageLead.Head.width(name: named, lead: lead, available: inner))
            for part in parts {
                if case .markdown(let blocks) = part { widest = max(widest, MarkdownLayout.naturalWidth(of: blocks, available: inner)) }
            }
            content = min(inner, widest.rounded(.up) + 1)
        }
        let padTop = M.messagingPaddingV - M.messagingLift
        let padBottom = M.messagingPaddingV + M.messagingLift
        let bubbleWidth = content + 2 * M.messagingPaddingH
        let left = own ? column.x + column.width - M.faceInset - bubbleWidth : column.x + (faces ? M.faceInset + M.face + M.faceGap : M.plainEdge)
        let x = left + M.messagingPaddingH
        var head = MessageLead.Head(name: named, lead: lead, width: content, padTop: padTop, nameTop: M.messagingNameTop, nameGap: M.messagingNameGap)
        var y = top + head.next
        head.offset(dx: x, dy: top)
        self.name = head.name
        forwarded = head.forwarded
        quote = head.quote
        var placed: [MessageLayout.Placed] = []
        for part in parts {
            if !placed.isEmpty { y += M.blockGap }
            switch part {
            case .markdown(let blocks):
                let markdown = MarkdownLayout(width: content, blocks: blocks, gap: M.blockGap)
                placed.append(.markdown(markdown, origin: CGPoint(x: x, y: y)))
                y += markdown.size.height
            case .quote(let blocks):
                let markdown = MarkdownLayout(width: max(0, content - M.quoteIndent), blocks: blocks, gap: M.blockGap)
                placed.append(.markdown(markdown, origin: CGPoint(x: x + M.quoteIndent, y: y)))
                y += markdown.size.height
            case .media(let items, let columns):
                let media = MediaLayout(width: content, items: items, columns: columns)
                placed.append(.media(media.frames.map { $0.offsetBy(dx: x, dy: y) }))
                y += media.size.height
            case .tree(let boxes):
                let tree = MediaTreeLayout(width: content, root: boxes)
                placed.append(.tree(tree, origin: CGPoint(x: x, y: y)))
                y += tree.size.height
            case .card, .file:
                placed.append(.card(CGRect(x: x, y: y, width: content, height: ResultCardLayout.height)))
                y += ResultCardLayout.height
            case .artifactCard:
                let height = ArtifactCardLayout.height(width: content)
                placed.append(.card(CGRect(x: x, y: y, width: content, height: height)))
                y += height
            case .page(let height):
                placed.append(.page(CGRect(x: x, y: y, width: content, height: height)))
                y += height
            case .proposal(let input):
                let proposal = SidebarProposalLayout(width: content, input: input)
                placed.append(.proposal(proposal, frame: CGRect(origin: CGPoint(x: x, y: y), size: proposal.size)))
                y += proposal.size.height
            case .sticker(let pixels):
                let size = StickerLayout.size(width: pixels.width, height: pixels.height, available: content)
                placed.append(.sticker(CGRect(origin: CGPoint(x: x, y: y), size: size)))
                y += size.height
            }
        }
        self.parts = placed
        if let chips {
            // Alone in the bubble (under a table), as far from its top as from its foot.
            y = placed.isEmpty && lead == nil && name == nil ? top + BubbleReactionsLayout.Metrics.inset : y + BubbleReactionsLayout.Metrics.above
            self.reactions = chips.offsetBy(dx: x, dy: y)
            y += chips.height
        } else {
            self.reactions = nil
        }
        let foot = max(time.height, ended?.height ?? 0)
        if shares {
            // Where the foot is in a bubble without chips: `padBottom` over the bubble's.
            y += BubbleReactionsLayout.Metrics.inset - padBottom - foot
        } else if chips != nil {
            y += BubbleReactionsLayout.Metrics.timeGap
        } else if !placed.isEmpty || lead != nil {
            y += T.agentTimeGap
        }
        let timeX = x + content - time.width
        self.time = CGRect(x: x + content - time.width, y: y + (foot - time.height) / 2, width: time.width, height: time.height)
        self.ended = ended.map { ended in
            let room = max(0, content - time.width - (time.width > 0 ? M.messagingTimeGap : 0))
            let width = min(ended.width, room)
            return CGRect(x: shares ? timeX - (time.width > 0 ? M.messagingTimeGap : 0) - width : x, y: y + (foot - ended.height) / 2, width: width, height: ended.height)
        }
        y += foot + padBottom
        bubble = CGRect(x: left, y: top, width: bubbleWidth, height: y - top)
        bubbles = [Bubble(frame: bubble)]
        var bottomEdge = bubble.maxY
        if faces, !own, showsFace {
            let face = CGRect(x: column.x + M.faceInset, y: max(top, bottomEdge - M.face), width: M.face, height: M.face)
            self.face = face
            bottomEdge = max(bottomEdge, face.maxY)
        } else {
            face = nil
        }
        size = CGSize(width: max(0, width), height: bottomEdge + bottom)
    }
}

extension AgentReplyLayout {
    /// Between a table's card and what is over or under it.
    public static let tableGap: CGFloat = 8

    /// An agent's message in its own conversation, each table in its words
    /// a card of its own (`MarkdownLayout.tableCard`) that parts the
    /// bubble: what is over it and under it stand in bubbles as wide as
    /// they need, and the foot in the last, alone there under a table that
    /// ends the message. A quoted table stays in its quote, and a message
    /// with no table is laid out as it is everywhere else. `name`, an
    /// automation's, is over the first bubble's words, alone there over a
    /// table that opens the message. What the message holds to look at (its
    /// pictures, recordings and files) parts the bubble the same way, on the
    /// wallpaper itself, as wide as a card (`AgentCardLayout.cardWidth`).
    public init(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool, name: CGSize? = nil, tables parts: [MessageLayout.Part],
                reactions: [BubbleReactionsLayout.Label] = [], time: CGSize, ended: CGSize? = nil, showsFace: Bool, top: CGFloat, bottom: CGFloat) {
        typealias M = MessageLayout.Metrics
        /// A bubble's parts, each with the message's part it is of; a table; or an attachment.
        enum Piece {
            case words([(part: Int, content: MessageLayout.Part)])
            case table(part: Int, MarkdownLayout.Table)
            case attachment(part: Int, MessageLayout.Part)
        }
        var pieces: [Piece] = []
        func add(_ part: Int, _ content: MessageLayout.Part) {
            if case .words(let held)? = pieces.last { pieces[pieces.count - 1] = .words(held + [(part, content)]) } else { pieces.append(.words([(part, content)])) }
        }
        var parted = false
        for (index, part) in parts.enumerated() {
            guard case .markdown(let blocks) = part else {
                switch part {
                case .media, .tree, .file:
                    pieces.append(.attachment(part: index, part))
                    parted = true
                default: add(index, part)
                }
                continue
            }
            var run: [MarkdownLayout.Block] = []
            for block in blocks {
                guard case .table(let table) = block else {
                    run.append(block)
                    continue
                }
                if !run.isEmpty { add(index, .markdown(run)) }
                run = []
                pieces.append(.table(part: index, table))
                parted = true
            }
            if !run.isEmpty || blocks.isEmpty { add(index, .markdown(run)) }
        }
        guard parted else {
            self.init(width: width, maxContentWidth: maxContentWidth, faces: faces, name: name, parts: parts, reactions: reactions, time: time, ended: ended, showsFace: showsFace, top: top, bottom: bottom)
            return
        }
        func isWords(_ piece: Piece?) -> Bool { if case .words? = piece { true } else { false } }
        if !isWords(pieces.first), name != nil { pieces.insert(.words([]), at: 0) }
        if !isWords(pieces.last), time.height > 0 || ended != nil || !reactions.isEmpty { pieces.append(.words([])) }
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let left = column.x + (faces ? M.faceInset + M.face + M.faceGap : M.plainEdge)
        // A part's blocks, in the message's order, wherever each landed.
        var markdown: [Int: [MarkdownLayout.Placed]] = [:]
        var placed: [Int: MessageLayout.Placed] = [:]
        var bubbles: [Bubble] = []
        var foot: AgentReplyLayout?
        var named: CGRect?
        var y = top
        for (index, piece) in pieces.enumerated() {
            if index > 0 { y += Self.tableGap }
            switch piece {
            case .table(let part, let table):
                let card = MarkdownLayout.tableCard(table, left: left, y: y, width: max(0, width), far: M.faceInset)
                markdown[part, default: []].append(.table(card))
                y += card.card?.height ?? card.frame.height
            case .attachment(let part, let content):
                let shown = AgentCardLayout.attachments(width: width, maxContentWidth: maxContentWidth, faces: faces, parts: [content])
                placed[part] = shown.parts[0].moved(dx: left - MessageLayout.Metrics.marginH, dy: y)
                y += shown.size.height
            case .words(let content):
                let last = index == pieces.count - 1
                let bubble = AgentReplyLayout(width: width, maxContentWidth: maxContentWidth, faces: faces, name: index == 0 ? name : nil, parts: content.map(\.content),
                                              reactions: last ? reactions : [], time: last ? time : .zero, ended: last ? ended : nil, showsFace: false, top: y, bottom: 0)
                for (part, at) in zip(content.map(\.part), bubble.parts) {
                    if case .markdown(let layout, let origin) = at, case .markdown = parts[part] {
                        markdown[part, default: []] += layout.blocks.map { $0.moved(dx: origin.x, dy: origin.y) }
                    } else {
                        placed[part] = at
                    }
                }
                // With no foot under it, a bubble keeps no room for one.
                let frame = CGRect(origin: bubble.bubble.origin, size: CGSize(width: bubble.bubble.width, height: bubble.bubble.height - (last || content.isEmpty ? 0 : MessagingMetrics.agentTimeGap)))
                bubbles.append(Bubble(frame: frame, opens: index == 0, closes: last))
                if index == 0 { named = bubble.name }
                if last { foot = bubble }
                y = frame.maxY
            }
        }
        let size = CGSize(width: max(0, width), height: y)
        self.init(width: width, maxContentWidth: maxContentWidth, faces: faces, name: nil, parts: [], time: .zero, showsFace: false, top: top, bottom: bottom)
        self.parts = parts.indices.map { placed[$0] ?? .markdown(MarkdownLayout(size: size, blocks: markdown[$0] ?? []), origin: .zero) }
        self.bubbles = bubbles
        self.name = named
        bubble = bubbles.last?.frame ?? CGRect(x: left, y: top, width: 0, height: 0)
        self.time = foot?.time ?? CGRect(x: left, y: y, width: 0, height: 0)
        self.ended = foot?.ended
        self.reactions = foot?.reactions
        face = faces && showsFace ? CGRect(x: column.x + M.faceInset, y: max(top, y - M.face), width: M.face, height: M.face) : nil
        self.size = CGSize(width: size.width, height: max(y, face?.maxY ?? 0) + bottom)
    }
}

/// A card of the agent's on the wallpaper, in no bubble (Always use
/// bubbles): a finished activity's, an artifact's, or what a call showed,
/// its pictures, recordings and files. It starts where the agent's bubbles do
/// and ends on the composer's edge, past where their words stop. `name`, an automation's, is over it
/// where it opens the run.
public struct AgentCardLayout: Equatable, Sendable {
    public var size: CGSize
    public var card: CGRect
    public var name: CGRect?
    public var face: CGRect?

    public static func cardWidth(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool) -> CGFloat {
        typealias M = MessageLayout.Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let edge = faces ? M.faceInset + M.face + M.faceGap : M.plainEdge
        return max(0, min(column.width - edge - M.faceInset, M.messagingMaxWidth)).rounded(.down)
    }

    /// `height`: the card's at `cardWidth`. `name`: measured no wider than
    /// that. `faces`: it stands after the face's lane, `showsFace` with the
    /// face beside its foot.
    public init(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool, name: CGSize? = nil, height: CGFloat, showsFace: Bool, top: CGFloat, bottom: CGFloat) {
        typealias M = MessageLayout.Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let left = column.x + (faces ? M.faceInset + M.face + M.faceGap : M.plainEdge)
        let cardWidth = Self.cardWidth(width: width, maxContentWidth: maxContentWidth, faces: faces)
        self.name = name.map { CGRect(x: left + M.messagingPaddingH, y: top, width: min($0.width, max(0, cardWidth - 2 * M.messagingPaddingH)), height: $0.height) }
        card = CGRect(x: left, y: self.name.map { $0.maxY + Self.nameGap } ?? top, width: cardWidth, height: height)
        let face = faces && showsFace ? CGRect(x: column.x + M.faceInset, y: max(top, card.maxY - M.face), width: M.face, height: M.face) : nil
        self.face = face
        size = CGSize(width: max(0, width), height: max(card.maxY, face?.maxY ?? 0) + bottom)
    }

    private static let nameGap: CGFloat = 4

    /// Its card as an agent message's part, for what draws those.
    public var message: MessageLayout {
        MessageLayout(size: size, parts: [.page(card)], bubble: nil, text: nil, pictures: [], status: nil)
    }

    /// What a message or a call holds to look at, one under another at
    /// `cardWidth`, planned as a row of its own whose left margin is
    /// `MessageLayout.Metrics.marginH`: `offset` moves it to the card.
    public static func attachments(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool, parts: [MessageLayout.Part]) -> MessageLayout {
        MessageLayout.agent(width: cardWidth(width: width, maxContentWidth: maxContentWidth, faces: faces) + 2 * MessageLayout.Metrics.marginH, parts: parts, top: 0, bottom: 0)
    }

    public var offset: CGPoint { CGPoint(x: card.minX - MessageLayout.Metrics.marginH, y: card.minY) }

    /// The same where the card is an artifact's (`ArtifactCardLayout`).
    public var artifactMessage: MessageLayout {
        MessageLayout(size: size, parts: [.card(card)], bubble: nil, text: nil, pictures: [], status: nil)
    }
}

/// The agent's work in a bubble of its own (Always use bubbles): a tool
/// call or a run of them, a turn's fold control, its thinking. It starts
/// where the agent's words' bubbles do and may be as wide as a card
/// (`AgentCardLayout.cardWidth`), so a running call's line has both of the
/// composer's edges; `words`, what the agent asks or can't say, stops where
/// its words' bubbles do. Its row is
/// planned as it is on the plain ground, at `rowWidth`, and moved by
/// `offset` so its text starts where the words of a bubble do.
public struct QuietBubbleLayout: Equatable, Sendable {
    public var size: CGSize
    public var bubble: CGRect
    public var face: CGRect?
    /// How far the row moves to stand in the bubble.
    public var offset: CGPoint

    /// The width to plan the row at: the widest bubble's inside between a
    /// row's own margins.
    public static func rowWidth(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool = false, words: Bool = false) -> CGFloat {
        inner(width: width, maxContentWidth: maxContentWidth, faces: faces, words: words) + 2 * MessageLayout.Metrics.marginH
    }

    private static func inner(width: CGFloat, maxContentWidth: CGFloat, faces: Bool, words: Bool) -> CGFloat {
        words ? AgentReplyLayout.inner(width: width, maxContentWidth: maxContentWidth, faces: faces)
            : max(0, AgentCardLayout.cardWidth(width: width, maxContentWidth: maxContentWidth, faces: faces) - 2 * MessageLayout.Metrics.messagingPaddingH)
    }

    /// `right`: where the row's marks end, in the row planned at
    /// `rowWidth`, which the bubble hugs; nil takes the widest. `height`:
    /// the row's. `foot`: more room under it, for a row with none. `faces`:
    /// it stands after the face's lane, `showsFace` with the face beside it.
    public init(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool = false, words: Bool = false, showsFace: Bool = false, right: CGFloat?, height: CGFloat, foot: CGFloat = 0, top: CGFloat, bottom: CGFloat) {
        typealias M = MessageLayout.Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let inner = Self.inner(width: width, maxContentWidth: maxContentWidth, faces: faces, words: words)
        let content = right.map { min(inner, max(0, ($0 - M.marginH).rounded(.up))) } ?? inner
        bubble = CGRect(x: column.x + (faces ? M.faceInset + M.face + M.faceGap : M.plainEdge), y: top, width: content + 2 * M.messagingPaddingH, height: height + foot)
        offset = CGPoint(x: bubble.minX + M.messagingPaddingH - M.marginH, y: top)
        face = faces && showsFace ? CGRect(x: column.x + M.faceInset, y: bubble.maxY - M.face, width: M.face, height: M.face) : nil
        size = CGSize(width: max(0, width), height: bubble.maxY + bottom)
    }
}

extension AgentReplyLayout {
    /// Its runs as an agent's message places them, for what draws those.
    public var message: MessageLayout {
        MessageLayout(size: size, parts: parts, bubble: bubble, text: nil, pictures: [], status: nil)
    }
}
