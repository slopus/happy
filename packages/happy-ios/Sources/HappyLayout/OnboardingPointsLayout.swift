import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A few short points as one compact block, each an icon and a line:
/// Meet your Chief of Staff's three. The icons in one column, every line
/// starting together after it; a line that wraps (large text) wraps under
/// its own words, and its icon stays centred on its first line.
///
///     ◎  Gets to know you and how you work
///     14
///     ⚒  Sets up repos, computers and tools
///
/// Frames are in the block's own space, from its top left; the block is as
/// wide as its widest point and never wider than `width`. `centred(in:)`
/// places it across a wider column.
public struct OnboardingPointsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let icon: CGFloat = 24
        /// An icon to its line.
        public static let iconGap: CGFloat = 12
        /// One point to the next.
        public static let pointGap: CGFloat = 14
    }

    public struct Point: Equatable, Sendable {
        public var icon: CGRect
        public var text: CGRect

        public init(icon: CGRect, text: CGRect) {
            self.icon = icon
            self.text = text
        }
    }

    public var points: [Point]
    public var size: CGSize

    /// `words`: each point's line, in order; `firstLine`: the height of
    /// one line of them, which each icon is centred on.
    public init(width: CGFloat, words: [Measurable], firstLine: CGFloat) {
        typealias M = Metrics
        let textX = M.icon + M.iconGap
        let sizes = words.map { $0.size(fitting: max(0, width - textX)) }
        var points: [Point] = []
        var y: CGFloat = 0
        for (index, size) in sizes.enumerated() {
            if index > 0 { y += M.pointGap }
            let line = min(firstLine, size.height)
            let lift = max(0, M.icon - line) / 2
            let text = CGRect(x: textX, y: y + lift, width: size.width, height: size.height)
            let icon = CGRect(x: 0, y: y + max(0, line - M.icon) / 2, width: M.icon, height: M.icon)
            points.append(Point(icon: icon, text: text))
            y = max(icon.maxY, text.maxY)
        }
        self.points = points
        size = CGSize(width: sizes.isEmpty ? 0 : textX + (sizes.map(\.width).max() ?? 0), height: y)
    }

    /// The points with the block centred across `width`, its top at `y`.
    public func centred(in width: CGFloat, y: CGFloat = 0) -> [Point] {
        let x = max(0, (width - size.width) / 2)
        return points.map { Point(icon: $0.icon.offsetBy(dx: x, dy: y), text: $0.text.offsetBy(dx: x, dy: y)) }
    }
}

/// Meet your Chief of Staff's picture: the rounded square home's rows draw
/// it in (`Metrics.pictureRadius` on `Metrics.mark`), at the page's size.
public enum ChiefAvatarShape {
    public static func radius(side: CGFloat) -> CGFloat {
        side * Metrics.pictureRadius / Metrics.mark
    }
}
