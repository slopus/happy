import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// How far a message starts from its place when its row takes another
/// width in an animation, so nothing leaps in the first frame: the edge it
/// stands by is where it was.
public enum ChatRowSlide {
    /// - Parameters:
    ///   - before: what the message covered in the row at its old width.
    ///   - after: what it covers at the new one, `width`.
    public static func offset(from before: CGRect, to after: CGRect, width: CGFloat) -> CGFloat {
        guard !before.isNull, !after.isNull else { return 0 }
        // A bubble at the row's right side keeps to that side; anything
        // else, the full width included, to where it starts. A centred
        // label is as wide as it was, so either edge says the same.
        let trailing = after.minX - (width - after.maxX) > 0.5
        return trailing ? before.maxX - after.maxX : before.minX - after.minX
    }

    /// Whether the message is on other lines at the new width.
    public static func rewraps(from before: CGRect, to after: CGRect) -> Bool {
        !before.isNull && !after.isNull && (abs(before.height - after.height) > 0.5 || abs(before.width - after.width) > 0.5)
    }
}
