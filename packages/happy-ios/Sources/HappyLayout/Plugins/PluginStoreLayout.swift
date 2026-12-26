import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// The Plugin Store on a phone, as the App Store lays out apps: a listing of
// shelves with one row per plugin (squircle icon, name, tagline, pill
// button), featured cards that scroll sideways, and a plugin's page (big
// icon and button, facts that scroll sideways, phone previews, what agents
// can do, about, information).

/// The pill every plugin wears: Install, Open, Configure, or a spinner.
///
///     ( Install )   16 each side, 30 tall, at least 74 wide
public struct PluginPillLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 30
        public static let padding: CGFloat = 16
        public static let minWidth: CGFloat = 74
        /// The page's main button is a size up.
        public static let largeHeight: CGFloat = 34
        public static let largeMinWidth: CGFloat = 96
    }

    public var size: CGSize
    /// In the pill's coordinates.
    public var label: CGRect

    public init(label: CGSize, large: Bool = false) {
        typealias M = Metrics
        let height = large ? M.largeHeight : M.height
        let width = max(large ? M.largeMinWidth : M.minWidth, ceil(label.width) + M.padding * 2)
        size = CGSize(width: width, height: height)
        self.label = CGRect(x: ((width - label.width) / 2).rounded(), y: ((height - label.height) / 2).rounded(), width: label.width, height: label.height)
    }
}

/// One plugin in a shelf.
///
///     |20| icon 60 |12| Name                       |12| ( Open ) |20|
///                       Tagline, at most two lines
///                       ───────────────────────────────────────────── hairline
public struct PluginRowLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let icon: CGFloat = 60
        /// Continuous corners, as the App Store rounds an app's icon.
        public static let iconRadius: CGFloat = 13.5
        public static let gap: CGFloat = 12
        public static let padding: CGFloat = 12
        public static let lineGap: CGFloat = 2
    }

    public var size: CGSize
    public var icon: CGRect
    public var title: CGRect
    public var tagline: CGRect?
    /// Nil where there is nothing to install or open; the words then run to the margin.
    public var pill: CGRect?
    public var separator: CGRect?

    public init(width: CGFloat, title: Measurable, tagline: Measurable?, pill: CGSize?, separator: Bool, hairline: CGFloat = 1.0 / 3) {
        typealias M = Metrics
        let width = max(0, width)
        let textX = M.margin + M.icon + M.gap
        let pillX = width - M.margin - (pill?.width ?? 0)
        let textWidth = max(0, pillX - (pill == nil ? 0 : M.gap) - textX)
        let titleSize = title.size(fitting: textWidth)
        let taglineSize = tagline?.size(fitting: textWidth)
        let textHeight = titleSize.height + (taglineSize.map { $0.height + M.lineGap } ?? 0)
        let height = max(M.icon, textHeight) + M.padding * 2
        icon = CGRect(x: M.margin, y: ((height - M.icon) / 2).rounded(), width: M.icon, height: M.icon)
        let top = ((height - textHeight) / 2).rounded()
        self.title = CGRect(x: textX, y: top, width: textWidth, height: titleSize.height)
        self.tagline = taglineSize.map { CGRect(x: textX, y: top + titleSize.height + M.lineGap, width: textWidth, height: $0.height) }
        self.pill = pill.map { CGRect(x: pillX, y: ((height - $0.height) / 2).rounded(), width: $0.width, height: $0.height) }
        self.separator = separator ? CGRect(x: textX, y: height - hairline, width: max(0, width - textX), height: hairline) : nil
        size = CGSize(width: width, height: height)
    }
}

/// A featured plugin's card: its picture filling the card, the eyebrow
/// and headline over it, and a bar along its foot with the plugin's row.
///
///     ╭──────────────────────────────╮
///     │ NEW THIS WEEK                │  20 in
///     │ Pictures, made right         │
///     │ in the chat        [picture] │
///     ├──────────────────────────────┤
///     │ icon 44  Image       (Install)│  bar 76
///     │          Make and edit…      │
///     ╰──────────────────────────────╯
public struct PluginFeaturedCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 300
        public static let radius: CGFloat = 20
        public static let padding: CGFloat = 20
        public static let eyebrowGap: CGFloat = 6
        public static let bar: CGFloat = 76
        public static let barIcon: CGFloat = 44
        public static let barIconRadius: CGFloat = 10
        public static let barGap: CGFloat = 12
    }

    public var size: CGSize
    public var eyebrow: CGRect
    public var headline: CGRect
    /// The whole card: the picture is drawn to fill it, under the words.
    public var picture: CGRect
    public var bar: CGRect
    /// In the card's coordinates, like the rest.
    public var icon: CGRect
    public var title: CGRect
    public var tagline: CGRect
    public var pill: CGRect

    public init(width: CGFloat, eyebrow: Measurable, headline: Measurable, title: Measurable, tagline: Measurable, pill: CGSize) {
        typealias M = Metrics
        let width = max(0, width)
        let inner = max(0, width - M.padding * 2)
        let eyebrowSize = eyebrow.size(fitting: inner)
        self.eyebrow = CGRect(x: M.padding, y: M.padding, width: inner, height: eyebrowSize.height)
        let headlineRoom = max(0, M.height - M.bar - self.eyebrow.maxY - M.eyebrowGap - M.padding)
        let headlineSize = headline.size(fitting: inner)
        self.headline = CGRect(x: M.padding, y: self.eyebrow.maxY + M.eyebrowGap, width: inner, height: min(headlineSize.height, headlineRoom))
        picture = CGRect(x: 0, y: 0, width: width, height: M.height)
        bar = CGRect(x: 0, y: M.height - M.bar, width: width, height: M.bar)
        icon = CGRect(x: M.padding, y: bar.minY + (M.bar - M.barIcon) / 2, width: M.barIcon, height: M.barIcon)
        self.pill = CGRect(x: width - M.padding - pill.width, y: bar.minY + ((M.bar - pill.height) / 2).rounded(), width: pill.width, height: pill.height)
        let textX = icon.maxX + M.barGap
        let textWidth = max(0, self.pill.minX - M.barGap - textX)
        let titleSize = title.size(fitting: textWidth)
        let taglineSize = tagline.size(fitting: textWidth)
        let top = bar.minY + ((M.bar - titleSize.height - taglineSize.height) / 2).rounded()
        self.title = CGRect(x: textX, y: top, width: textWidth, height: titleSize.height)
        self.tagline = CGRect(x: textX, y: self.title.maxY, width: textWidth, height: taglineSize.height)
        size = CGSize(width: width, height: M.height)
    }

    /// Cards in a row that scrolls sideways: each as wide as the screen
    /// less a peek of the next, 12 apart, 20 in from either end.
    public static func strip(width: CGFloat, count: Int) -> (cards: [CGRect], contentWidth: CGFloat) {
        let margin: CGFloat = 20, gap: CGFloat = 12
        let card = count > 1 ? max(0, width - margin * 2 - 16) : max(0, width - margin * 2)
        let frames = (0..<max(0, count)).map { CGRect(x: margin + CGFloat($0) * (card + gap), y: 0, width: card, height: Metrics.height) }
        return (frames, (frames.last?.maxX ?? 0) + margin)
    }
}

/// The listing, top to bottom: the tabs, the featured cards (Discover only),
/// then each shelf's title over its rows; or a line saying it is empty.
public struct PluginStoreListLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let top: CGFloat = 8
        public static let segments: CGFloat = 32
        public static let afterSegments: CGFloat = 20
        public static let afterFeatured: CGFloat = 12
        public static let shelfTop: CGFloat = 20
        public static let shelfTitleGap: CGFloat = 4
        public static let bottom: CGFloat = 24
        public static let emptyTop: CGFloat = 48
    }

    public struct Shelf {
        public var title: Measurable
        /// Each row's height, as `PluginRowLayout` makes it.
        public var rows: [CGFloat]
        public init(title: Measurable, rows: [CGFloat]) { self.title = title; self.rows = rows }
    }

    public struct LaidShelf: Equatable, Sendable {
        public var title: CGRect
        public var rows: [CGRect]
    }

    public var segments: CGRect
    /// The sideways strip the cards scroll in; nil without cards.
    public var featured: CGRect?
    public var shelves: [LaidShelf]
    public var empty: CGRect?
    public var contentHeight: CGFloat

    public init(width: CGFloat, featured: Bool, shelves: [Shelf], empty: Measurable?) {
        typealias M = Metrics
        let width = max(0, width)
        let inner = max(0, width - M.margin * 2)
        segments = CGRect(x: M.margin, y: M.top, width: inner, height: M.segments)
        var y = segments.maxY + M.afterSegments
        if featured {
            self.featured = CGRect(x: 0, y: y, width: width, height: PluginFeaturedCardLayout.Metrics.height)
            y += PluginFeaturedCardLayout.Metrics.height + M.afterFeatured
        } else {
            self.featured = nil
        }
        var laid: [LaidShelf] = []
        for (index, shelf) in shelves.enumerated() {
            if index > 0 || featured { y += M.shelfTop }
            let titleSize = shelf.title.size(fitting: inner)
            let title = CGRect(x: M.margin, y: y, width: inner, height: titleSize.height)
            y = title.maxY + M.shelfTitleGap
            var rows: [CGRect] = []
            for height in shelf.rows {
                rows.append(CGRect(x: 0, y: y, width: width, height: height))
                y += height
            }
            laid.append(LaidShelf(title: title, rows: rows))
        }
        self.shelves = laid
        if laid.isEmpty, let empty {
            let size = empty.size(fitting: inner)
            self.empty = CGRect(x: ((width - size.width) / 2).rounded(), y: y + M.emptyTop, width: size.width, height: size.height)
            y = self.empty!.maxY
        } else {
            self.empty = nil
        }
        contentHeight = y + M.bottom
    }
}

/// A plugin page's head, as the App Store heads an app's page.
///
///     |20| ╭icon╮ |16| Name (two lines at most)           |20|
///          │118 │      Tagline
///          │    │      Maker
///          ╰────╯      ( Configure )              (…)
///     |20| Note under it all, the page's width             |20|
public struct PluginHeaderLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let top: CGFloat = 12
        public static let icon: CGFloat = 118
        public static let iconRadius: CGFloat = 26.5
        public static let gap: CGFloat = 16
        public static let lineGap: CGFloat = 2
        public static let more: CGFloat = 30
        public static let noteGap: CGFloat = 12
        public static let bottom: CGFloat = 16
    }

    public var size: CGSize
    public var icon: CGRect
    public var title: CGRect
    public var tagline: CGRect?
    public var maker: CGRect
    public var button: CGRect
    /// The "…" that holds the rest (Remove, Sign Out); nil without it.
    public var more: CGRect?
    public var note: CGRect?

    public init(width: CGFloat, title: Measurable, tagline: Measurable?, maker: Measurable, button: CGSize, more: Bool, note: Measurable?) {
        typealias M = Metrics
        let width = max(0, width)
        icon = CGRect(x: M.margin, y: M.top, width: M.icon, height: M.icon)
        let textX = icon.maxX + M.gap
        let textWidth = max(0, width - M.margin - textX)
        let titleSize = title.size(fitting: textWidth)
        self.title = CGRect(x: textX, y: M.top, width: textWidth, height: titleSize.height)
        var y = self.title.maxY + M.lineGap
        if let tagline {
            let size = tagline.size(fitting: textWidth)
            self.tagline = CGRect(x: textX, y: y, width: textWidth, height: size.height)
            y = self.tagline!.maxY + M.lineGap
        } else {
            self.tagline = nil
        }
        let makerSize = maker.size(fitting: textWidth)
        self.maker = CGRect(x: textX, y: y, width: textWidth, height: makerSize.height)
        // The button keeps to the icon's foot unless the words run past it.
        let buttonY = max(icon.maxY - button.height, self.maker.maxY + 8)
        self.button = CGRect(x: textX, y: buttonY, width: button.width, height: button.height)
        self.more = more ? CGRect(x: width - M.margin - M.more, y: buttonY + (button.height - M.more) / 2, width: M.more, height: M.more) : nil
        var bottom = max(icon.maxY, self.button.maxY)
        if let note {
            let inner = max(0, width - M.margin * 2)
            let size = note.size(fitting: inner)
            self.note = CGRect(x: M.margin, y: bottom + M.noteGap, width: inner, height: size.height)
            bottom = self.note!.maxY
        } else {
            self.note = nil
        }
        size = CGSize(width: width, height: bottom + M.bottom)
    }
}

/// "One step left": a tinted card with a glyph and a line, the page's width.
public struct PluginBannerLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let padding: CGFloat = 14
        public static let glyph: CGFloat = 20
        public static let gap: CGFloat = 10
        public static let radius: CGFloat = 14
    }

    public var size: CGSize
    public var card: CGRect
    /// In the card's coordinates.
    public var glyph: CGRect
    public var text: CGRect

    public init(width: CGFloat, text: Measurable) {
        typealias M = Metrics
        let width = max(0, width)
        let cardWidth = max(0, width - M.margin * 2)
        let textX = M.padding + M.glyph + M.gap
        let textSize = text.size(fitting: max(0, cardWidth - textX - M.padding))
        let height = max(M.glyph, textSize.height) + M.padding * 2
        card = CGRect(x: M.margin, y: 0, width: cardWidth, height: height)
        glyph = CGRect(x: M.padding, y: M.padding + max(0, (min(textSize.height, M.glyph + 2) - M.glyph) / 2), width: M.glyph, height: M.glyph)
        self.text = CGRect(x: textX, y: M.padding, width: textSize.width, height: textSize.height)
        size = CGSize(width: width, height: height)
    }
}

/// The facts under the head: cells that scroll sideways, a hairline
/// between each, as the App Store's ratings, age and chart strip.
///
///     ─────────────────────────────────────────────── top hairline
///      ABILITIES  │  STATUS     │  PRICING   │ MADE BY
///         7       │ Needs setup │    Free    │  Happy
///     groups, 94  │ not conn…   │ uses your… │ built in
///     ─────────────────────────────────────────────── bottom hairline
public struct PluginFactsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let cell: CGFloat = 116
        public static let padding: CGFloat = 12
        public static let gap: CGFloat = 4
        public static let divider: CGFloat = 1
        public static let dividerInset: CGFloat = 16
    }

    public struct Cell {
        public var caption: Measurable
        public var value: Measurable
        public var detail: Measurable
        public init(caption: Measurable, value: Measurable, detail: Measurable) { self.caption = caption; self.value = value; self.detail = detail }
    }

    public struct LaidCell: Equatable, Sendable {
        public var frame: CGRect
        /// In the strip's coordinates.
        public var caption: CGRect
        public var value: CGRect
        public var detail: CGRect
    }

    public var height: CGFloat
    public var contentWidth: CGFloat
    public var cells: [LaidCell]
    /// Between cells, in the strip's coordinates.
    public var dividers: [CGRect]
    /// Above and below the strip, inside the margins; they stay put while it scrolls.
    public var top: CGRect
    public var bottom: CGRect

    public init(width: CGFloat, cells: [Cell], hairline: CGFloat = 1.0 / 3) {
        typealias M = Metrics
        let inner = M.cell - M.padding
        let measured = cells.map { ($0.caption.size(fitting: inner), $0.value.size(fitting: inner), $0.detail.size(fitting: inner)) }
        let captionHeight = measured.map(\.0.height).max() ?? 0
        let valueHeight = measured.map(\.1.height).max() ?? 0
        let detailHeight = measured.map(\.2.height).max() ?? 0
        let height = M.padding * 2 + captionHeight + M.gap + valueHeight + M.gap + detailHeight
        // Fewer cells than fill the width share it; more scroll.
        let room = max(0, width - M.margin * 2)
        let cellWidth = cells.isEmpty ? M.cell : max(M.cell, (room / CGFloat(cells.count)).rounded(.down))
        var laid: [LaidCell] = []
        var dividers: [CGRect] = []
        for (index, sizes) in measured.enumerated() {
            let x = M.margin + CGFloat(index) * cellWidth
            func centred(_ size: CGSize, y: CGFloat) -> CGRect {
                CGRect(x: x + ((cellWidth - size.width) / 2).rounded(), y: y, width: size.width, height: size.height)
            }
            let caption = centred(sizes.0, y: M.padding)
            let value = centred(sizes.1, y: M.padding + captionHeight + M.gap + ((valueHeight - sizes.1.height) / 2).rounded())
            let detail = centred(sizes.2, y: M.padding + captionHeight + M.gap + valueHeight + M.gap)
            laid.append(LaidCell(frame: CGRect(x: x, y: 0, width: cellWidth, height: height), caption: caption, value: value, detail: detail))
            if index > 0 { dividers.append(CGRect(x: x, y: M.dividerInset, width: hairline, height: max(0, height - M.dividerInset * 2))) }
        }
        self.height = height
        self.cells = laid
        self.dividers = dividers
        top = CGRect(x: M.margin, y: 0, width: room, height: hairline)
        bottom = CGRect(x: M.margin, y: height - hairline, width: room, height: hairline)
        contentWidth = (laid.last?.frame.maxX ?? 0) + M.margin
    }
}

/// A row of phone previews that scrolls sideways, each its picture's
/// shape at one height, 10 apart, with rounded corners.
public struct PluginPreviewStripLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let gap: CGFloat = 10
        /// A portrait phone shot is this tall on a phone; a landscape one
        /// keeps to the screen's width.
        public static let height: CGFloat = 460
        public static let radius: CGFloat = 18
    }

    public var height: CGFloat
    public var contentWidth: CGFloat
    public var previews: [CGRect]

    /// `aspects`: each picture's width over its height.
    public init(width: CGFloat, aspects: [Double]) {
        typealias M = Metrics
        let maxWidth = max(0, width - M.margin * 2)
        let widths = aspects.map { aspect in min(maxWidth, (M.height * CGFloat(aspect > 0 ? aspect : 0.46)).rounded()) }
        let height = aspects.isEmpty ? 0 : zip(widths, aspects).map { width, aspect in (width / CGFloat(aspect > 0 ? aspect : 0.46)).rounded() }.max() ?? 0
        var x = M.margin
        var frames: [CGRect] = []
        for (width, aspect) in zip(widths, aspects) {
            let own = (width / CGFloat(aspect > 0 ? aspect : 0.46)).rounded()
            frames.append(CGRect(x: x, y: 0, width: width, height: own))
            x += width + M.gap
        }
        self.height = height
        previews = frames
        contentWidth = frames.isEmpty ? 0 : x - M.gap + M.margin
    }
}

/// Chips that wrap: a group's tools by their human labels.
public struct ChipFlowLayout: Equatable, Sendable {
    public enum Metrics {
        public static let gap: CGFloat = 6
        public static let lineGap: CGFloat = 6
        public static let paddingHorizontal: CGFloat = 10
        public static let paddingVertical: CGFloat = 5
    }

    public var size: CGSize
    public var chips: [CGRect]
    /// In each chip's coordinates.
    public var labels: [CGRect]

    public init(width: CGFloat, labels: [CGSize]) {
        typealias M = Metrics
        let width = max(0, width)
        var x: CGFloat = 0, y: CGFloat = 0, lineHeight: CGFloat = 0
        var chips: [CGRect] = []
        var inner: [CGRect] = []
        for label in labels {
            let labelWidth = min(label.width, max(0, width - M.paddingHorizontal * 2))
            let chip = CGSize(width: labelWidth + M.paddingHorizontal * 2, height: label.height + M.paddingVertical * 2)
            if x > 0, x + chip.width > width {
                x = 0
                y += lineHeight + M.lineGap
                lineHeight = 0
            }
            chips.append(CGRect(x: x, y: y, width: chip.width, height: chip.height))
            inner.append(CGRect(x: M.paddingHorizontal, y: M.paddingVertical, width: labelWidth, height: label.height))
            x += chip.width + M.gap
            lineHeight = max(lineHeight, chip.height)
        }
        self.chips = chips
        self.labels = inner
        size = CGSize(width: width, height: chips.isEmpty ? 0 : y + lineHeight)
    }
}

/// One group in "What agents can do": a tinted glyph tile, the title with
/// its count and chevron at the end of its line, the description, and
/// once opened, its tools as chips.
///
///     |16| tile 36 |12| Pull requests          18 actions ⌄ |16|
///                       Open pull requests, review the…
///                       (Open a pull request) (Merge) …
public struct PluginToolGroupLayout: Equatable, Sendable {
    public enum Metrics {
        public static let padding: CGFloat = 16
        public static let tile: CGFloat = 36
        public static let tileRadius: CGFloat = 9
        public static let gap: CGFloat = 12
        public static let trailingGap: CGFloat = 8
        public static let lineGap: CGFloat = 2
        public static let chipsGap: CGFloat = 10
        public static let chevron: CGFloat = 12
        public static let chevronGap: CGFloat = 4
    }

    public var size: CGSize
    public var tile: CGRect
    public var title: CGRect
    /// "18 actions", then its chevron, at the end of the title's line.
    public var count: CGRect
    public var chevron: CGRect
    public var description: CGRect?
    public var chips: ChipFlowLayout?
    /// Where the chips start.
    public var chipsOrigin: CGPoint?
    public var separator: CGRect?

    /// `count`: the count's own size; its chevron follows it.
    public init(width: CGFloat, title: Measurable, count: CGSize, description: Measurable?, chips: [CGSize]?, separator: Bool, hairline: CGFloat = 1.0 / 3) {
        typealias M = Metrics
        let width = max(0, width)
        tile = CGRect(x: M.padding, y: M.padding, width: M.tile, height: M.tile)
        let textX = tile.maxX + M.gap
        let textWidth = max(0, width - M.padding - textX)
        let trailingWidth = count.width + M.chevronGap + M.chevron
        let trailingX = width - M.padding - trailingWidth
        let titleSize = title.size(fitting: max(0, trailingX - M.trailingGap - textX))
        self.title = CGRect(x: textX, y: M.padding, width: titleSize.width, height: titleSize.height)
        // The count sits on the title's first line.
        let countY = M.padding + max(0, ((min(titleSize.height, count.height * 1.4) - count.height) / 2).rounded())
        self.count = CGRect(x: trailingX, y: countY, width: count.width, height: count.height)
        chevron = CGRect(x: width - M.padding - M.chevron, y: countY, width: M.chevron, height: count.height)
        var y = self.title.maxY
        if let description {
            let size = description.size(fitting: textWidth)
            self.description = CGRect(x: textX, y: y + M.lineGap, width: textWidth, height: size.height)
            y = self.description!.maxY
        } else {
            self.description = nil
        }
        if let chips, !chips.isEmpty {
            let flow = ChipFlowLayout(width: textWidth, labels: chips)
            self.chips = flow
            chipsOrigin = CGPoint(x: textX, y: y + M.chipsGap)
            y += M.chipsGap + flow.size.height
        } else {
            self.chips = nil
            chipsOrigin = nil
        }
        let height = max(tile.maxY, y) + M.padding
        self.separator = separator ? CGRect(x: textX, y: height - hairline, width: max(0, width - textX), height: hairline) : nil
        size = CGSize(width: width, height: height)
    }
}

/// The groups' card: inside the page's margins, its rows one under another.
public struct PluginToolGroupsLayout: Equatable, Sendable {
    public var card: CGRect
    /// In the card's coordinates.
    public var rows: [CGRect]

    /// `rows`: each group's height at `rowWidth(width)`.
    public init(width: CGFloat, rows: [CGFloat]) {
        let inner = Self.rowWidth(width)
        var y: CGFloat = 0
        var frames: [CGRect] = []
        for height in rows {
            frames.append(CGRect(x: 0, y: y, width: inner, height: height))
            y += height
        }
        self.rows = frames
        card = CGRect(x: PluginPageLayout.Metrics.margin, y: 0, width: inner, height: y)
    }

    public static func rowWidth(_ width: CGFloat) -> CGFloat { max(0, width - PluginPageLayout.Metrics.margin * 2) }
}

/// A page's sections stacked: each section's title (if it has one) over
/// its block, 28 between sections.
public struct PluginPageLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let sectionGap: CGFloat = 28
        public static let titleGap: CGFloat = 10
        public static let bottom: CGFloat = 32
    }

    public struct Section {
        public var title: Measurable?
        public var height: CGFloat
        /// The room above it, when not the usual 28 (the banner and the
        /// facts sit closer to the head).
        public var gapBefore: CGFloat?
        public init(title: Measurable?, height: CGFloat, gapBefore: CGFloat? = nil) { self.title = title; self.height = height; self.gapBefore = gapBefore }
    }

    public struct LaidSection: Equatable, Sendable {
        public var title: CGRect?
        /// The page's whole width: the block lays out its own margins.
        public var block: CGRect
        /// The block inside the margins, for text.
        public var column: CGRect
    }

    public var sections: [LaidSection]
    public var contentHeight: CGFloat

    public init(width: CGFloat, sections: [Section]) {
        typealias M = Metrics
        let width = max(0, width)
        let inner = max(0, width - M.margin * 2)
        var y: CGFloat = 0
        var laid: [LaidSection] = []
        for (index, section) in sections.enumerated() {
            if index > 0 { y += section.gapBefore ?? M.sectionGap }
            var title: CGRect?
            if let measurable = section.title {
                let size = measurable.size(fitting: inner)
                title = CGRect(x: M.margin, y: y, width: inner, height: size.height)
                y += size.height + M.titleGap
            }
            laid.append(LaidSection(title: title, block: CGRect(x: 0, y: y, width: width, height: section.height),
                                    column: CGRect(x: M.margin, y: y, width: inner, height: section.height)))
            y += section.height
        }
        self.sections = laid
        contentHeight = y + M.bottom
    }
}

/// Every installation of a plugin, on its page: the team's under one
/// heading, people's own under another, a row each.
///
///     Whole team
///     ◫  Analytics                     ● Ready  ›
///        Connected to: Grafana
///     ────────────────────────────────────────────
///     People
///     ◍  Kirill Dubovitskiy (you)  ● Needs setup ›
///        Linear
///        Not connected yet
public struct PluginInstallationsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let mark: CGFloat = 36
        public static let markRadius: CGFloat = 8
        public static let gap: CGFloat = 12
        public static let padding: CGFloat = 10
        public static let headingGap: CGFloat = 2
        /// The face heading a person's group.
        public static let face: CGFloat = 22
        public static let faceGap: CGFloat = 8
        public static let groupGap: CGFloat = 18
        public static let lineGap: CGFloat = 1
        public static let dot: CGFloat = 7
        public static let dotGap: CGFloat = 6
        public static let chevron: CGFloat = 16
        /// The most of a row its status takes.
        public static let statusShare: CGFloat = 0.4
    }

    public struct Row {
        public var name: Measurable
        public var detail: Measurable?
        public var status: Measurable
        public init(name: Measurable, detail: Measurable?, status: Measurable) { self.name = name; self.detail = detail; self.status = status }
    }

    public struct Group {
        public var heading: Measurable
        /// Whether a person's face leads the heading.
        public var hasFace: Bool
        public var rows: [Row]
        public init(heading: Measurable, hasFace: Bool = false, rows: [Row]) { self.heading = heading; self.hasFace = hasFace; self.rows = rows }
    }

    public struct LaidRow: Equatable, Sendable {
        /// The whole row, which a tap reaches; the rest are in it.
        public var frame: CGRect
        public var mark: CGRect
        public var name: CGRect
        public var detail: CGRect?
        public var dot: CGRect
        public var status: CGRect
        public var chevron: CGRect
        /// Under every row but its group's last.
        public var separator: CGRect?
    }

    public struct LaidGroup: Equatable, Sendable {
        public var heading: CGRect
        public var face: CGRect?
        public var rows: [LaidRow]
    }

    public var groups: [LaidGroup]
    public var size: CGSize

    public init(width: CGFloat, groups: [Group], hairline: CGFloat = 1.0 / 3) {
        typealias M = Metrics
        let width = max(0, width)
        let inner = max(0, width - M.margin * 2)
        let textX = M.margin + M.mark + M.gap
        // The chevron keeps its place on a row nothing opens, so statuses line up.
        let chevronX = width - M.margin - M.chevron
        var y: CGFloat = 0
        var laid: [LaidGroup] = []
        for (index, group) in groups.enumerated() {
            if index > 0 { y += M.groupGap }
            let lead = group.hasFace ? M.face + M.faceGap : 0
            let headingSize = group.heading.size(fitting: max(0, inner - lead))
            let line = max(headingSize.height, group.hasFace ? M.face : 0)
            let heading = CGRect(x: M.margin + lead, y: y + ((line - headingSize.height) / 2).rounded(), width: max(0, inner - lead), height: headingSize.height)
            let face = group.hasFace ? CGRect(x: M.margin, y: y + ((line - M.face) / 2).rounded(), width: M.face, height: M.face) : nil
            y += line + M.headingGap
            var rows: [LaidRow] = []
            for (at, row) in group.rows.enumerated() {
                let status = row.status.size(fitting: inner * M.statusShare)
                let statusX = chevronX - 4 - status.width
                let dotX = statusX - M.dotGap - M.dot
                let textWidth = max(0, dotX - M.gap - textX)
                let name = row.name.size(fitting: textWidth)
                let detail = row.detail?.size(fitting: textWidth)
                let text = name.height + (detail.map { $0.height + M.lineGap } ?? 0)
                let height = max(M.mark, text) + M.padding * 2
                let top = ((height - text) / 2).rounded()
                rows.append(LaidRow(
                    frame: CGRect(x: 0, y: y, width: width, height: height),
                    mark: CGRect(x: M.margin, y: ((height - M.mark) / 2).rounded(), width: M.mark, height: M.mark),
                    name: CGRect(x: textX, y: top, width: textWidth, height: name.height),
                    detail: detail.map { CGRect(x: textX, y: top + name.height + M.lineGap, width: textWidth, height: $0.height) },
                    dot: CGRect(x: dotX, y: ((height - M.dot) / 2).rounded(), width: M.dot, height: M.dot),
                    status: CGRect(x: statusX, y: ((height - status.height) / 2).rounded(), width: status.width, height: status.height),
                    chevron: CGRect(x: chevronX, y: ((height - M.chevron) / 2).rounded(), width: M.chevron, height: M.chevron),
                    separator: at < group.rows.count - 1 ? CGRect(x: textX, y: height - hairline, width: max(0, width - textX), height: hairline) : nil))
                y += height
            }
            laid.append(LaidGroup(heading: heading, face: face, rows: rows))
        }
        self.groups = laid
        size = CGSize(width: width, height: y)
    }
}

/// "Information": label on the left, value on the right, a hairline under
/// each but the last.
public struct PluginInfoLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let padding: CGFloat = 11
        public static let gap: CGFloat = 12
    }

    public var size: CGSize
    public var labels: [CGRect]
    public var values: [CGRect]
    public var separators: [CGRect]

    public init(width: CGFloat, rows: [(label: Measurable, value: Measurable)], hairline: CGFloat = 1.0 / 3) {
        typealias M = Metrics
        let width = max(0, width)
        let inner = max(0, width - M.margin * 2)
        var y: CGFloat = 0
        var labels: [CGRect] = [], values: [CGRect] = [], separators: [CGRect] = []
        for (index, row) in rows.enumerated() {
            let label = row.label.size(fitting: inner / 2)
            let value = row.value.size(fitting: max(0, inner - label.width - M.gap))
            let height = max(label.height, value.height) + M.padding * 2
            labels.append(CGRect(x: M.margin, y: y + M.padding, width: label.width, height: label.height))
            values.append(CGRect(x: width - M.margin - value.width, y: y + M.padding, width: value.width, height: value.height))
            y += height
            if index < rows.count - 1 { separators.append(CGRect(x: M.margin, y: y - hairline, width: inner, height: hairline)) }
        }
        self.labels = labels
        self.values = values
        self.separators = separators
        size = CGSize(width: width, height: y)
    }
}

/// A plugin's setup guide on its own screen: the link to the provider's
/// page, then the guide's text and pictures in order, inside the margins,
/// each picture its own shape at the column's width.
public struct PluginGuideLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin: CGFloat = 20
        public static let top: CGFloat = 16
        public static let gap: CGFloat = 16
        public static let bottom: CGFloat = 32
        public static let pictureRadius: CGFloat = 12
    }

    public enum Item {
        case text(Measurable)
        /// Width over height.
        case picture(aspect: Double)
        /// A button at its own size, leading.
        case button(CGSize)
    }

    public var frames: [CGRect]
    public var contentHeight: CGFloat

    public init(width: CGFloat, items: [Item]) {
        typealias M = Metrics
        let inner = max(0, width - M.margin * 2)
        var y = M.top
        var frames: [CGRect] = []
        for (index, item) in items.enumerated() {
            if index > 0 { y += M.gap }
            let frame: CGRect = switch item {
            case .text(let text): CGRect(x: M.margin, y: y, width: inner, height: text.height(fitting: inner))
            case .picture(let aspect): CGRect(x: M.margin, y: y, width: inner, height: (inner / CGFloat(aspect > 0 ? aspect : 1)).rounded())
            case .button(let size): CGRect(x: M.margin, y: y, width: min(inner, size.width), height: size.height)
            }
            frames.append(frame)
            y = frame.maxY
        }
        self.frames = frames
        contentHeight = y + M.bottom
    }
}
