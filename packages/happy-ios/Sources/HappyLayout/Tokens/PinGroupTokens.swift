import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

extension GroupedSidebarMetrics {
    /// A pin group's icon in its heading: a square on the title's line,
    /// where a top-level mark starts, the title after it.
    public static let headingMark: CGFloat = 18
    public static let headingMarkGap: CGFloat = 6
    /// The icon's glyph inside that square.
    public static let headingMarkGlyph: CGFloat = 15
    /// A picture's rounding there.
    public static let headingMarkRadius: CGFloat = 4
}
