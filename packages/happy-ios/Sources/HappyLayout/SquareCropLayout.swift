import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The square crop a picture that isn't square goes through before it is
/// uploaded as a task's, Space's, channel's, bot's or person's picture:
///
///     ┌──────────────────────────┐
///     │ dimmed                   │
///     │  ┌────────────────────┐  │
///     │  │ the square window, │  │  the picture pans and pinches
///     │  │ inset a side       │  │  under it, always covering it
///     │  └────────────────────┘  │
///     │ Cancel            Choose │  44 high, above the safe area
///     └──────────────────────────┘
public struct SquareCropLayout: Equatable, Sendable {
    public enum Metrics {
        public static let inset: CGFloat = 16
        public static let bar: CGFloat = 44
        public static let barGap: CGFloat = 12
        public static let buttonWidth: CGFloat = 96
        /// What is sent: at most this many pixels a side.
        public static let maxSide: CGFloat = 1024
        /// How far in the picture may be pinched past covering the window.
        public static let maxZoom: CGFloat = 6
    }

    public var window: CGRect
    public var cancel: CGRect
    public var choose: CGRect

    public init(size: CGSize, safe: LayoutInsets) {
        typealias M = Metrics
        let sides = safe.sides(of: size)
        let barY = size.height - max(0, safe.bottom) - M.bar - M.barGap
        cancel = CGRect(x: sides.minX + M.inset, y: barY, width: M.buttonWidth, height: M.bar)
        choose = CGRect(x: sides.maxX - M.inset - M.buttonWidth, y: barY, width: M.buttonWidth, height: M.bar)
        let top = max(0, safe.top) + M.inset
        let room = CGSize(width: max(0, sides.width - 2 * M.inset), height: max(0, barY - M.barGap - top))
        let side = min(room.width, room.height).rounded(.down)
        window = CGRect(x: (sides.minX + (sides.width - side) / 2).rounded(), y: (top + (room.height - side) / 2).rounded(), width: side, height: side)
    }
}

/// The crop's arithmetic, in the picture's own pixels.
public enum SquareCrop {
    /// Whether a picture `size` needs cropping at all.
    public static func isSquare(_ size: CGSize) -> Bool { size.width.rounded() == size.height.rounded() }

    /// The zoom at which a picture `size` just covers a window `side` across.
    public static func coverZoom(_ size: CGSize, side: CGFloat) -> CGFloat {
        let short = min(size.width, size.height)
        return short > 0 ? side / short : 1
    }

    /// Where the picture starts: covering the window, centred.
    public static func centred(_ size: CGSize, side: CGFloat) -> CGPoint {
        let zoom = coverZoom(size, side: side)
        return CGPoint(x: ((size.width * zoom - side) / 2).rounded(), y: ((size.height * zoom - side) / 2).rounded())
    }

    /// The square of the picture the window shows: `offset` is how far the
    /// picture, drawn `zoom` times its size, is moved under the window.
    /// Always inside the picture, on whole pixels.
    public static func visible(_ size: CGSize, side: CGFloat, zoom: CGFloat, offset: CGPoint) -> CGRect {
        let short = min(size.width, size.height)
        let crop = min(short, side / max(zoom, .leastNonzeroMagnitude)).rounded()
        let x = min(max(0, offset.x / zoom), size.width - crop).rounded()
        let y = min(max(0, offset.y / zoom), size.height - crop).rounded()
        return CGRect(x: x, y: y, width: crop, height: crop)
    }

    /// The side sent for a crop `crop` pixels across: as it is, or at most
    /// `SquareCropLayout.Metrics.maxSide`.
    public static func output(_ crop: CGFloat, maxSide: CGFloat = SquareCropLayout.Metrics.maxSide) -> CGFloat {
        max(1, min(maxSide, crop).rounded(.down))
    }
}
