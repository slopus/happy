import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A message's reactions under it, as Telegram's and desktop's: a chip
/// for each emoji with its count, in the order the server gives, in lines
/// that wrap at the message's column, starting at its edge (a person's
/// own message's right edge, anyone else's left).
public struct ReactionStripLayout: Equatable, Sendable {
    public enum Metrics {
        public static let chipHeight: CGFloat = 28
        public static let chipPadding: CGFloat = 9
        public static let gap: CGFloat = 6
        public static let lineGap: CGFloat = 6
        /// Between the message and the first line.
        public static let top: CGFloat = 4
        /// Under the last line, before the next row.
        public static let bottom: CGFloat = 2
        public static let textSize: CGFloat = 14
    }

    /// Each chip, in the strip's own coordinates (its top the strip's).
    public var chips: [CGRect]
    /// How much taller the row is for it.
    public var height: CGFloat

    /// `labels`: each chip's words' size; `edge`: the message's leading
    /// (or, `trailing`, its right) edge; `column`: the room the lines have.
    public init(labels: [CGSize], edge: CGFloat, column: CGFloat, trailing: Bool) {
        typealias M = Metrics
        guard !labels.isEmpty else {
            chips = []
            height = 0
            return
        }
        let room = max(column, M.chipHeight)
        var lines: [[CGFloat]] = [[]]
        var used: CGFloat = 0
        for label in labels {
            let width = max(M.chipHeight, ceil(label.width) + M.chipPadding * 2)
            let needed = lines[lines.count - 1].isEmpty ? width : used + M.gap + width
            if needed > room, !lines[lines.count - 1].isEmpty {
                lines.append([width])
                used = width
            } else {
                lines[lines.count - 1].append(width)
                used = needed
            }
        }
        var frames: [CGRect] = []
        for (index, line) in lines.enumerated() {
            let y = M.top + CGFloat(index) * (M.chipHeight + M.lineGap)
            let total = line.reduce(0, +) + M.gap * CGFloat(line.count - 1)
            var x = trailing ? edge - total : edge
            for width in line {
                frames.append(CGRect(x: x, y: y, width: width, height: M.chipHeight))
                x += width + M.gap
            }
        }
        chips = frames
        height = M.top + CGFloat(lines.count) * M.chipHeight + CGFloat(lines.count - 1) * M.lineGap + M.bottom
    }
}
