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
        public static let optionPadding: CGFloat = RoundButtonMetrics.of(.normal).paddingHorizontal + 2
        /// Keep roughly three lines of the question and its bubble in sight
        /// when a long list of answers needs to scroll independently.
        public static let questionRoom: CGFloat = 120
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

        var side: Int {
            switch self {
            case .agent, .typing: 0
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
    public static func transcript(_ rows: [Row], column: CGRect, room: CGFloat = 0) -> (rows: [Placed], height: CGFloat) {
        var y = Metrics.top
        var placed: [Placed] = []
        var previous: Row?
        let p = Metrics.padding
        for row in rows {
            if let previous {
                switch row {
                case .complete: y += Metrics.completeGap
                case .note: y += Metrics.noteGap
                default: y += previous.side == row.side && row.side != 2 ? Metrics.sameGap : Metrics.turnGap
                }
            }
            switch row {
            case .agent(let text), .user(let text):
                let size = CGSize(width: ceil(text.width) + p.horizontal, height: ceil(text.height) + p.vertical)
                let x = row.side == 0 ? column.minX : column.maxX - size.width
                let frame = CGRect(x: x, y: y, width: size.width, height: size.height)
                placed.append(Placed(frame: frame, text: CGRect(x: frame.minX + p.left, y: frame.minY + p.top, width: ceil(text.width), height: ceil(text.height))))
                y += size.height
            case .typing:
                let frame = CGRect(origin: CGPoint(x: column.minX, y: y), size: Metrics.typing)
                placed.append(Placed(frame: frame, text: frame))
                y += frame.height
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
    /// wide as the column at most), in rows that wrap, left-aligned. Measure
    /// the button at its final width so a wrapped label owns its full height.
    public static func options(_ labels: [Measurable], column: CGRect) -> (height: CGFloat, frames: [CGRect]) {
        var frames: [CGRect] = []
        var x = column.minX
        var y = Metrics.footerPadding.top
        var bottom = y
        for label in labels {
            let natural = ceil(label.size(fitting: .greatestFiniteMagnitude).width) + 2 * Metrics.optionPadding
            let width = min(column.width, max(RoundButtonMetrics.minimumWidth, natural))
            let button = RoundButtonLayout(.init(width: width, size: .normal, display: .inverted, label: label))
            if x > column.minX, x + width > column.maxX {
                x = column.minX
                y = bottom + Metrics.optionGap
            }
            let frame = CGRect(x: x, y: y, width: width, height: button.size.height)
            frames.append(frame)
            bottom = max(bottom, frame.maxY)
            x = frame.maxX + Metrics.optionGap
        }
        return (frames.isEmpty ? 0 : bottom + Metrics.footerPadding.bottom, frames)
    }

    /// The text bar's whole room in the footer: what the transcript always
    /// leaves under it, so an input coming or going never moves it.
    public static var restingFooter: CGFloat { Metrics.footerPadding.top + Metrics.field + Metrics.footerPadding.bottom }

    /// The screen: the transcript from the top to the footer, the footer
    /// on the keyboard or the safe area's bottom, whichever is higher.
    /// `keyboardTop` is the keyboard's top in the view; nil while it is
    /// down. The transcript ends `restingFooter` over that line however
    /// little the footer holds. Tall options scroll in the space left
    /// under the question, even when coming from an open keyboard.
    public static func screen(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat?, footer: CGFloat, barBottom: CGFloat) -> (transcript: CGRect, footer: CGRect) {
        let floor = min(size.height - safeArea.bottom, keyboardTop ?? size.height)
        let height = min(footer, max(restingFooter, floor - barBottom - Metrics.questionRoom))
        let footerFrame = CGRect(x: 0, y: floor - height, width: size.width, height: height)
        return (CGRect(x: 0, y: 0, width: size.width, height: max(0, floor - max(height, restingFooter))), footerFrame)
    }

    /// The dots' hop: each rises `dotHop` and lands, a beat after the one
    /// before. Offsets in y, over one cycle, for a keyframe animation.
    public static let hop: [CGFloat] = [0, -Metrics.dotHop, 0, 0]
    public static let hopTimes: [Double] = [0, 0.25, 0.5, 1]
    public static let hopCycle: Double = 1.1
    public static let hopStagger: Double = 0.16
}
