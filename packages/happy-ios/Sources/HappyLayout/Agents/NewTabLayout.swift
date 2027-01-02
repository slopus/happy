import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The New Tab page and the channel and DM pickers it opens: plain
/// full-width rows from the top, each a picture and a name: over one line
/// of what it does, on the page; with a chevron and a hairline from where
/// the words start, in the pickers (drawn below). On a wide window the rows are held to a column in its
/// middle; the page itself scrolls across the whole width.
///
///     bar ─────────────────────────
///      ◉  Thread                ›
///         What it does
///         ─────────────────────
///      ◉  Channel               ›
///         …
public struct NewTabLayout: Equatable, Sendable {
    public enum Metrics {
        /// A row's picture from its left, and its chevron from its right.
        public static let side: CGFloat = 16
        public static let maxWidth: CGFloat = 560
        /// Over the first row and under the last.
        public static let top: CGFloat = 4
        public static let bottom: CGFloat = 8
        /// A row's animated emoji, and a picker row's glyph in its square.
        public static let icon: CGFloat = 30
        public static let glyph: CGFloat = 20
        public static let iconToText: CGFloat = 14
        public static var textX: CGFloat { side + icon + iconToText }
        public static let leastRow: CGFloat = 56
        public static let rowPadding: CGFloat = 8
        public static let nameToDetail: CGFloat = 1
        /// The chevron's square, or a row's spinner's.
        public static let accessory: CGFloat = 20
        public static let chevron: CGFloat = 16
        public static let textToAccessory: CGFloat = 12
        /// "Recent" and "People" in a picker.
        public static let leastSection: CGFloat = 32
        public static let sectionPadding: CGFloat = 8
    }

    /// The rows, in the content.
    public var rows: [CGRect]
    public var contentHeight: CGFloat

    /// `count` rows in a page `width` wide, clear of the safe area's `sides`.
    public init(width: CGFloat, sides: LayoutInsets = .zero, rowHeight: CGFloat = Metrics.leastRow, count: Int) {
        let column = Self.column(width: width, sides: sides)
        rows = (0..<max(0, count)).map { CGRect(x: column.minX, y: Metrics.top + CGFloat($0) * rowHeight, width: column.width, height: rowHeight) }
        contentHeight = Metrics.top + CGFloat(max(0, count)) * rowHeight + Metrics.bottom
    }

    /// Where rows stand across `width`: what the safe area's `sides` leave
    /// of it, at most `maxWidth`, in its middle. Its height is nothing.
    public static func column(width: CGFloat, sides: LayoutInsets = .zero) -> CGRect {
        let band = sides.sides(of: CGSize(width: width, height: 0))
        let held = max(0, min(Metrics.maxWidth, band.width))
        return CGRect(x: (band.minX + (band.width - held) / 2).rounded(.down), y: 0, width: held, height: 0)
    }

    /// Every row's height, for the lines its name and what it does are drawn in.
    public static func rowHeight(name: CGFloat, detail: CGFloat) -> CGFloat {
        typealias M = Metrics
        return max(M.leastRow, 2 * M.rowPadding + ceil(name) + M.nameToDetail + ceil(detail))
    }

    /// "Recent" or "People" in a picker.
    public static func sectionHeight(line: CGFloat) -> CGFloat {
        max(Metrics.leastSection, 2 * Metrics.sectionPadding + ceil(line))
    }

    /// A row's picture, a `glyph` in its middle, its name over one line of
    /// what it does (alone without one), the chevron at its end, and the
    /// separator at its foot, one `pixel` high from where the words start.
    /// Without an accessory (the page's rows) the words run to the row's side,
    /// or to the `countWidth` held at its end for a count, there or not: its
    /// coming and going moves and cuts nothing.
    public static func row(size: CGSize, name: CGFloat, detail: CGFloat? = nil, hasAccessory: Bool = true, countWidth: CGFloat = 0, pixel: CGFloat) -> (icon: CGRect, glyph: CGRect, name: CGRect, detail: CGRect, accessory: CGRect, count: CGRect, separator: CGRect) {
        typealias M = Metrics
        let icon = CGRect(x: M.side, y: ((size.height - M.icon) / 2).rounded(.down), width: M.icon, height: M.icon)
        let glyph = CGRect(x: icon.minX + (M.icon - M.glyph) / 2, y: icon.minY + (M.icon - M.glyph) / 2, width: M.glyph, height: M.glyph)
        let accessory = CGRect(x: size.width - M.side - M.accessory, y: ((size.height - M.accessory) / 2).rounded(.down), width: M.accessory, height: M.accessory)
        let count = CGRect(x: size.width - M.side - countWidth, y: 0, width: countWidth, height: size.height)
        let end = hasAccessory ? accessory.minX - M.textToAccessory : countWidth > 0 ? count.minX - M.textToAccessory : size.width - M.side
        let width = max(0, end - M.textX)
        let nameHeight = ceil(name), detailHeight = ceil(detail ?? 0)
        let block = nameHeight + (detail == nil ? 0 : M.nameToDetail + detailHeight)
        let nameFrame = CGRect(x: M.textX, y: ((size.height - block) / 2).rounded(.down), width: width, height: nameHeight)
        let detailFrame = CGRect(x: M.textX, y: nameFrame.maxY + M.nameToDetail, width: width, height: detailHeight)
        let separator = CGRect(x: M.textX, y: size.height - pixel, width: max(0, size.width - M.side - M.textX), height: pixel)
        return (icon, glyph, nameFrame, detailFrame, accessory, count, separator)
    }

    /// A picker section's words, at the foot of its room.
    public static func section(size: CGSize, line: CGFloat) -> CGRect {
        typealias M = Metrics
        return CGRect(x: M.side, y: size.height - M.sectionPadding - ceil(line), width: max(0, size.width - 2 * M.side), height: ceil(line))
    }
}
