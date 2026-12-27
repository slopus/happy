import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Home beside a vertical bar (an iPhone Duo's, under its clock).
public enum HomeRail {
    /// Folded, a Duo is 466 across its shorter side; open, 669.
    public static let compactBelow: CGFloat = 600

    /// Whether home has too little room for a header of its own beside the
    /// bar: the account's picture and search are then buttons up the bar,
    /// and the list has the whole height. By the shorter side, so turning
    /// the phone changes nothing.
    public static func isCompact(size: CGSize) -> Bool {
        min(size.width, size.height) < compactBelow
    }
}
