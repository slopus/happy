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

/// The tabs under the composer: a small glass capsule of icons, no
/// titles, centred, the shown page's on a pill as a tab bar's; it reaches
/// into the bottom safe area by `Metrics.intoSafeArea` so it stays short.
public struct ChatPagesTabsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let capsule: CGFloat = 40
        public static let inset: CGFloat = 2
        public static let button: CGFloat = 46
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

    public init(width: CGFloat, count: Int, safeBottom: CGFloat) {
        typealias M = Metrics
        height = M.capsule + max(0, safeBottom - M.intoSafeArea)
        let capsuleWidth = CGFloat(count) * M.button + 2 * M.inset
        capsule = CGRect(x: (width - capsuleWidth) / 2, y: 0, width: capsuleWidth, height: M.capsule)
        buttons = (0..<count).map { CGRect(x: M.inset + CGFloat($0) * M.button, y: M.inset, width: M.button, height: M.capsule - 2 * M.inset) }
    }

    /// The dot over a button whose icon is centred in it.
    public static func dot(button: CGRect) -> CGRect {
        typealias M = Metrics
        return CGRect(x: button.midX + M.dotOffset.x - M.dot / 2, y: button.midY + M.dotOffset.y - M.dot / 2, width: M.dot, height: M.dot)
    }
}

/// The strip over the composer while the transcript is swiped away: the
/// agent's working line at its leading end, and how many replies came
/// since at its trailing end, the card's width, `Metrics.gap` above it.
public struct ChatAwayStripLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 32
        public static let gap: CGFloat = 8
        /// The count's side inset, as the working line's (`WorkingLayout.Metrics.side`).
        public static let side: CGFloat = 16
        /// The working line's row inside the strip.
        public static let working: CGFloat = 36
    }

    /// In the screen.
    public var frame: CGRect
    /// In the strip.
    public var working: CGRect
    public var count: CGRect?

    /// `count` is the count's measured width, nil without one.
    public init(card: CGRect, count: CGFloat?) {
        typealias M = Metrics
        frame = CGRect(x: card.minX, y: card.minY - M.gap - M.height, width: card.width, height: M.height)
        let rowY = (M.height - M.working) / 2
        if let count {
            let countFrame = CGRect(x: card.width - M.side - count, y: rowY, width: count, height: M.working)
            self.count = countFrame
            working = CGRect(x: 0, y: rowY, width: max(0, countFrame.minX), height: M.working)
        } else {
            self.count = nil
            working = CGRect(x: 0, y: rowY, width: card.width, height: M.working)
        }
    }

    /// Where the pages beside the chat end, from the screen's foot: over
    /// the strip, as the transcript ends over the card.
    public func pagesBottom(height: CGFloat) -> CGFloat {
        height - frame.minY + Metrics.gap
    }
}
