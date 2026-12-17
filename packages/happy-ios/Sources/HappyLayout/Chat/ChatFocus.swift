import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Opening a conversation on one message (a mention, a link to it): the
/// message stands in the middle of what shows, or at its top when it is
/// taller, and a band behind it lights up and fades once.
public enum ChatFocus {
    /// The band's whole life, in seconds.
    public static let glowDuration: Double = 2.2
    /// Its opacity over that life: in fast, held, out slowly.
    public static let glowValues: [Float] = [0, 1, 1, 0]
    public static let glowKeyTimes: [Double] = [0, 0.1, 0.45, 1]
    /// How strongly it tints the row at its height.
    public static let glowAlpha: CGFloat = 0.14
    public static let cornerRadius: CGFloat = 14
    /// Its inset from the row's edges.
    static let inset = CGSize(width: 6, height: 1)

    /// Where the row's top stands below the top of what shows.
    public static func top(rowHeight: CGFloat, visibleHeight: CGFloat) -> CGFloat {
        max(0, (visibleHeight - rowHeight) / 2).rounded()
    }

    /// The band in a row of `bounds`.
    public static func band(in bounds: CGRect) -> CGRect {
        bounds.insetBy(dx: inset.width, dy: inset.height)
    }
}
