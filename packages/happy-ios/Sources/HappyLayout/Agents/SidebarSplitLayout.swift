import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Two items split into one row of a card (desktop's split tabs, side by
/// side there): the whole row in two equal halves with a hairline between
/// them, each its item's mark and name. A tap opens the half it is on.
public enum SidebarSplitLayout {
    /// The hairline's room above and below.
    public static let dividerInset: CGFloat = 12
    /// From the hairline to the trailing half's mark, and from the leading
    /// half's name to the hairline.
    public static let inset: CGFloat = 12
    /// From a half's mark to its name.
    public static let nameGap: CGFloat = 8
    /// Smaller than a row's own title: two share its width.
    public static let nameSize: CGFloat = 15

    /// The two halves of `box`, leading first, meeting on a whole pixel.
    public static func halves(in box: CGRect, scale: CGFloat = 3) -> [CGRect] {
        let middle = pixel(box.midX, scale)
        return [
            CGRect(x: box.minX, y: box.minY, width: middle - box.minX, height: box.height),
            CGRect(x: middle, y: box.minY, width: box.maxX - middle, height: box.height),
        ]
    }

    /// The hairline between them, a pixel wide.
    public static func divider(in box: CGRect, scale: CGFloat = 3) -> CGRect {
        CGRect(x: pixel(box.midX, scale), y: box.minY + dividerInset, width: 1 / max(1, scale), height: max(0, box.height - 2 * dividerInset))
    }

    /// Which half `point` is on: 0 leading, 1 trailing.
    public static func index(at point: CGPoint, in box: CGRect) -> Int { point.x < box.midX ? 0 : 1 }

    /// A half's mark: the leading one where any row's is.
    public static func mark(in half: CGRect, leading: Bool) -> CGRect {
        let side = Metrics.mark
        return CGRect(x: half.minX + (leading ? GroupedSidebarMetrics.markInset : inset), y: half.midY - side / 2, width: side, height: side)
    }

    /// Where what its item's row says stands (a working signal, a question,
    /// a new item's dot): the trailing one where any row's does.
    public static func badge(in half: CGRect, leading: Bool) -> CGRect {
        SidebarLayout.statusSlot(box: half, activityRight: half.maxX - (leading ? inset : GroupedSidebarMetrics.markInset))
    }

    /// A half's name, as tall as the row, up to its badge if it has one.
    public static func name(in half: CGRect, leading: Bool, hasBadge: Bool) -> CGRect {
        let x = mark(in: half, leading: leading).maxX + nameGap
        let badge = badge(in: half, leading: leading)
        let end = hasBadge ? badge.minX - Metrics.statusGap : badge.maxX
        return CGRect(x: x, y: half.minY, width: max(0, end - x), height: half.height)
    }

    private static func pixel(_ value: CGFloat, _ scale: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
}
