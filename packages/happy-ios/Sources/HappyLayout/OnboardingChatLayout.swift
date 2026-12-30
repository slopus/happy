import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Cloud's onboarding chat (CloudOnboardingChatViewController), full
/// screen on the gradient under the bar: the transcript scrolls in a
/// column (16 in from the safe area, at most 640), and under it the text
/// bar rides the keyboard. The same numbers as Desktop's and Android's:
///
///     bar
///     12 at least
///     (face) agent bubble   the face beside the first row of the agent's turn, on its first line
///      4                    the same run again: another message, what it attaches, its card
///            setup step     a card, the agent's too: the whole of its side of the column
///     12
///            options        what the agent offers: options, the looks, Complete
///     16                    a turn
///                user bubble  right
///     16
///     (face) typing
///     16
///     footer                the text bar's room
///     safe area or keyboard
///
/// Everything the agent says, shows or offers starts at one edge: the
/// column's, past the face and its gap where the chat has a face.
public enum OnboardingChatLayout {
    public enum Metrics {
        public static let side: CGFloat = 16
        public static let maxColumn: CGFloat = 640
        public static let bubbleFraction: CGFloat = 0.82
        /// The words inside a bubble.
        public static let padding = LayoutInsets(top: 10, left: 16, bottom: 10, right: 16)
        /// One line of a bubble's words (`TextStyles.onboardingChat`).
        public static let line: CGFloat = 22
        /// Between two paragraphs of a message.
        public static let paragraphGap: CGFloat = 8
        /// Every bubble's, card's and ground's corners, and those that join a neighbour of the same run.
        public static let radius: CGFloat = 20
        public static let joinedRadius: CGFloat = 6
        /// Between two rows of one run: a message, what it attaches, its card.
        public static let sameGap: CGFloat = 4
        /// Between a turn and the next.
        public static let turnGap: CGFloat = 16
        /// From the agent's last row to what it offers: options, the looks, Complete.
        public static let offerGap: CGFloat = 12
        /// The least over a batch, however tall, and under the bar.
        public static let top: CGFloat = 12
        /// Kept under the last row.
        public static let bottom: CGFloat = 16
        /// The typing indicator's bubble: one line tall (`typing(line:)`).
        public static let typingWidth: CGFloat = 64
        public static let dot: CGFloat = 8
        public static let dotGap: CGFloat = 6
        /// How far the dots hop.
        public static let dotHop: CGFloat = 4
        /// The footer's own room around what it holds.
        public static let footerPadding = LayoutInsets(top: 8, left: 0, bottom: 12, right: 0)
        /// The text bar: the field's height at one line, and the send button in it.
        public static let field: CGFloat = 48
        public static let send: CGFloat = 36
        public static let sendInset: CGFloat = 6
        /// The least a finger has around the send button.
        public static let sendTouch: CGFloat = 48
        /// The most lines the field grows to; more scroll in it.
        public static let fieldLines = 5
        /// The words in from the field's start, and clear of the send button.
        public static let fieldPadding: CGFloat = 18
        public static let fieldGap: CGFloat = 8
        /// Options wrap in left-aligned rows, under the agent's question (Steve, 2026-12-17).
        public static let optionGap: CGFloat = 8
        public static let optionHeight: CGFloat = 44
        public static let optionPadding: CGFloat = 18
        /// Over and under an option's words where they take more than one line.
        public static let optionPaddingVertical: CGFloat = 12
        /// The agent's face, beside the first row of each of its turns
        /// and centred on that row's first line, and the gap to the bubble.
        public static let face: CGFloat = 28
        public static let faceGap: CGFloat = 8
        /// Where the agent's latest batch is brought to, from the top of what
        /// is in sight: near the middle, easy to tap (Kirill, 2026-12-19).
        public static let anchor: CGFloat = 0.3
        /// A card at its widest: a setup step's, what a message attaches.
        public static let cardMax: CGFloat = 560
        /// Inside a card, and the grounds the looks and picture options lie on.
        public static let cardPadding: CGFloat = 16
        /// The theme picker: a look's swatch, its name under it, and the pill that picks it.
        public enum Theme {
            public static let swatch: CGFloat = 52
            public static let ring: CGFloat = 3
            public static let nameGap: CGFloat = 6
            public static let name: CGFloat = 20
            public static let pickGap: CGFloat = 12
            /// Over and under the looks, inside their ground.
            public static let padding: CGFloat = Metrics.cardPadding
        }
    }

    /// How everything in the chat moves: one curve, no overshoot, and one
    /// movement for each thing that happens.
    public enum Motion {
        /// `cubic-bezier(0.2, 0, 0, 1)`, for what moves or grows.
        public static let curve: (CGPoint, CGPoint) = (CGPoint(x: 0.2, y: 0), CGPoint(x: 0, y: 1))
        /// Rows making room, the dots growing into a message, a bubble or card arriving.
        public static let move: Double = 0.28
        /// The scroll to a new batch.
        public static let scroll: Double = 0.42
        /// Options, the field, Complete and the face: a fade, once the words have settled.
        public static let reveal: Double = 0.2
        /// Anything leaving: a fade where it is.
        public static let leave: Double = 0.14
        /// A card's state, the looks' ring, a press: a cross-fade.
        public static let change: Double = 0.2
        /// What a bubble or card grows from, out of its sender's bottom corner.
        public static let arrivingScale: CGFloat = 0.92
    }

    /// The typing indicator's bubble, as tall as a message of one line.
    public static func typing(line: CGFloat = Metrics.line) -> CGSize {
        CGSize(width: Metrics.typingWidth, height: ceil(line) + Metrics.padding.vertical)
    }

    /// The room the agent's side keeps for its face: none where the chat shows no face.
    public static func gutter(face: Bool) -> CGFloat { face ? Metrics.face + Metrics.faceGap : 0 }

    /// A setup step's card: the agent's side of the column, whatever it says.
    public static func cardWidth(column: CGFloat, gutter: CGFloat = 0) -> CGFloat {
        min(Metrics.cardMax, max(0, column - gutter))
    }

    /// One row of the transcript, measured.
    public enum Row: Equatable, Sendable {
        /// The agent's words, their size at `textWidth`.
        case agent(CGSize)
        /// The person's, their size at `textWidth`.
        case user(CGSize)
        case typing
        /// Something that didn't go through, with Try again: its block's size.
        case problem(CGSize)
        /// Complete: its pill's size.
        case complete(CGSize)
        /// A quiet line under the person's answer on its way (reconnecting).
        case note(CGSize)
        /// A setup step's card, or what a message attaches, under the agent's words: its own size.
        case card(CGSize)
        /// What the agent offers under its words, the options or the looks: the block's size.
        case offer(CGSize)

        var side: Int {
            switch self {
            case .agent, .typing, .card, .offer: 0
            case .user, .note: 1
            case .problem, .complete: 2
            }
        }

        /// A bubble or a card, whose corners join a neighbour's.
        var joins: Bool {
            switch self {
            case .agent, .user, .card, .typing: true
            case .problem, .complete, .note, .offer: false
            }
        }
    }

    public struct Placed: Equatable, Sendable {
        /// The bubble, or the row's own frame.
        public var frame: CGRect
        /// The words in a bubble; the frame for other rows.
        public var text: CGRect
        /// The corners on the sender's side that join the row before or after in the same run.
        public var joinsAbove = false
        public var joinsBelow = false
    }

    /// The column the transcript and footer share, in the view.
    public static func column(width: CGFloat, safeArea: LayoutInsets) -> CGRect {
        let sides = safeArea.sides(of: CGSize(width: width, height: 0))
        let inner = max(0, sides.width - 2 * Metrics.side)
        let w = min(inner, Metrics.maxColumn)
        return CGRect(x: (sides.minX + (sides.width - w) / 2).rounded(), y: 0, width: w, height: 0)
    }

    /// How wide a bubble's words may be in a column `column` wide.
    public static func textWidth(column: CGFloat) -> CGFloat {
        max(0, (column * Metrics.bubbleFraction).rounded(.down) - Metrics.padding.horizontal)
    }

    /// The transcript's rows in its content, and its whole height. It
    /// grows from the bottom (Steve, 2026-12-17): rows that don't fill
    /// `room`, the height in sight, sit at its foot, the last just over the
    /// footer, and the first rises as more come.
    /// `gutter`: the agent's side starts that far in, its face beside it (`faces`).
    /// `turns`: rows that begin a turn whatever is before them (the agent's
    /// words after a step's result, which is said by the step's card and is no row).
    /// `lead`: room over the first row (`lead(visible:)`).
    /// `line`: one line of the words as drawn, for the typing indicator.
    public static func transcript(_ rows: [Row], column: CGRect, room: CGFloat = 0, gutter: CGFloat = 0, turns: Set<Int> = [], lead: CGFloat = 0, line: CGFloat = Metrics.line) -> (rows: [Placed], height: CGFloat) {
        var y = Metrics.top + lead
        var placed: [Placed] = []
        var previous: Row?
        let p = Metrics.padding
        for (index, row) in rows.enumerated() {
            var joined = false
            defer { placed[index].joinsAbove = joined }
            if let previous {
                switch row {
                case .complete, .offer: y += Metrics.offerGap
                case .note: y += Metrics.sameGap
                default: y += previous.side == row.side && row.side != 2 && !turns.contains(index) ? Metrics.sameGap : Metrics.turnGap
                }
                // A bubble or card right after another of its run: the two corners between them join.
                if previous.joins, row.joins, previous.side == row.side, !turns.contains(index) {
                    placed[index - 1].joinsBelow = true
                    joined = true
                }
            }
            switch row {
            case .agent(let text), .user(let text):
                let size = CGSize(width: ceil(text.width) + p.horizontal, height: ceil(text.height) + p.vertical)
                let x = row.side == 0 ? column.minX + gutter : column.maxX - size.width
                let frame = CGRect(x: x, y: y, width: size.width, height: size.height)
                placed.append(Placed(frame: frame, text: CGRect(x: frame.minX + p.left, y: frame.minY + p.top, width: ceil(text.width), height: ceil(text.height))))
                y += size.height
            case .typing:
                let frame = CGRect(origin: CGPoint(x: column.minX + gutter, y: y), size: typing(line: line))
                placed.append(Placed(frame: frame, text: frame))
                y += frame.height
            case .card(let size), .offer(let size):
                let frame = CGRect(x: column.minX + gutter, y: y, width: min(size.width, max(0, column.width - gutter)), height: size.height)
                placed.append(Placed(frame: frame, text: frame))
                y += size.height
            case .note(let size):
                let frame = CGRect(x: column.maxX - min(column.width, size.width), y: y, width: min(column.width, size.width), height: size.height)
                placed.append(Placed(frame: frame, text: frame))
                y += size.height
            case .problem(let size), .complete(let size):
                // The agent's edge, as all it offers.
                let frame = CGRect(x: column.minX + gutter, y: y, width: min(max(0, column.width - gutter), size.width), height: size.height)
                placed.append(Placed(frame: frame, text: frame))
                y += size.height
            }
            previous = row
        }
        let height = y + Metrics.bottom
        let lift = max(0, room - height)
        guard lift > 0 else { return (placed, height) }
        return (placed.map { row in
            var row = row
            row.frame.origin.y += lift
            row.text.origin.y += lift
            return row
        }, room)
    }

    /// The agent's face for each of its turns: at the column's edge, beside
    /// the turn's first row and centred on its first line (`line` tall). It is placed by
    /// that first row alone, so nothing that comes after in the turn (a
    /// card, its result) moves it.
    public static func faces(_ rows: [Row], placed: [Placed], column: CGRect, turns: Set<Int> = [], line: CGFloat = Metrics.line) -> [CGRect] {
        let down = ((typing(line: line).height - Metrics.face) / 2).rounded()
        var faces: [CGRect] = []
        var previous: Row?
        for (index, (row, place)) in zip(rows, placed).enumerated() {
            if row.side == 0, previous?.side != 0 || turns.contains(index) {
                faces.append(CGRect(x: column.minX, y: place.frame.minY + down, width: Metrics.face, height: Metrics.face))
            }
            previous = row
        }
        return faces
    }

    /// The typing indicator's three dots in its bubble.
    public static func dots(in bubble: CGSize) -> [CGRect] {
        let d = Metrics.dot
        let total = 3 * d + 2 * Metrics.dotGap
        let x0 = ((bubble.width - total) / 2).rounded()
        let y = ((bubble.height - d) / 2).rounded()
        return (0..<3).map { CGRect(x: x0 + CGFloat($0) * (d + Metrics.dotGap), y: y, width: d, height: d) }
    }

    /// The text bar in the footer: the field across the column, the send
    /// button inside its end, on its last line. `field` is the field's
    /// height for what is typed (`Metrics.field` at least).
    public static func textBar(column: CGRect, field: CGFloat) -> (height: CGFloat, field: CGRect, send: CGRect) {
        let h = max(Metrics.field, field)
        let frame = CGRect(x: column.minX, y: Metrics.footerPadding.top, width: column.width, height: h)
        let s = Metrics.send
        let send = CGRect(x: frame.maxX - Metrics.sendInset - s, y: frame.maxY - Metrics.sendInset - s, width: s, height: s)
        return (Metrics.footerPadding.top + h + Metrics.footerPadding.bottom, frame, send)
    }

    /// The field's height with words `text` tall in it, a line of them
    /// `line`: one line in the field's own height, then as tall as the
    /// words up to `fieldLines`, where they scroll.
    public static func field(text: CGFloat, line: CGFloat = Metrics.line) -> CGFloat {
        let one = max(Metrics.field, ceil(line) + Metrics.padding.vertical)
        return one + max(0, min(ceil(text), ceil(line * CGFloat(Metrics.fieldLines))) - ceil(line))
    }

    /// Where the words go in the text bar's field: beside the send button.
    public static func typed(in field: CGRect, send: CGRect) -> CGRect {
        let x = field.minX + Metrics.fieldPadding
        return CGRect(x: x, y: field.minY, width: max(0, send.minX - Metrics.fieldGap - x), height: field.height)
    }

    /// How wide an option's words may be in a block `width` wide before they wrap inside it.
    public static func optionWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.optionPadding) }

    /// The options in the footer, each its label's width plus padding (as
    /// wide as the column at most) and as tall as its words need, in rows
    /// that wrap, left-aligned. `labels`: their sizes at `optionWidth`.
    public static func options(_ labels: [CGSize], column: CGRect) -> (height: CGFloat, frames: [CGRect]) {
        let widths = labels.map { min(column.width, ceil($0.width) + 2 * Metrics.optionPadding) }
        var rows: [[Int]] = []
        var used: CGFloat = 0
        for (index, w) in widths.enumerated() {
            if let last = rows.indices.last, used + Metrics.optionGap + w <= column.width {
                rows[last].append(index)
                used += Metrics.optionGap + w
            } else {
                rows.append([index])
                used = w
            }
        }
        // One line in the pill's own height; more grow it.
        let heights = labels.map { max(Metrics.optionHeight, ceil($0.height) + 2 * Metrics.optionPaddingVertical) }
        var frames = Array(repeating: CGRect.zero, count: widths.count)
        var y = Metrics.footerPadding.top
        for (r, row) in rows.enumerated() {
            if r > 0 { y += Metrics.optionGap }
            var x = column.minX
            for index in row {
                frames[index] = CGRect(x: x, y: y, width: widths[index], height: heights[index])
                x += widths[index] + Metrics.optionGap
            }
            y += row.map { heights[$0] }.max() ?? 0
        }
        return (rows.isEmpty ? 0 : y + Metrics.footerPadding.bottom, frames)
    }

    /// The options in the transcript, under the agent's words on its side
    /// (a block `width` wide from the bubbles' edge to the person's): each
    /// its label's width plus padding, in rows that wrap, left-aligned. The
    /// block's own frames, from its origin.
    public static func inlineOptions(_ labels: [CGSize], width: CGFloat) -> (size: CGSize, frames: [CGRect]) {
        let placed = options(labels, column: CGRect(x: 0, y: 0, width: width, height: 0))
        let top = Metrics.footerPadding.top
        let frames = placed.frames.map { $0.offsetBy(dx: 0, dy: -top) }
        return (CGSize(width: width, height: frames.map(\.maxY).max() ?? 0), frames)
    }

    /// The theme picker in the transcript, as the options are: the block's
    /// own frames from its origin, `width` wide.
    /// `pick`: the widest its pill's words are for any look, so it is one size whatever is tried.
    public static func inlineThemes(count: Int, width: CGFloat, pick label: CGFloat) -> (height: CGFloat, ground: CGRect, cells: [CGRect], swatches: [CGRect], names: [CGRect], pick: CGRect) {
        let placed = themes(count: count, column: CGRect(x: 0, y: 0, width: width, height: 0), pick: label)
        let up = { (r: CGRect) in r.offsetBy(dx: 0, dy: -Metrics.footerPadding.top) }
        let pick = up(placed.pick)
        return (pick.maxY, up(placed.ground), placed.cells.map(up), placed.swatches.map(up), placed.names.map(up), pick)
    }

    /// The row of `rows` that starts the agent's latest batch: the first of
    /// its words in its latest turn (after the person's, or after a step's
    /// result, `turns`). Its dots are no batch: they come into the room the
    /// last one kept, and the words they turn into are the batch. Where the
    /// transcript brings a batch to (`follow`). Nil before the agent's first words.
    public static func batch(_ rows: [Row], turns: Set<Int> = []) -> Int? {
        var start: Int?
        var opens = true
        for (index, row) in rows.enumerated() {
            if row.side != 0 || turns.contains(index) { opens = true }
            guard case .agent = row else { continue }
            if opens { start = index }
            opens = false
        }
        return start
    }

    /// The foot of what is to be in sight: the last row's, or, while the
    /// person's words are the last said and the agent's dots are still to
    /// come, the dots' under them. So an answer that has to move the chat
    /// on (the batch it answers was taller than the screen) moves it once.
    public static func foot(_ rows: [Row], placed: [Placed], line: CGFloat = Metrics.line) -> CGFloat {
        let last = placed.last?.frame.maxY ?? 0
        guard let mine = rows.lastIndex(where: { if case .user = $0 { true } else { false } }), !rows[(mine + 1)...].contains(where: { $0.side == 0 }) else { return last }
        return max(last, placed[mine].frame.maxY + Metrics.turnGap + typing(line: line).height)
    }

    /// How far the transcript reaches, and where it is scrolled to, as the
    /// chat goes on (Kirill, 2026-12-19). The agent's latest batch is
    /// brought to `anchor` of the way down what is in sight (`visible`, the
    /// room between the bar over it and the footer under it), so it is near
    /// the middle and easy to tap; the room under it that takes is added,
    /// and room once added is never taken away (`kept`), so nothing ever
    /// moves up because something went. The scroll only ever goes on, down
    /// the transcript, never back: to the new batch (`arrives`), and just far
    /// enough to show the last row's foot with 16 under it (`last`, given
    /// only when something came, grew or the room changed). While the batch is the
    /// last thing said (`answered` false) its top never goes closer than 12
    /// to the top of what is in sight: one taller than that shows its start.
    /// Answered, that no longer holds it: the answer and the dots come into
    /// room that is there, and where there is none the chat goes on once,
    /// with the answer, just far enough to show both (`foot`).
    /// Offsets are the scroll's own: `-top` shows the content's top.
    public static func follow(content: CGFloat, kept: CGFloat, batch: CGFloat?, arrives: Bool, last: CGFloat?, answered: Bool = false,
                              offset: CGFloat, frame: CGFloat, top: CGFloat, bottom: CGFloat) -> (height: CGFloat, offset: CGFloat) {
        let visible = max(0, frame - top - bottom)
        // What is in sight now stays reachable: the room under it never shrinks (the keyboard going).
        var height = max(kept, content, batch.map { $0 + (1 - Metrics.anchor) * visible } ?? 0, offset + frame - bottom)
        var reach = -top
        if let last { reach = max(reach, last + Metrics.bottom - (frame - bottom)) }
        if let batch {
            if arrives { reach = max(reach, batch - top - Metrics.anchor * visible) }
            if !answered { reach = min(reach, batch - top - Metrics.top) }
        }
        // The room to go that far is added with it.
        height = max(height, reach + frame - bottom)
        let most = max(-top, height + bottom - frame)
        return (height, min(max(offset, reach, -top), most))
    }

    /// The one filled action of what the agent offers (Continue, Use this
    /// look, Complete): an option's size, `label` its words' width.
    public static func action(label: CGFloat, width: CGFloat) -> CGSize {
        CGSize(width: min(width, max(RoundButtonMetrics.minimumWidth, ceil(label) + 2 * RoundButtonMetrics.of(.normal).paddingHorizontal)), height: Metrics.optionHeight)
    }

    /// The room over the transcript's first row: what is in sight at
    /// `anchor` of the way down, so the agent's first words come in where
    /// every batch after them does. Measured once for a width.
    public static func lead(visible: CGFloat) -> CGFloat {
        max(0, (visible * Metrics.anchor).rounded() - Metrics.top)
    }

    /// The theme picker in the footer, in the options' place: the looks in
    /// one row of equal cells (a swatch over its name) across the column,
    /// on one ground as wide as the column, and under it the pill that picks
    /// the one tried, `pick` its words' width. It is one size whatever is tried.
    public static func themes(count: Int, column: CGRect, pick label: CGFloat) -> (height: CGFloat, ground: CGRect, cells: [CGRect], swatches: [CGRect], names: [CGRect], pick: CGRect) {
        typealias T = Metrics.Theme
        let n = max(1, count)
        let cell = (column.width / CGFloat(n)).rounded(.down)
        let look = T.swatch + T.nameGap + T.name
        let ground = CGRect(x: column.minX, y: Metrics.footerPadding.top, width: column.width, height: T.padding + look + T.padding)
        let top = ground.minY + T.padding
        var cells: [CGRect] = [], swatches: [CGRect] = [], names: [CGRect] = []
        for index in 0..<max(0, count) {
            let frame = CGRect(x: column.minX + CGFloat(index) * cell, y: top, width: cell, height: look)
            cells.append(frame)
            swatches.append(CGRect(x: (frame.midX - T.swatch / 2).rounded(), y: top, width: T.swatch, height: T.swatch))
            names.append(CGRect(x: frame.minX, y: top + T.swatch + T.nameGap, width: cell, height: T.name))
        }
        let pick = CGRect(origin: CGPoint(x: column.minX, y: ground.maxY + T.pickGap), size: Self.action(label: label, width: column.width))
        return (pick.maxY + Metrics.footerPadding.bottom, ground, cells, swatches, names, pick)
    }

    /// The text bar's whole room in the footer: what the transcript always
    /// leaves under it, so an input coming or going never moves it.
    public static var restingFooter: CGFloat { Metrics.footerPadding.top + Metrics.field + Metrics.footerPadding.bottom }

    /// The screen: the transcript from the top to the footer, the footer
    /// on the keyboard or the safe area's bottom, whichever is higher.
    /// `keyboardTop` is the keyboard's top in the view; nil while it is
    /// down. The transcript ends the text bar's room over that line however
    /// little the footer holds, and higher only for a taller one (a field of several lines).
    public static func screen(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat?, footer: CGFloat) -> (transcript: CGRect, footer: CGRect) {
        let floor = min(size.height - safeArea.bottom, keyboardTop ?? size.height)
        let footerFrame = CGRect(x: 0, y: floor - footer, width: size.width, height: footer)
        return (CGRect(x: 0, y: 0, width: size.width, height: max(0, floor - max(footer, restingFooter))), footerFrame)
    }

    /// The dots' hop: each rises `dotHop` and lands, a beat after the one
    /// before. Offsets in y, over one cycle, for a keyframe animation.
    public static let hop: [CGFloat] = [0, -Metrics.dotHop, 0, 0]
    public static let hopTimes: [Double] = [0, 0.25, 0.5, 1]
    public static let hopCycle: Double = 1.2
    public static let hopStagger: Double = 0.16
}
