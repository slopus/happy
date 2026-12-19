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
        /// The least of the transcript kept in sight over options that scroll.
        public static let questionRoom: CGFloat = 120
        /// The agent's face, beside the first bubble of each of its turns
        /// and level with that bubble's first line, and the gap to the bubble.
        public static let face: CGFloat = 28
        public static let faceGap: CGFloat = 8
        public static let faceTop: CGFloat = 8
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
    public static func transcript(_ rows: [Row], column: CGRect, room: CGFloat = 0, gutter: CGFloat = 0, turns: Set<Int> = []) -> (rows: [Placed], height: CGFloat) {
        var y = Metrics.top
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
        options(labels.map { Measurable.fixed($0) }, column: column)
    }

    /// The options, each as tall as its button draws its label at the width
    /// it is given: a label too long for the column wraps in its pill, and
    /// the pill grows to hold it, so no option is drawn over the next.
    public static func options(_ labels: [Measurable], column: CGRect) -> (height: CGFloat, frames: [CGRect]) {
        let widths = labels.map { min(column.width, ceil($0.size(fitting: .greatestFiniteMagnitude).width) + 2 * Metrics.optionPadding) }
        let heights = zip(labels, widths).map { label, width in
            max(Metrics.optionHeight, RoundButtonLayout(.init(width: width, size: .normal, display: .inverted, label: label)).size.height)
        }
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
                frames[index] = CGRect(x: x, y: y, width: widths[index], height: heights[index])
                x += widths[index] + Metrics.optionGap
            }
            y += row.map { heights[$0] }.max() ?? Metrics.optionHeight
        }
        return (rows.isEmpty ? 0 : y + Metrics.footerPadding.bottom, frames)
    }

    /// The most the footer may take when what it offers is taller than the
    /// screen has room for: the transcript keeps the agent's last words
    /// (the last `.agent` of `rows`) in sight under the bar, or half the
    /// room where they are longer, and at least `questionRoom`; the options
    /// then scroll in what is left. `floor`: the keyboard's top or the safe
    /// area's bottom; `top`: the bar's bottom.
    public static func footerLimit(floor: CGFloat, top: CGFloat, rows: [Row]) -> CGFloat {
        let room = max(0, floor - top)
        let question = rows.reversed().lazy.compactMap { row -> CGFloat? in
            if case .agent(let words) = row { ceil(words.height) + Metrics.padding.vertical } else { nil }
        }.first ?? 0
        let keep = max(Metrics.questionRoom, min(Metrics.top + question + Metrics.bottom, room / 2))
        return max(restingFooter, room - keep)
    }

    /// How tall the options may show over the bar (`bar`) in a footer no
    /// taller than `limit`: what is left above the bar's room.
    public static func optionsRoom(limit: CGFloat, bar: Bool) -> CGFloat {
        bar ? max(0, limit - restingFooter + Metrics.footerPadding.bottom) : limit
    }

    /// The options' room in a footer `footer` tall: all of it, or what is
    /// over the bar's where the bar shows. Taller options scroll in it.
    public static func optionsShown(footer: CGFloat, bar: Bool) -> CGFloat {
        max(0, bar ? footer - restingFooter + Metrics.footerPadding.bottom : footer)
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
