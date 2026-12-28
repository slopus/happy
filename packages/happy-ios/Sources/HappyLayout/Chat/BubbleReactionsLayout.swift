import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A message's reactions inside its bubble, as Telegram's: the last of its
/// content, a pill for each emoji with its count, in the order the server
/// gives, from the content's leading edge (the reader's own bubble too),
/// wrapping at the bubble's widest. The time shares their last line where
/// it fits after it, else goes under them (`MessageLayout.user`,
/// `AgentReplyLayout`).
///
/// Every frame is in the content column's own coordinates until `offset`:
/// x from the column's left, y from the first line's top.
public struct BubbleReactionsLayout: Equatable, Sendable {
    public enum Metrics {
        /// At the designed text size; at a larger one, `padding` over and under the emoji.
        public static let chipHeight: CGFloat = 28
        public static let padding: CGFloat = 3
        /// Before the emoji, whose glyph has air of its own, and after the count.
        public static let leading: CGFloat = 8
        public static let trailing: CGFloat = 10
        /// Between the emoji and its count.
        public static let countGap: CGFloat = 4
        public static let gap: CGFloat = 6
        public static let lineGap: CGFloat = 6
        /// Between the words (or a link's card) and the first line.
        public static let above: CGFloat = 6
        /// A pill's round end reads as further in than words do, so the
        /// lines run this far past the column at both sides (tdesktop's 3):
        /// 8 from the bubble's edges, as `inset` is under them.
        public static let overhang: CGFloat = 3
        /// Between the last line and the bubble's foot, and, with nothing
        /// over them, the bubble's top and the first.
        public static let inset: CGFloat = 8
        /// Between the last line and the time under it.
        public static let timeGap: CGFloat = 4
        public static let emojiSize: CGFloat = 16
        public static let countSize: CGFloat = 14
    }

    /// One chip's measured emoji and count.
    public struct Label: Equatable, Sendable {
        public var emoji: CGSize
        public var count: CGSize

        public init(emoji: CGSize, count: CGSize) {
            self.emoji = emoji
            self.count = count
        }
    }

    public struct Chip: Equatable, Sendable {
        public var frame: CGRect
        public var emoji: CGRect
        public var count: CGRect
    }

    public var chips: [Chip]
    /// The column's width the lines need.
    public var width: CGFloat
    /// Where the last line ends, for what shares it.
    public var lastLine: CGFloat
    public var height: CGFloat

    /// `available`: the column's width at the bubble's widest. Nil with no labels.
    public init?(labels: [Label], available: CGFloat) {
        typealias M = Metrics
        guard !labels.isEmpty else { return nil }
        let tall = max(M.chipHeight, (labels.map { max($0.emoji.height, $0.count.height) }.max() ?? 0).rounded(.up) + 2 * M.padding)
        let room = max(tall, available + 2 * M.overhang)
        let widths = labels.map { label in
            min(room, max(tall, M.leading + label.emoji.width.rounded(.up) + M.countGap + label.count.width.rounded(.up) + M.trailing))
        }
        let lines = ReactionStripLayout.lines(widths, room: room, gap: M.gap)
        var chips: [Chip] = []
        var widest: CGFloat = 0
        var end: CGFloat = 0
        for (index, line) in lines.enumerated() {
            let y = CGFloat(index) * (tall + M.lineGap)
            var x = -M.overhang
            for width in line {
                let label = labels[chips.count]
                let frame = CGRect(x: x, y: y, width: width, height: tall)
                let emoji = CGRect(x: x + M.leading, y: y + (tall - label.emoji.height) / 2, width: label.emoji.width, height: label.emoji.height)
                let count = CGRect(x: emoji.minX + label.emoji.width.rounded(.up) + M.countGap, y: y + (tall - label.count.height) / 2, width: label.count.width, height: label.count.height)
                chips.append(Chip(frame: frame, emoji: emoji, count: count))
                x += width + M.gap
            }
            end = x - M.gap
            widest = max(widest, end)
        }
        self.chips = chips
        width = max(0, widest - M.overhang)
        lastLine = end
        height = CGFloat(lines.count) * tall + CGFloat(lines.count - 1) * M.lineGap
    }

    public func offsetBy(dx: CGFloat, dy: CGFloat) -> BubbleReactionsLayout {
        var moved = self
        moved.chips = chips.map { Chip(frame: $0.frame.offsetBy(dx: dx, dy: dy), emoji: $0.emoji.offsetBy(dx: dx, dy: dy), count: $0.count.offsetBy(dx: dx, dy: dy)) }
        moved.lastLine += dx
        return moved
    }
}
