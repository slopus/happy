import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Cloud's onboarding chat (CloudOnboardingChatViewController), full
/// screen on the gradient under the bar: the transcript scrolls in a
/// column (16 in from the safe area, at most 640), and under it what the
/// agent waits for rides the keyboard, or nothing at all.
///
///     bar
///     12
///     agent bubble          left, at most 82% of the column
///      6                    the same side again
///     agent bubble
///     14                    a turn
///                user bubble  right
///     14
///     (face) agent bubble   the agent's face beside the first of its turn, where the chat has one
///      6
///            setup step     a card, the agent's too: a bigger bubble, one size in every state
///     14
///     typing · problem · Complete
///     16
///     footer                the text bar or the options; none: no room
///     safe area or keyboard
public enum OnboardingChatLayout {
    public enum Metrics {
        public static let side: CGFloat = 16
        public static let maxColumn: CGFloat = 640
        public static let bubbleFraction: CGFloat = 0.82
        /// The words inside a bubble.
        public static let padding = LayoutInsets(top: 10, left: 14, bottom: 10, right: 14)
        public static let radius: CGFloat = 20
        /// Between two bubbles of one side.
        public static let sameGap: CGFloat = 6
        /// Between a turn and the next.
        public static let turnGap: CGFloat = 14
        public static let top: CGFloat = 12
        public static let bottom: CGFloat = 16
        /// The typing indicator's bubble.
        public static let typing = CGSize(width: 62, height: 40)
        public static let dot: CGFloat = 8
        public static let dotGap: CGFloat = 6
        /// Complete, under the last agent bubble.
        public static let completeGap: CGFloat = 18
        public static let noteGap: CGFloat = 4
        /// How far the dots hop.
        public static let dotHop: CGFloat = 5
        /// The footer's own room around what it holds.
        public static let footerPadding = LayoutInsets(top: 8, left: 0, bottom: 12, right: 0)
        /// The text bar: the field's least height, the send button in it.
        public static let field: CGFloat = 50
        public static let send: CGFloat = 38
        public static let sendInset: CGFloat = 6
        /// Options wrap in left-aligned rows, under the agent's question (Steve, 2026-12-17).
        public static let optionGap: CGFloat = 8
        public static let optionHeight: CGFloat = 44
        public static let optionPadding: CGFloat = RoundButtonMetrics.of(.normal).paddingHorizontal + 2
        /// The agent's face, beside the first bubble of each of its turns
        /// and level with that bubble's first line, and the gap to the bubble.
        public static let face: CGFloat = 28
        public static let faceGap: CGFloat = 8
        public static let faceTop: CGFloat = 8
        /// Where the agent's latest batch is brought to, from the top of what
        /// is in sight: near the middle, easy to tap (Kirill, 2026-12-19).
        public static let anchor: CGFloat = 0.3
        /// A setup step's card at its widest.
        public static let cardMax: CGFloat = 360
        /// The theme picker: a look's swatch, its name under it, and the pill that picks it.
        public enum Theme {
            public static let swatch: CGFloat = 52
            public static let ring: CGFloat = 3
            public static let nameGap: CGFloat = 6
            public static let name: CGFloat = 18
            public static let pickGap: CGFloat = 12
            /// Over and under the looks, inside their glass.
            public static let padding: CGFloat = 14
        }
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
        /// A setup step's card under the agent's words: its own size.
        case card(CGSize)

        var side: Int {
            switch self {
            case .agent, .typing, .card: 0
            case .user, .note: 1
            case .problem, .complete: 2
            }
        }
    }

    public struct Placed: Equatable, Sendable {
        /// The bubble, or the row's own frame.
        public var frame: CGRect
        /// The words in a bubble; the frame for other rows.
        public var text: CGRect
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
    public static func transcript(_ rows: [Row], column: CGRect, room: CGFloat = 0, gutter: CGFloat = 0, turns: Set<Int> = [], lead: CGFloat = 0) -> (rows: [Placed], height: CGFloat) {
        var y = Metrics.top + lead
        var placed: [Placed] = []
        var previous: Row?
        let p = Metrics.padding
        for (index, row) in rows.enumerated() {
            if let previous {
                switch row {
                case .complete: y += Metrics.completeGap
                case .note: y += Metrics.noteGap
                default: y += previous.side == row.side && row.side != 2 && !turns.contains(index) ? Metrics.sameGap : Metrics.turnGap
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
                let frame = CGRect(origin: CGPoint(x: column.minX + gutter, y: y), size: Metrics.typing)
                placed.append(Placed(frame: frame, text: frame))
                y += frame.height
            case .card(let size):
                let frame = CGRect(x: column.minX + gutter, y: y, width: min(size.width, max(0, column.width - gutter)), height: size.height)
                placed.append(Placed(frame: frame, text: frame))
                y += size.height
            case .note(let size):
                let frame = CGRect(x: column.maxX - min(column.width, size.width), y: y, width: min(column.width, size.width), height: size.height)
                placed.append(Placed(frame: frame, text: frame))
                y += size.height
            case .problem(let size), .complete(let size):
                let w = min(column.width, size.width)
                let frame = CGRect(x: (column.midX - w / 2).rounded(), y: y, width: w, height: size.height)
                placed.append(Placed(frame: frame, text: frame))
                y += size.height
            }
            previous = row
        }
        let height = y + Metrics.bottom
        let lift = max(0, room - height)
        guard lift > 0 else { return (placed, height) }
        return (placed.map { Placed(frame: $0.frame.offsetBy(dx: 0, dy: lift), text: $0.text.offsetBy(dx: 0, dy: lift)) }, room)
    }

    /// The agent's face for each of its turns: at the column's edge, beside
    /// the turn's first row and level with its first line. It is placed by
    /// that first row alone, so nothing that comes after in the turn (a
    /// card, its result) moves it.
    public static func faces(_ rows: [Row], placed: [Placed], column: CGRect, turns: Set<Int> = []) -> [CGRect] {
        var faces: [CGRect] = []
        var previous: Row?
        for (index, (row, place)) in zip(rows, placed).enumerated() {
            if row.side == 0, previous?.side != 0 || turns.contains(index) {
                faces.append(CGRect(x: column.minX, y: place.frame.minY + Metrics.faceTop, width: Metrics.face, height: Metrics.face))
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
    /// button inside its end. `field` is the field's height for what is
    /// typed (`Metrics.field` at least).
    public static func textBar(column: CGRect, field: CGFloat) -> (height: CGFloat, field: CGRect, send: CGRect) {
        let h = max(Metrics.field, field)
        let frame = CGRect(x: column.minX, y: Metrics.footerPadding.top, width: column.width, height: h)
        let s = Metrics.send
        let send = CGRect(x: frame.maxX - Metrics.sendInset - s, y: frame.maxY - (Metrics.field + s) / 2, width: s, height: s)
        return (Metrics.footerPadding.top + h + Metrics.footerPadding.bottom, frame, send)
    }

    /// Where the words go in the text bar's field: beside the send button.
    public static func typed(in field: CGRect, send: CGRect) -> CGRect {
        CGRect(x: field.minX + 18, y: field.minY, width: max(0, send.minX - 8 - field.minX - 18), height: field.height)
    }

    /// The options in the footer, each its label's width plus padding (as
    /// wide as the column at most), in rows that wrap, left-aligned.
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
        var frames = Array(repeating: CGRect.zero, count: widths.count)
        var y = Metrics.footerPadding.top
        for (r, row) in rows.enumerated() {
            if r > 0 { y += Metrics.optionGap }
            var x = column.minX
            for index in row {
                frames[index] = CGRect(x: x, y: y, width: widths[index], height: Metrics.optionHeight)
                x += widths[index] + Metrics.optionGap
            }
            y += Metrics.optionHeight
        }
        return (rows.isEmpty ? 0 : y + Metrics.footerPadding.bottom, frames)
    }

    /// The lane under the transcript, on a server with setup steps: how
    /// tall the footer is for what the agent waits for. One place for all
    /// of it: the options or the looks at its top, right under the agent's
    /// words (`over`: their height with the footer's padding; 0: none), and
    /// the text bar on its floor where the input takes words (`bar`), 8
    /// under them, never over them.
    ///
    /// While the agent waits (`waits`) the lane is never less than what
    /// follows the answer: the person's bubble (`answer`: the tallest an
    /// option would make, one line for words; 0 where a card is the answer)
    /// a turn's gap under, and the agent's dots a turn's gap under that. So
    /// the answer and the dots come into room the lane already had, and
    /// nothing above them moves when the options or the bar go.
    ///
    /// With an answer on its way (`sent`) the dots come next, and their
    /// room is there before them: a long answer raises the transcript as
    /// it lands, and the agent's dots and face come in where they stay.
    public static func lane(over: CGFloat, bar: Bool, answer: CGFloat, waits: Bool, sent: Bool = false) -> CGFloat {
        let floor = Metrics.footerPadding.bottom
        let natural = bar ? openFooter(over: over) : max(over, floor)
        let dots = Metrics.turnGap + Metrics.typing.height
        if waits { return max(natural, (answer > 0 ? Metrics.turnGap + answer : 0) + dots + floor) }
        return sent ? max(natural, dots + floor) : natural
    }

    /// The footer's height with open text and something `over` tall (its
    /// own padding included) above the bar; 0: the bar alone. What is over
    /// the bar gives its room under itself to the bar's room over it.
    public static func openFooter(over: CGFloat) -> CGFloat {
        (over > 0 ? over - Metrics.footerPadding.bottom : 0) + restingFooter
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
    public static func inlineThemes(count: Int, width: CGFloat) -> (height: CGFloat, ground: CGRect, cells: [CGRect], swatches: [CGRect], names: [CGRect], pick: CGRect) {
        let placed = themes(count: count, column: CGRect(x: 0, y: 0, width: width, height: 0))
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

    /// How far the transcript reaches, and where it is scrolled to, as the
    /// chat goes on (Kirill, 2026-12-19). The agent's latest batch is
    /// brought to `anchor` of the way down what is in sight (`visible`, the
    /// room between the bar over it and the footer under it), so it is near
    /// the middle and easy to tap; the room under it that takes is added,
    /// and room once added is never taken away (`kept`), so nothing ever
    /// moves up because something went. The scroll only ever goes on, down
    /// the transcript, never back: to the new batch (`batchTop`, its top in
    /// the content, given only when it is new) and to keep the last row in
    /// sight (`last`, its foot, given only when something came or the room
    /// changed), but never so far that the new batch's top leaves sight.
    /// Offsets are the scroll's own: `-top` shows the content's top.
    public static func follow(content: CGFloat, kept: CGFloat, batch: CGFloat?, batchTop: CGFloat?, last: CGFloat?,
                              offset: CGFloat, frame: CGFloat, top: CGFloat, bottom: CGFloat) -> (height: CGFloat, offset: CGFloat) {
        let visible = max(0, frame - top - bottom)
        // What is in sight now stays reachable: the room under it never shrinks (the keyboard going).
        var height = max(kept, content, batch.map { $0 + (1 - Metrics.anchor) * visible } ?? 0, offset + frame - bottom)
        var wanted = offset
        var reach = -top
        if let last { reach = max(reach, last + Metrics.bottom - (frame - bottom)) }
        if let batchTop {
            reach = max(reach, batchTop - top - Metrics.anchor * visible)
            // A tall batch goes far enough now for the answer and the dots after it, so they never raise it later.
            if let last { reach = max(reach, last + Self.answered + Metrics.bottom - (frame - bottom)) }
            // A batch taller than what's in sight shows its start.
            reach = min(reach, batchTop - top - Metrics.top)
            // The room to go that far is added with the batch.
            height = max(height, reach + frame - bottom)
        }
        wanted = max(wanted, reach)
        let most = max(-top, height + bottom - frame)
        return (height, min(max(wanted, -top), most))
    }

    /// What comes under the agent's batch once it is answered: a turn's
    /// gap, a line's bubble, a turn's gap and the dots.
    static let answered: CGFloat = Metrics.turnGap + Metrics.optionHeight + Metrics.turnGap + Metrics.typing.height

    /// The room over the transcript's first row: what is in sight at
    /// `anchor` of the way down, so the agent's first words come in where
    /// every batch after them does. Measured once for a width.
    public static func lead(visible: CGFloat) -> CGFloat {
        max(0, (visible * Metrics.anchor).rounded() - Metrics.top)
    }

    /// The theme picker in the footer, in the options' place: the looks in
    /// one row of equal cells (a swatch over its name) across the column,
    /// on one glass ground as wide as the column, and under it the pill
    /// that picks the one tried. It is one size whatever is tried.
    public static func themes(count: Int, column: CGRect) -> (height: CGFloat, ground: CGRect, cells: [CGRect], swatches: [CGRect], names: [CGRect], pick: CGRect) {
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
        let pick = CGRect(x: column.minX, y: ground.maxY + T.pickGap, width: column.width, height: Metrics.optionHeight)
        return (pick.maxY + Metrics.footerPadding.bottom, ground, cells, swatches, names, pick)
    }

    /// The text bar's whole room in the footer: what the transcript always
    /// leaves under it, so an input coming or going never moves it.
    public static var restingFooter: CGFloat { Metrics.footerPadding.top + Metrics.field + Metrics.footerPadding.bottom }

    /// The screen: the transcript from the top to the footer, the footer
    /// on the keyboard or the safe area's bottom, whichever is higher.
    /// `keyboardTop` is the keyboard's top in the view; nil while it is
    /// down. The transcript ends `resting` over that line however little
    /// the footer holds (the text bar's room; 0 where the footer is a
    /// `lane`, which says its own), and higher only for a taller one
    /// (options in two rows).
    public static func screen(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat?, footer: CGFloat, resting: CGFloat = restingFooter) -> (transcript: CGRect, footer: CGRect) {
        let floor = min(size.height - safeArea.bottom, keyboardTop ?? size.height)
        let footerFrame = CGRect(x: 0, y: floor - footer, width: size.width, height: footer)
        return (CGRect(x: 0, y: 0, width: size.width, height: max(0, floor - max(footer, resting))), footerFrame)
    }

    /// The dots' hop: each rises `dotHop` and lands, a beat after the one
    /// before. Offsets in y, over one cycle, for a keyframe animation.
    public static let hop: [CGFloat] = [0, -Metrics.dotHop, 0, 0]
    public static let hopTimes: [Double] = [0, 0.25, 0.5, 1]
    public static let hopCycle: Double = 1.1
    public static let hopStagger: Double = 0.16
}
