import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An agent chat's pages, side by side as desktop's chat and its side
/// panel are: the transcript first, then the panel's views, one screen
/// wide each, swiped between. The tab bar under the composer names them;
/// the keyboard, when it is up, covers it.
public struct ChatPagesLayout: Equatable, Sendable {
    /// Each page in the pager's content, one screen apart.
    public var pages: [CGRect]
    public var contentSize: CGSize
    /// The tab bar at the screen's foot, its measured height reaching down
    /// through the safe area.
    public var tabBar: CGRect

    public init(size: CGSize, count: Int, tabBarHeight: CGFloat) {
        let count = max(1, count)
        pages = (0..<count).map { CGRect(x: CGFloat($0) * size.width, y: 0, width: size.width, height: size.height) }
        contentSize = CGSize(width: CGFloat(count) * size.width, height: size.height)
        tabBar = CGRect(x: 0, y: size.height - tabBarHeight, width: size.width, height: tabBarHeight)
    }

    /// Where the pager rests to show `page`.
    public static func offset(page: Int, width: CGFloat) -> CGFloat {
        CGFloat(max(0, page)) * width
    }

    /// The page nearest an offset, within the pages there are.
    public static func page(offset: CGFloat, width: CGFloat, count: Int) -> Int {
        guard width > 0, count > 0 else { return 0 }
        return min(count - 1, max(0, Int((offset / width).rounded())))
    }
}

/// The tabs under the composer: a short glass capsule of icons, no
/// titles, the card's column wide so its sides line up with the card's
/// and the strip's, the icons sharing it evenly; the shown page's on a
/// pill as a tab bar's. It reaches into the bottom safe area by
/// `Metrics.intoSafeArea` so it stays short.
public struct ChatPagesTabsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let capsule: CGFloat = 40
        /// The corner every glass surface of the pages shares: the tabs'
        /// and the strip's round ends, and the composer card's corners.
        public static let radius: CGFloat = capsule / 2
        public static let inset: CGFloat = 2
        public static let intoSafeArea: CGFloat = 10
        /// The unread dot, on the icon's top trailing corner.
        public static let dot: CGFloat = 7
        public static let dotOffset = CGPoint(x: 9, y: -8)
    }

    /// The bar's height from the screen's foot.
    public var height: CGFloat
    /// In the bar.
    public var capsule: CGRect
    /// Each button, in the capsule; the selection pill is the selected one's.
    public var buttons: [CGRect]

    /// `column` is the card's: its x and width, in the bar.
    public init(column: (x: CGFloat, width: CGFloat), count: Int, safeBottom: CGFloat) {
        typealias M = Metrics
        height = M.capsule + max(0, safeBottom - M.intoSafeArea)
        capsule = CGRect(x: column.x, y: 0, width: max(0, column.width), height: M.capsule)
        let button = count > 0 ? max(0, column.width - 2 * M.inset) / CGFloat(count) : 0
        buttons = (0..<count).map { CGRect(x: M.inset + CGFloat($0) * button, y: M.inset, width: button, height: M.capsule - 2 * M.inset) }
    }

    /// Its height alone, which needs no column.
    public static func height(safeBottom: CGFloat) -> CGFloat {
        Metrics.capsule + max(0, safeBottom - Metrics.intoSafeArea)
    }

    /// The selection pill at `progress`, the pager's place in pages
    /// (1.5 is half way from the second to the third): it slides with the
    /// pages, from one button to the next, never jumping.
    public func pill(progress: CGFloat) -> CGRect {
        guard let first = buttons.first, let last = buttons.last else { return .zero }
        let clamped = min(max(progress, 0), CGFloat(buttons.count - 1))
        let x = first.minX + clamped * first.width
        return CGRect(x: min(x, last.minX), y: first.minY, width: first.width, height: first.height)
    }

    /// How fully a button's icon is the selected ink at `progress`: 1 under
    /// the pill, 0 a button away or more.
    public static func emphasis(index: Int, progress: CGFloat) -> CGFloat {
        max(0, 1 - abs(progress - CGFloat(index)))
    }

    /// The button under a tap at `x` in the bar, if any.
    public func button(at x: CGFloat) -> Int? {
        let inCapsule = x - capsule.minX
        return buttons.firstIndex { $0.minX <= inCapsule && inCapsule < $0.maxX }
    }

    /// The dot over a button whose icon is centred in it.
    public static func dot(button: CGRect) -> CGRect {
        typealias M = Metrics
        return CGRect(x: button.midX + M.dotOffset.x - M.dot / 2, y: button.midY + M.dotOffset.y - M.dot / 2, width: M.dot, height: M.dot)
    }
}

/// The strip over the composer while the transcript is swiped away and
/// replies came since: the latest's first line at its leading end, how
/// many at its trailing end, the card's width, `Metrics.gap` above it. As
/// tall as the tabs, so its round ends match theirs and the card's corners.
public struct ChatAwayStripLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = ChatPagesTabsLayout.Metrics.capsule
        public static let gap: CGFloat = 8
        /// The count's side inset, as the working line's (`WorkingLayout.Metrics.side`).
        public static let side: CGFloat = 16
        /// The line's row inside the strip.
        public static let row: CGFloat = 36
    }

    /// In the screen.
    public var frame: CGRect
    /// In the strip: the reply's line, inset from the round end.
    public var text: CGRect
    public var count: CGRect?

    /// `count` is the count's measured width, nil without one.
    public init(card: CGRect, count: CGFloat?) {
        typealias M = Metrics
        frame = CGRect(x: card.minX, y: card.minY - M.gap - M.height, width: card.width, height: M.height)
        let rowY = (M.height - M.row) / 2
        var end = card.width - M.side
        if let count {
            let countFrame = CGRect(x: card.width - M.side - count, y: rowY, width: count, height: M.row)
            self.count = countFrame
            end = countFrame.minX - M.gap
        } else {
            self.count = nil
        }
        text = CGRect(x: M.side, y: rowY, width: max(0, end - M.side), height: M.row)
    }

    /// Where the pages beside the chat end, from the screen's foot: over
    /// the strip, as the transcript ends over the card.
    public func pagesBottom(height: CGFloat) -> CGFloat {
        height - frame.minY + Metrics.gap
    }
}
