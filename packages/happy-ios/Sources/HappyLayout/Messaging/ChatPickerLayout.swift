import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// One row of the chat picker: the sidebar's mark, the chat's name with the
/// time at its end, and its last message under them. A row whose last
/// message isn't known is as tall, its name in the middle.
public struct ChatPickerLayout: Equatable, Sendable {
    public enum Metrics {
        public static let titleSize: CGFloat = 17
        public static let lineSize: CGFloat = 14
        public static let timeSize: CGFloat = 13
        public static let minHeight: CGFloat = GroupedSidebarMetrics.detailRowHeight
        public static let padding: CGFloat = 10
        public static let lineGap: CGFloat = 2
        public static let timeGap: CGFloat = 8
        /// The most of the name's line its time takes, at any text size.
        public static let timeShare: CGFloat = 0.4
    }

    public var height: CGFloat
    public var mark: CGRect
    public var title: CGRect
    public var time: CGRect?
    public var line: CGRect?

    /// `titleHeight` and `lineHeight`: one line of each, whether the row has a second or not.
    public init(width: CGFloat, titleHeight: CGFloat, lineHeight: CGFloat, time: CGSize? = nil, hasLine: Bool) {
        typealias M = Metrics
        typealias G = GroupedSidebarMetrics
        let text = titleHeight + M.lineGap + lineHeight
        height = max(M.minHeight, (text + 2 * M.padding).rounded(.up))
        let side = HappyLayout.Metrics.mark
        mark = CGRect(x: G.markInset, y: (height - side) / 2, width: side, height: side)
        let x = mark.maxX + HappyLayout.Metrics.markGap
        let room = max(0, width - G.markInset - x)
        let top = ((height - (hasLine ? text : titleHeight)) / 2).rounded(.down)
        var titleWidth = room
        if let time {
            let timeWidth = min(time.width, (room * M.timeShare).rounded(.down))
            self.time = CGRect(x: x + room - timeWidth, y: top + ((titleHeight - time.height) / 2).rounded(.down), width: timeWidth, height: time.height)
            titleWidth = max(0, room - timeWidth - M.timeGap)
        }
        title = CGRect(x: x, y: top, width: titleWidth, height: titleHeight)
        if hasLine { line = CGRect(x: x, y: top + titleHeight + M.lineGap, width: room, height: lineHeight) }
    }
}
