import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

extension CGRect {
    /// Whether `other` lies inside, edge by edge as Darwin compares them.
    /// Foundation's `contains` on Linux compares the rebuilt union for
    /// equality instead, and one rounding in its width says no to a
    /// rectangle that is inside.
    func holds(_ other: CGRect, within slack: CGFloat = 0) -> Bool {
        minX - slack <= other.minX && other.maxX <= maxX + slack && minY - slack <= other.minY && other.maxY <= maxY + slack
    }
}
