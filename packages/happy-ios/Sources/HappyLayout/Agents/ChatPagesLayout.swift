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

/// The strip over the composer while the transcript is swiped away: the
/// agent's working line at its leading end, and how many replies came
/// since at its trailing end, the card's width, `Metrics.gap` above it.
public struct ChatAwayStripLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 40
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
