import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A conversation's pinned messages, one at a time, on a glass capsule
/// under the navigation bar, as Telegram's pinned-message panel: an accent
/// line on its leading side, "Pinned message" (with its place, "2 of 5",
/// when there are more) over the message's first line, and a list button
/// at its trailing end when there is more than one.
///
///     ( | Pinned message 2 of 5          ≡ )
///     ( | Ship the beta on Friday…         )
///
/// It keeps the content column's width, `inset` in from what the safe
/// area's `sides` leave of the screen, `gap` under the bar; the
/// transcript's top moves down by `room`.
public struct PinnedBarLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 48
        public static let gap: CGFloat = 6
        public static let inset: CGFloat = 12
        public static let padding: CGFloat = 18
        public static let accentWidth: CGFloat = 3
        public static let accentHeight: CGFloat = 30
        public static let accentGap: CGFloat = 9
        public static let titleHeight: CGFloat = 17
        public static let previewHeight: CGFloat = 20
        public static let button: CGFloat = 40
        /// What the transcript gives it under the bar.
        public static var room: CGFloat { height + gap }
    }

    public var bar: CGRect
    /// The rest in the bar's own coordinates.
    public var accent: CGRect
    public var title: CGRect
    public var preview: CGRect
    public var list: CGRect?

    public init(width: CGFloat, barFoot: CGFloat, maxWidth: CGFloat, sides: LayoutInsets = LayoutInsets(), lists: Bool) {
        typealias M = Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxWidth + 2 * M.inset, sides: sides)
        let barWidth = max(0, column.width - 2 * M.inset)
        bar = CGRect(x: (column.x + M.inset).rounded(), y: barFoot + M.gap, width: barWidth, height: M.height)
        accent = CGRect(x: M.padding, y: (M.height - M.accentHeight) / 2, width: M.accentWidth, height: M.accentHeight)
        list = lists ? CGRect(x: barWidth - M.button - 4, y: (M.height - M.button) / 2, width: M.button, height: M.button) : nil
        let textX = accent.maxX + M.accentGap
        let textWidth = max(0, (list?.minX ?? barWidth - M.padding) - textX)
        let top = (M.height - M.titleHeight - M.previewHeight) / 2
        title = CGRect(x: textX, y: top, width: textWidth, height: M.titleHeight)
        preview = CGRect(x: textX, y: top + M.titleHeight, width: textWidth, height: M.previewHeight)
    }

    /// Which pin the bar shows after a tap opened `shown` of `count`: the
    /// next older one, round to the newest after the last.
    public static func next(after shown: Int, count: Int) -> Int {
        count > 0 ? (shown + 1) % count : 0
    }
}
