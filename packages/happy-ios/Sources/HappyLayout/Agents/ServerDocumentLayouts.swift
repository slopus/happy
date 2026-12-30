import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A document's or todo list's title in the navigation bar: its picture,
/// then its title over a quiet line (Saved, View only), together in the
/// middle of the bar's height, from the leading edge.
public struct ServerDocumentTitleLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 44
        public static let mark: CGFloat = 30
        public static let gap: CGFloat = 9
        public static let lineGap: CGFloat = 1
        /// What the title keeps free after itself.
        public static let trailing: CGFloat = 4
    }

    public var mark: CGRect
    public var title: CGRect
    public var note: CGRect?

    public init(size: CGSize, titleHeight: CGFloat, noteHeight: CGFloat?) {
        typealias M = Metrics
        mark = CGRect(x: 0, y: ((size.height - M.mark) / 2).rounded(), width: M.mark, height: M.mark)
        let left = mark.maxX + M.gap
        let width = max(0, size.width - left - M.trailing)
        let block = titleHeight + (noteHeight.map { $0 + M.lineGap } ?? 0)
        let top = ((size.height - block) / 2).rounded()
        title = CGRect(x: left, y: top, width: width, height: titleHeight)
        note = noteHeight.map { CGRect(x: left, y: top + titleHeight + M.lineGap, width: width, height: $0) }
    }
}

/// An empty conversation about something: one line on what the agent can
/// do, over what to ask it first, a pill each, in the middle of the room
/// the transcript has; from its top where there is less than they take.
public struct ChatAboutLayout: Equatable, Sendable {
    public enum Metrics {
        public static let maxWidth: CGFloat = 340
        public static let side: CGFloat = 24
        public static let lineGap: CGFloat = 16
        public static let gap: CGFloat = 8
        public static let pillHeight: CGFloat = 40
        public static let pillPadding: CGFloat = 16
        public static let pillVertical: CGFloat = 10
        public static let edge: CGFloat = 12
    }

    public var line: CGRect
    /// Each suggestion's pill, its words inside it by `pillPadding`.
    public var pills: [CGRect]
    public var contentHeight: CGFloat

    /// How wide a suggestion's words may be.
    public static func wordsWidth(_ width: CGFloat) -> CGFloat { max(0, column(width) - 2 * Metrics.pillPadding) }

    private static func column(_ width: CGFloat) -> CGFloat { max(0, min(Metrics.maxWidth, width - 2 * Metrics.side)) }

    public init(size: CGSize, line: Measurable, words: [CGSize]) {
        typealias M = Metrics
        let column = Self.column(size.width)
        let left = ((size.width - column) / 2).rounded()
        let lineHeight = line.size(fitting: column).height
        let heights = words.map { max(M.pillHeight, $0.height + 2 * M.pillVertical) }
        let pillsHeight = heights.reduce(0, +) + M.gap * CGFloat(max(0, heights.count - 1))
        let total = lineHeight + (heights.isEmpty ? 0 : M.lineGap + pillsHeight)
        var y = max(M.edge, ((size.height - total) / 2).rounded())
        self.line = CGRect(x: left, y: y, width: column, height: lineHeight)
        y += lineHeight + M.lineGap
        var pills: [CGRect] = []
        for (word, height) in zip(words, heights) {
            let width = min(column, word.width + 2 * M.pillPadding)
            pills.append(CGRect(x: ((size.width - width) / 2).rounded(), y: y, width: width, height: height))
            y += height + M.gap
        }
        self.pills = pills
        contentHeight = (pills.last?.maxY ?? self.line.maxY) + M.edge
    }
}
