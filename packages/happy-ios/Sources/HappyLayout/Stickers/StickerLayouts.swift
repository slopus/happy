import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A sticker's place, made from its size alone, before any of its bytes.
public enum StickerLayout {
    /// `width` × `height` pixels at `side` along the longer one, in no more
    /// than `available` across, on whole points.
    public static func size(width: CGFloat, height: CGFloat, side: CGFloat = StickerMetrics.side, available: CGFloat = .greatestFiniteMagnitude) -> CGSize {
        guard width > 0, height > 0 else { return CGSize(width: min(side, available), height: min(side, available)) }
        let scale = min(side / max(width, height), max(0, available) / width)
        return CGSize(width: max(1, (width * scale).rounded()), height: max(1, (height * scale).rounded()))
    }

    /// The whole drawing round a sticker at `frame`: its line and shadow too.
    public static func drawing(_ frame: CGRect) -> CGRect {
        frame.insetBy(dx: -StickerMetrics.outset, dy: -StickerMetrics.outset)
    }

    /// The picture in a drawing that is `bounds`.
    public static func picture(in bounds: CGRect) -> CGRect {
        let outset = StickerMetrics.outset
        guard bounds.width > 2 * outset, bounds.height > 2 * outset else { return CGRect(x: bounds.midX, y: bounds.midY, width: 0, height: 0) }
        return bounds.insetBy(dx: outset, dy: outset)
    }

    /// A sticker centred in `box`, as large as fits.
    public static func fit(width: CGFloat, height: CGFloat, in box: CGRect) -> CGRect {
        guard width > 0, height > 0 else { return box }
        let scale = min(box.width / width, box.height / height)
        let size = CGSize(width: (width * scale).rounded(), height: (height * scale).rounded())
        return CGRect(x: box.minX + ((box.width - size.width) / 2).rounded(), y: box.minY + ((box.height - size.height) / 2).rounded(), width: size.width, height: size.height)
    }

    /// The preview of a held sticker over the conversation in `bounds`: the
    /// picture centred, its emoji over it.
    public static func preview(width: CGFloat, height: CGFloat, in bounds: CGRect) -> (picture: CGRect, emoji: CGRect) {
        typealias M = StickerMetrics
        let line = (M.previewEmoji * 1.3).rounded(.up)
        let side = max(1, min(M.preview, bounds.width - 2 * M.packInset, bounds.height - 2 * M.packInset - line - M.previewGap))
        let size = size(width: width, height: height, side: side)
        let top = bounds.minY + ((bounds.height - size.height - line - M.previewGap) / 2).rounded()
        let picture = CGRect(x: bounds.minX + ((bounds.width - size.width) / 2).rounded(), y: top + line + M.previewGap, width: size.width, height: size.height)
        return (picture, CGRect(x: bounds.minX, y: top, width: bounds.width, height: line))
    }
}

/// The panel in the keyboard's place:
///
///     ┌ strip 44: what the grid holds, one icon a section ─┐
///     │ grid, scrolls                                      │
///     ├ [      Emoji │ Stickers      ]                 [⌫] ┤ 44
///     └ safe area ─────────────────────────────────────────┘
public struct StickerPanelLayout: Equatable, Sendable {
    public var strip: CGRect
    public var grid: CGRect
    public var bar: CGRect
    /// The two tabs, one shape round both.
    public var tabs: CGRect
    public var emojiTab: CGRect
    public var stickersTab: CGRect
    public var delete: CGRect

    public init(size: CGSize, safe: LayoutInsets) {
        typealias M = StickerMetrics
        let sides = safe.sides(of: size)
        let bottom = max(0, size.height - safe.bottom)
        strip = CGRect(x: sides.minX, y: 0, width: sides.width, height: M.strip)
        bar = CGRect(x: sides.minX, y: max(M.strip, bottom - M.tabs), width: sides.width, height: M.tabs)
        grid = CGRect(x: sides.minX, y: M.strip, width: sides.width, height: max(0, bar.minY - M.strip))
        let width = min(2 * M.tabWidth, max(0, sides.width - 2 * (M.tabs + M.stripInset)))
        tabs = CGRect(x: sides.minX + ((sides.width - width) / 2).rounded(), y: bar.minY + (M.tabs - M.tabHeight) / 2, width: width, height: M.tabHeight)
        // In the shape round both.
        emojiTab = CGRect(x: 0, y: 0, width: width / 2, height: M.tabHeight)
        stickersTab = emojiTab.offsetBy(dx: width / 2, dy: 0)
        delete = CGRect(x: sides.maxX - M.stripInset - M.tabs, y: bar.minY, width: M.tabs, height: M.tabs)
    }

    /// How tall the panel is, safe area included, on a shape of screen no
    /// keyboard was seen on yet (`KeyboardHeights`): what the system's own
    /// has there with its suggestions, as measured on iOS 27: a phone on its
    /// side, one with a home button, a narrow and a wide one; an iPad's with
    /// its shortcuts bar.
    public static func estimate(size: CGSize, safeBottom: CGFloat) -> CGFloat {
        // A closed foldable: wide for its height, its keys lower.
        let squat = max(size.width, size.height) < 1.6 * min(size.width, size.height)
        let keys: CGFloat
        if min(size.width, size.height) >= 700 {
            if min(size.width, size.height) >= 1000 {
                keys = size.width > size.height ? 478 : 383
            } else {
                keys = size.width > size.height ? 408 : 320
            }
        } else if size.width > size.height {
            // An open foldable, 951 by 669, has taller keys than a closed one.
            keys = safeBottom == 0 ? 206 : squat ? (size.height >= 600 ? 230 : 196) : 204
        } else if safeBottom == 0 {
            keys = 260
        } else {
            keys = squat ? 270 : size.width >= 414 ? 313 : StickerMetrics.panelHeight
        }
        return min(keys + safeBottom, (size.height * 0.6).rounded())
    }
}

/// The strip's icons, and where it scrolls to keep the lit one in view.
public struct StickerStripLayout: Equatable, Sendable {
    public var buttons: [CGRect]
    public var contentWidth: CGFloat

    public init(count: Int) {
        typealias M = StickerMetrics
        buttons = (0..<max(0, count)).map {
            CGRect(x: M.stripInset + CGFloat($0) * (M.stripButton + M.stripGap), y: (M.strip - M.stripButton) / 2, width: M.stripButton, height: M.stripButton)
        }
        contentWidth = buttons.last.map { $0.maxX + M.stripInset } ?? 0
    }

    /// An icon in its button.
    public static let icon = CGRect(x: (StickerMetrics.stripButton - StickerMetrics.stripIcon) / 2, y: (StickerMetrics.stripButton - StickerMetrics.stripIcon) / 2,
                                    width: StickerMetrics.stripIcon, height: StickerMetrics.stripIcon)

    public func offset(showing index: Int, width: CGFloat) -> CGFloat {
        guard buttons.indices.contains(index) else { return 0 }
        return min(max(0, contentWidth - width), max(0, (buttons[index].midX - width / 2).rounded()))
    }
}

/// The panel's grid, and the pack page's: sections under headings, their
/// cells in as many columns as fit, stretched to fill the row.
public struct StickerGridLayout: Equatable, Sendable {
    public struct Style: Equatable, Sendable {
        public var cell: CGFloat
        public var gap: CGFloat
        public var inset: CGFloat
        public var header: CGFloat
        /// Never fewer columns than this.
        public var least: Int

        public init(cell: CGFloat, gap: CGFloat, inset: CGFloat, header: CGFloat, least: Int = 4) {
            self.cell = cell
            self.gap = gap
            self.inset = inset
            self.header = header
            self.least = least
        }

        public static let stickers = Style(cell: StickerMetrics.cell, gap: StickerMetrics.gridGap, inset: StickerMetrics.gridInset, header: StickerMetrics.header)
        public static let emoji = Style(cell: StickerMetrics.emojiCell, gap: 0, inset: StickerMetrics.gridInset, header: StickerMetrics.header, least: 6)
        public static let pack = Style(cell: StickerMetrics.packCell, gap: StickerMetrics.packGap, inset: StickerMetrics.packInset, header: 0)
    }

    public struct Section: Equatable, Sendable {
        /// Empty where the style has none.
        public var header: CGRect
        public var firstCell: CGPoint
        public var count: Int
        public var maxY: CGFloat
    }

    public var style: Style
    public var columns: Int
    public var side: CGFloat
    /// The search field, over everything; nil without one.
    public var search: CGRect?
    public var sections: [Section]
    /// The line at the end.
    public var footer: CGRect?
    public var contentHeight: CGFloat

    public init(width: CGFloat, counts: [Int], style: Style, top: CGFloat = 0, searches: Bool = false, footer footerHeight: CGFloat? = nil) {
        typealias M = StickerMetrics
        self.style = style
        let inner = max(0, width - 2 * style.inset)
        columns = max(style.least, Int(((inner + style.gap) / (style.cell + style.gap)).rounded(.down)))
        side = max(0, ((inner - CGFloat(columns - 1) * style.gap) / CGFloat(columns)).rounded(.down))
        var y = top
        if searches {
            search = CGRect(x: style.inset, y: y + M.searchGap, width: inner, height: M.search)
            y += M.searchGap + M.search
        } else {
            search = nil
        }
        // What the whole points leave goes between the edges, evenly.
        let used = CGFloat(columns) * side + CGFloat(columns - 1) * style.gap
        let x = style.inset + ((inner - used) / 2).rounded(.down)
        var sections: [Section] = []
        for count in counts {
            let header = CGRect(x: style.inset, y: y, width: inner, height: style.header)
            y += style.header
            let first = CGPoint(x: x, y: y)
            let rows = (max(0, count) + columns - 1) / columns
            if rows > 0 { y += CGFloat(rows) * side + CGFloat(rows - 1) * style.gap }
            sections.append(Section(header: header, firstCell: first, count: count, maxY: y))
        }
        self.sections = sections
        if let footerHeight {
            footer = CGRect(x: style.inset, y: y, width: inner, height: footerHeight)
            y += footerHeight
        } else {
            footer = nil
        }
        contentHeight = y + style.inset
    }

    public func cell(_ index: Int, in section: Int) -> CGRect {
        let first = sections[section].firstCell
        let step = side + style.gap
        return CGRect(x: first.x + CGFloat(index % columns) * step, y: first.y + CGFloat(index / columns) * step, width: side, height: side)
    }

    /// The cells of `section` that `rect` shows any of.
    public func cells(in rect: CGRect, section: Int) -> Range<Int> {
        let place = sections[section]
        guard place.count > 0, rect.maxY > place.firstCell.y, rect.minY < place.maxY else { return 0..<0 }
        let step = side + style.gap
        let first = max(0, Int(((rect.minY - place.firstCell.y) / step).rounded(.down))) * columns
        let last = (Int(((rect.maxY - place.firstCell.y) / step).rounded(.down)) + 1) * columns
        return min(first, place.count)..<min(max(first, last), place.count)
    }

    /// The section a grid scrolled to `offset` is in: the strip lights it.
    public func section(at offset: CGFloat) -> Int {
        max(0, sections.lastIndex { $0.header.minY <= offset + 1 } ?? 0)
    }

    /// Where the grid scrolls for `section` to stand at its top, or at its
    /// end; the first one shows the search field over it too.
    public func offset(of section: Int, viewport: CGFloat) -> CGFloat {
        guard sections.indices.contains(section), section > 0 else { return 0 }
        return max(0, min(sections[section].header.minY, contentHeight - viewport))
    }
}

/// The stickers offered over the composer for a draft of one emoji: a card
/// as wide as they need, up to the composer's.
public struct StickerOfferLayout: Equatable, Sendable {
    public var frame: CGRect
    /// In the card's scrolling content.
    public var cells: [CGRect]
    public var contentWidth: CGFloat

    public init(card: CGRect, count: Int, top: CGFloat) {
        typealias M = StickerMetrics
        cells = (0..<max(0, count)).map {
            CGRect(x: M.offerPadding + CGFloat($0) * (M.offer + M.offerPadding), y: M.offerPadding, width: M.offer, height: M.offer)
        }
        contentWidth = cells.last.map { $0.maxX + M.offerPadding } ?? 0
        let bottom = card.minY - SlashPaletteLayout.gap
        let height = cells.isEmpty ? 0 : M.offer + 2 * M.offerPadding
        // Too little room over the composer for one: none.
        guard bottom - height >= top else {
            frame = CGRect(x: card.minX, y: bottom, width: 0, height: 0)
            return
        }
        frame = CGRect(x: card.minX, y: bottom - height, width: min(card.width, contentWidth), height: height)
    }
}
