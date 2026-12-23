import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// MarkdownView.tsx: parsed blocks stacked top to bottom. React Native
/// doesn't collapse margins, so each block's own margins simply add up:
///
///     text      8 ┬ text ┬ 10
///     header    h1–h3 16 / 8, h4 8 / 8, h5–h6 0 / 0
///     rule      8 ┬ 1 ┬ 8
///     list      0 ┬ items, 6 apart ┬ 8
///     code      8 ┬ [8 language] 16 code 16 ┬ 8     (scrolls sideways)
///     options   8 ┬ buttons, 8 apart ┬ 8
///     buttons   8 ┬ full-width RoundButtons, 8 apart ┬ 8
///     table     8 ┬ bordered grid ┬ 8                (scrolls sideways; a card of its own in the agents' chat: `tableCard`)
///     image     8 ┬ 240 picture, 8, caption ┬ 8
///     picture   8 ┬ picture in its own shape, 8, caption ┬ 8
///     mermaid   8 ┬ diagram, 200 to 600 ┬ 8        (scrolls inside)
///     quote     8 ┬ 3 bar, 13, its blocks ┬ 8
///
/// Frames are relative to the markdown view's origin.
public struct MarkdownLayout: Equatable, Sendable {
    public enum Metrics {
        public static let textMarginTop: CGFloat = 8
        public static let textMarginBottom: CGFloat = 10
        public static let ruleMargin: CGFloat = 8
        public static let ruleHeight: CGFloat = 1
        public static let listItemGap: CGFloat = 6
        public static let listMarginBottom: CGFloat = 8
        public static let listIndent: CGFloat = 16
        public static let listMarkerGap: CGFloat = 8
        public static let listMarkerTop: CGFloat = 1
        public static let blockMargin: CGFloat = 8
        public static let codePadding: CGFloat = 16
        public static let codeLanguageTop: CGFloat = 8
        /// The widest a code block's text is drawn; a longer line (minified
        /// code, say) is cut off there rather than drawn into a bitmap
        /// hundreds of screens wide.
        public static let codeMaxWidth: CGFloat = 4096
        public static let codeRadius: CGFloat = 8
        public static let optionGap: CGFloat = 8
        public static let optionPaddingH: CGFloat = 12
        public static let optionPaddingV: CGFloat = 8
        public static let optionRadius: CGFloat = 12
        public static let tableBorder: CGFloat = 1
        public static let tableRadius: CGFloat = 8
        public static let tableCellPaddingH: CGFloat = 12
        public static let tableCellPaddingV: CGFloat = 8
        public static let tableMinColumn: CGFloat = 80
        public static let tableMaxColumn: CGFloat = 360
        public static let tableCharWidth: CGFloat = 8.5
        public static let imageMaxWidth: CGFloat = 520
        public static let imageHeight: CGFloat = 240
        public static let imageCaptionGap: CGFloat = 8
        public static let imageRadius: CGFloat = 12
        /// MermaidRenderer: the diagram's height before its page reports
        /// one, which is also the least it shows, and the most, past which
        /// the page scrolls inside.
        public static let mermaidInitialHeight: CGFloat = 200
        public static let mermaidMaxHeight: CGFloat = 600
        public static let mermaidRadius: CGFloat = 8
        /// The page's own padding around the diagram (its body's).
        public static let mermaidPadding: CGFloat = 16
        /// A quote's bar, and how far in its blocks start (the document's).
        public static let quoteBar: CGFloat = 3
        public static let quoteLead: CGFloat = 16

        public static func headerMargins(_ level: Int) -> (top: CGFloat, bottom: CGFloat) {
            switch level {
            case 1, 2, 3: (16, 8)
            case 4: (8, 8)
            default: (0, 0)
            }
        }
    }

    public struct ListItem {
        public var depth: Int
        /// The bullet or "3." label.
        public var marker: Measurable
        public var text: Measurable

        public init(depth: Int, marker: Measurable, text: Measurable) {
            self.depth = depth
            self.marker = marker
            self.text = text
        }
    }

    public struct Table {
        /// One width per column, from `columnWidths(lengths:)`.
        public var columnWidths: [CGFloat]
        /// Row 0 is the header row. Missing cells are empty.
        public var rows: [[Measurable]]

        public init(columnWidths: [CGFloat], rows: [[Measurable]]) {
            self.columnWidths = columnWidths
            self.rows = rows
        }
    }

    public enum Block {
        case text(Measurable)
        case header(level: Int, Measurable)
        case rule
        case list([ListItem])
        /// `code` is the highlighted text's unwrapped size.
        case code(language: Measurable?, code: CGSize)
        case options([Measurable])
        /// Happy links shown as buttons: each its label, one line.
        case buttons([Measurable])
        case table(Table)
        case image(caption: Measurable?)
        /// A picture a document holds, as a browser draws it: one point a
        /// pixel (`size`), no wider than the column, in its own shape; 4:3
        /// across the column until its size is known. Placed as `.image`.
        case picture(caption: Measurable?, size: CGSize?)
        /// A diagram, and the height its page reported, if it has yet.
        case mermaid(reported: CGFloat?)
        /// Blocks quoted, beside a bar.
        case quote([Block])
    }

    public struct PlacedListItem: Equatable, Sendable {
        public var marker: CGRect
        public var text: CGRect
    }

    public struct PlacedCode: Equatable, Sendable {
        public var frame: CGRect
        public var language: CGRect?
        /// The horizontal scroll view, in the block's frame.
        public var scroll: CGRect
        public var contentSize: CGSize
        /// The code text, in the scroll view's content.
        public var text: CGRect
    }

    public struct PlacedQuote: Equatable, Sendable {
        public var frame: CGRect
        /// The bar down its left, in the block's frame.
        public var bar: CGRect
        /// Its blocks, laid out from `origin` in the block's frame.
        public var content: MarkdownLayout
        public var origin: CGPoint
    }

    public struct PlacedTable: Equatable, Sendable {
        public var frame: CGRect
        /// Inside the border.
        public var scroll: CGRect
        public var contentSize: CGSize
        /// Cell text frames by row then column, in the scroll content.
        public var cells: [[CGRect]]
        /// Row backgrounds (the header row is shaded), in the scroll content.
        public var rows: [CGRect]
        /// Hairlines between rows and between columns, in the scroll content.
        public var separators: [CGRect]
        /// A card of its own (`tableCard`): the card, in the scroll content,
        /// which moves whole across the screen. Nil: a bordered grid that
        /// stays put, its cells scrolling inside it.
        public var card: CGRect? = nil
    }

    public enum Placed: Equatable, Sendable {
        case text(CGRect)
        case header(CGRect)
        case rule(CGRect)
        case list(frame: CGRect, items: [PlacedListItem])
        case code(PlacedCode)
        case options(frame: CGRect, buttons: [CGRect], labels: [CGRect])
        case buttons(frame: CGRect, buttons: [CGRect], labels: [CGRect])
        case table(PlacedTable)
        case image(frame: CGRect, picture: CGRect, caption: CGRect?)
        case mermaid(CGRect)
        case quote(PlacedQuote)

        public var frame: CGRect {
            switch self {
            case .text(let frame), .header(let frame), .rule(let frame): frame
            case .list(let frame, _): frame
            case .code(let code): code.frame
            case .options(let frame, _, _), .buttons(let frame, _, _): frame
            case .table(let table): table.frame
            case .image(let frame, _, _): frame
            case .mermaid(let frame): frame
            case .quote(let quote): quote.frame
            }
        }

        /// The same block, `dx` and `dy` further on. What is placed in its
        /// frame (a code block's strip, a quote's blocks) goes with it.
        func moved(dx: CGFloat, dy: CGFloat) -> Placed {
            func at(_ frame: CGRect) -> CGRect { frame.offsetBy(dx: dx, dy: dy) }
            switch self {
            case .text(let frame): return .text(at(frame))
            case .header(let frame): return .header(at(frame))
            case .rule(let frame): return .rule(at(frame))
            case .list(let frame, let items): return .list(frame: at(frame), items: items.map { PlacedListItem(marker: at($0.marker), text: at($0.text)) })
            case .code(var code):
                code.frame = at(code.frame)
                return .code(code)
            case .options(let frame, let buttons, let labels): return .options(frame: at(frame), buttons: buttons.map(at), labels: labels.map(at))
            case .buttons(let frame, let buttons, let labels): return .buttons(frame: at(frame), buttons: buttons.map(at), labels: labels.map(at))
            case .table(var table):
                table.frame = at(table.frame)
                return .table(table)
            case .image(let frame, let picture, let caption): return .image(frame: at(frame), picture: picture, caption: caption)
            case .mermaid(let frame): return .mermaid(at(frame))
            case .quote(var quote):
                quote.frame = at(quote.frame)
                return .quote(quote)
            }
        }
    }

    public var blocks: [Placed]
    public var size: CGSize

    /// `gap`: blocks stand exactly this far apart, with nothing above the
    /// first or below the last, as CSS margins between siblings do
    /// (happy-desktop's `> * + * { margin-top: 8px }`); nil keeps RN's
    /// own margins above.
    public init(width: CGFloat, blocks input: [Block], gap: CGFloat? = nil) {
        typealias M = Metrics
        let width = max(0, width)
        var y: CGFloat = 0
        var placed: [Placed] = []
        func open(_ margin: CGFloat) {
            if let gap { if !placed.isEmpty { y += gap } } else { y += margin }
        }
        func close(_ margin: CGFloat) {
            if gap == nil { y += margin }
        }

        for block in input {
            switch block {
            case .text(let text):
                open(M.textMarginTop)
                let size = text.size(fitting: width)
                placed.append(.text(CGRect(x: 0, y: y, width: width, height: size.height)))
                y += size.height
                close(M.textMarginBottom)

            case .header(let level, let text):
                let margins = M.headerMargins(level)
                open(margins.top)
                let height = text.height(fitting: width)
                placed.append(.header(CGRect(x: 0, y: y, width: width, height: height)))
                y += height
                close(margins.bottom)

            case .rule:
                open(M.ruleMargin)
                placed.append(.rule(CGRect(x: 0, y: y, width: width, height: M.ruleHeight)))
                y += M.ruleHeight
                close(M.ruleMargin)

            case .list(let items):
                open(0)
                let top = y
                var items_: [PlacedListItem] = []
                for (index, item) in items.enumerated() {
                    if index > 0 { y += M.listItemGap }
                    let x = min(width, CGFloat(max(0, item.depth)) * M.listIndent)
                    let marker = item.marker.size(fitting: max(0, width - x))
                    let textX = min(width, x + marker.width + M.listMarkerGap)
                    let textWidth = max(0, width - textX)
                    let textHeight = item.text.height(fitting: textWidth)
                    items_.append(PlacedListItem(
                        marker: CGRect(x: x, y: y + M.listMarkerTop, width: marker.width, height: marker.height),
                        text: CGRect(x: textX, y: y, width: textWidth, height: textHeight)
                    ))
                    y += max(marker.height + M.listMarkerTop, textHeight)
                }
                placed.append(.list(frame: CGRect(x: 0, y: top, width: width, height: y - top), items: items_))
                close(M.listMarginBottom)

            case .code(let language, let code):
                open(M.blockMargin)
                var inner: CGFloat = 0
                var languageFrame: CGRect?
                if let language {
                    let size = language.size(fitting: max(0, width - 2 * M.codePadding))
                    languageFrame = CGRect(x: M.codePadding, y: M.codeLanguageTop, width: max(0, width - 2 * M.codePadding), height: size.height)
                    inner = M.codeLanguageTop + size.height
                }
                let scrollHeight = code.height + 2 * M.codePadding
                let codeWidth = min(code.width, M.codeMaxWidth)
                let frame = CGRect(x: 0, y: y, width: width, height: inner + scrollHeight)
                placed.append(.code(PlacedCode(
                    frame: frame,
                    language: languageFrame,
                    scroll: CGRect(x: 0, y: inner, width: width, height: scrollHeight),
                    contentSize: CGSize(width: max(width, codeWidth + 2 * M.codePadding), height: scrollHeight),
                    text: CGRect(x: M.codePadding, y: M.codePadding, width: codeWidth, height: code.height)
                )))
                y += frame.height
                close(M.blockMargin)

            case .options(let labels):
                open(M.blockMargin)
                let top = y
                var buttons: [CGRect] = []
                var labelFrames: [CGRect] = []
                let labelWidth = max(0, width - 2 * M.optionPaddingH)
                for (index, label) in labels.enumerated() {
                    if index > 0 { y += M.optionGap }
                    let height = label.height(fitting: labelWidth)
                    buttons.append(CGRect(x: 0, y: y, width: width, height: height + 2 * M.optionPaddingV))
                    labelFrames.append(CGRect(x: M.optionPaddingH, y: y + M.optionPaddingV, width: labelWidth, height: height))
                    y += height + 2 * M.optionPaddingV
                }
                placed.append(.options(frame: CGRect(x: 0, y: top, width: width, height: y - top), buttons: buttons, labels: labelFrames))
                close(M.blockMargin)

            case .buttons(let labels):
                // A normal RoundButton, stretched to the width.
                open(M.blockMargin)
                let top = y
                let metrics = RoundButtonMetrics.of(.normal)
                var buttons: [CGRect] = []
                var labelFrames: [CGRect] = []
                let labelWidth = max(0, width - 2 * metrics.paddingHorizontal)
                for (index, label) in labels.enumerated() {
                    if index > 0 { y += M.optionGap }
                    let size = label.size(fitting: labelWidth)
                    let height = max(metrics.height, size.height)
                    buttons.append(CGRect(x: 0, y: y, width: width, height: height))
                    labelFrames.append(CGRect(x: ((width - size.width) / 2).rounded(), y: y + ((height - size.height) / 2).rounded(), width: size.width, height: size.height))
                    y += height
                }
                placed.append(.buttons(frame: CGRect(x: 0, y: top, width: width, height: y - top), buttons: buttons, labels: labelFrames))
                close(M.blockMargin)

            case .table(let table):
                open(M.blockMargin)
                let grid = Self.tableGrid(table)
                let scrollWidth = min(grid.contentSize.width, max(0, width - 2 * M.tableBorder))
                let frame = CGRect(x: 0, y: y, width: scrollWidth + 2 * M.tableBorder, height: grid.contentSize.height + 2 * M.tableBorder)
                placed.append(.table(PlacedTable(
                    frame: frame,
                    scroll: CGRect(x: M.tableBorder, y: M.tableBorder, width: scrollWidth, height: grid.contentSize.height),
                    contentSize: grid.contentSize,
                    cells: grid.cells,
                    rows: grid.rows,
                    separators: grid.separators
                )))
                y += frame.height
                close(M.blockMargin)

            case .image(let caption):
                open(M.blockMargin)
                let imageWidth = min(width, M.imageMaxWidth)
                let picture = CGRect(x: 0, y: 0, width: imageWidth, height: M.imageHeight)
                var height = M.imageHeight
                var captionFrame: CGRect?
                if let caption {
                    let captionHeight = caption.height(fitting: imageWidth)
                    captionFrame = CGRect(x: 0, y: height + M.imageCaptionGap, width: imageWidth, height: captionHeight)
                    height += M.imageCaptionGap + captionHeight
                }
                placed.append(.image(frame: CGRect(x: 0, y: y, width: imageWidth, height: height), picture: picture, caption: captionFrame))
                y += height
                close(M.blockMargin)

            case .picture(let caption, let size):
                open(M.blockMargin)
                let picture = Self.picture(size: size, width: width)
                var height = picture.height
                var captionFrame: CGRect?
                if let caption {
                    let captionHeight = caption.height(fitting: picture.width)
                    captionFrame = CGRect(x: 0, y: height + M.imageCaptionGap, width: picture.width, height: captionHeight)
                    height += M.imageCaptionGap + captionHeight
                }
                placed.append(.image(frame: CGRect(x: 0, y: y, width: picture.width, height: height), picture: picture, caption: captionFrame))
                y += height
                close(M.blockMargin)

            case .mermaid(let reported):
                open(M.blockMargin)
                let height = Self.mermaidHeight(reported: reported)
                placed.append(.mermaid(CGRect(x: 0, y: y, width: width, height: height)))
                y += height
                close(M.blockMargin)

            case .quote(let blocks):
                // Its blocks stand as far apart as these, with nothing
                // above the first or below the last.
                open(M.blockMargin)
                let content = MarkdownLayout(width: max(0, width - M.quoteLead), blocks: blocks, gap: gap ?? M.blockMargin)
                let height = content.size.height
                placed.append(.quote(PlacedQuote(
                    frame: CGRect(x: 0, y: y, width: width, height: height),
                    bar: CGRect(x: 0, y: 0, width: M.quoteBar, height: height),
                    content: content,
                    origin: CGPoint(x: M.quoteLead, y: 0)
                )))
                y += height
                close(M.blockMargin)
            }
        }

        blocks = placed
        size = CGSize(width: width, height: y)
    }

    /// Blocks placed already.
    init(size: CGSize, blocks: [Placed]) {
        self.size = size
        self.blocks = blocks
    }

    /// A table as a card of its own in a row `width` wide, its top at `y`:
    /// the card starts at `left`; one that reaches past the row's far side
    /// scrolls across the whole row, from edge to edge, and stops `far`
    /// short of that side. `depth`: room under it for its shadow.
    public static func tableCard(_ table: Table, left: CGFloat, y: CGFloat, width: CGFloat, far: CGFloat, depth: CGFloat = 1) -> PlacedTable {
        let grid = tableGrid(table)
        let scrolls = left + grid.contentSize.width + far > width
        let lead = scrolls ? left : 0
        func at(_ frame: CGRect) -> CGRect { frame.offsetBy(dx: lead, dy: 0) }
        let height = grid.contentSize.height + depth
        let frame = scrolls ? CGRect(x: 0, y: y, width: width, height: height) : CGRect(x: left, y: y, width: grid.contentSize.width, height: height)
        return PlacedTable(
            frame: frame, scroll: CGRect(origin: .zero, size: frame.size),
            contentSize: CGSize(width: scrolls ? left + grid.contentSize.width + far : grid.contentSize.width, height: height),
            cells: grid.cells.map { $0.map(at) }, rows: grid.rows.map(at), separators: grid.separators.map(at),
            card: CGRect(origin: CGPoint(x: lead, y: 0), size: grid.contentSize)
        )
    }

    /// The narrowest width the blocks fit at, for a bubble that hugs its
    /// text: the widest line, list row, code line, table or option.
    public static func naturalWidth(of blocks: [Block], available: CGFloat) -> CGFloat {
        typealias M = Metrics
        let available = max(0, available)
        var widest: CGFloat = 0
        for block in blocks {
            let width: CGFloat
            switch block {
            case .text(let text), .header(_, let text):
                width = text.size(fitting: available).width
            case .rule:
                width = 0
            case .list(let items):
                width = items.map { item in
                    let x = CGFloat(max(0, item.depth)) * M.listIndent
                    let marker = item.marker.size(fitting: available).width
                    return x + marker + M.listMarkerGap + item.text.size(fitting: max(0, available - x - marker - M.listMarkerGap)).width
                }.max() ?? 0
            case .code(let language, let code):
                width = max(code.width, language?.size(fitting: available).width ?? 0) + 2 * M.codePadding
            case .options(let labels):
                width = (labels.map { $0.size(fitting: max(0, available - 2 * M.optionPaddingH)).width }.max() ?? 0) + 2 * M.optionPaddingH
            case .buttons:
                width = available
            case .table(let table):
                width = table.columnWidths.reduce(0, +) + 2 * M.tableBorder
            case .image:
                width = M.imageMaxWidth
            case .picture(_, let size):
                width = size?.width ?? available
            case .mermaid:
                // `width: '100%'`.
                width = available
            case .quote(let blocks):
                width = M.quoteLead + naturalWidth(of: blocks, available: max(0, available - M.quoteLead))
            }
            widest = max(widest, width)
        }
        return min(widest, available)
    }

    /// A document's picture at `width`: its size in points, no wider than
    /// the column and in its own shape; 4:3 across the column while its
    /// size is unknown. Whole points.
    public static func picture(size: CGSize?, width: CGFloat) -> CGRect {
        guard let size, size.width > 0, size.height > 0 else {
            return CGRect(x: 0, y: 0, width: width, height: (width * 3 / 4).rounded())
        }
        let shown = min(width, size.width)
        return CGRect(x: 0, y: 0, width: shown, height: max(1, (shown * size.height / size.width).rounded()))
    }

    /// MermaidRenderer's box: 200 until the page reports, then the most it
    /// has reported (`Math.max(prev.height, data.height)`, from 200), never
    /// more than 600.
    public static func mermaidHeight(reported: CGFloat?) -> CGFloat {
        typealias M = Metrics
        return min(max(M.mermaidInitialHeight, reported ?? 0), M.mermaidMaxHeight)
    }

    /// What to keep of a height a diagram's page reported, given what is
    /// kept already: rounded up to whole pixels, no more than the box can
    /// show, and only if the box grows by it. Nil keeps what there is, so
    /// a page settling by a fraction of a pixel, or past 600, plans nothing
    /// again.
    public static func mermaidHeightToKeep(reported: CGFloat, kept: CGFloat?, scale: CGFloat) -> CGFloat? {
        typealias M = Metrics
        guard reported.isFinite, scale > 0 else { return nil }
        let height = min((reported * scale).rounded(.up) / scale, M.mermaidMaxHeight)
        guard height > max(kept ?? 0, M.mermaidInitialHeight) else { return nil }
        return height
    }

    /// How many pixels to decode an image block's picture of `size` pixels
    /// to: `resizeMode="contain"` in the largest box it is drawn in
    /// (`imageMaxWidth` by `imageHeight`), on a 3x screen, never more than
    /// it has.
    public static func decodedImageSize(_ size: CGSize) -> CGSize {
        typealias M = Metrics
        guard size.width > 0, size.height > 0 else { return size }
        let scale = min(1, 3 * M.imageMaxWidth / size.width, 3 * M.imageHeight / size.height)
        return CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
    }

    /// How many characters a cell's run of `count` counts for: code's are wider.
    public static func cellLength(_ count: Int, code: Bool) -> Int {
        code ? Int((Double(count) * 1.2).rounded(.up)) : count
    }

    /// RenderTableBlock's column widths: the longest cell's character count
    /// at 8.5 pt a character plus padding, clamped to 80…360. The estimate
    /// knows no font, so a bold or large word may need more: `words`, each
    /// column's widest unbreakable word as drawn, widens it to keep the
    /// word on one line, up to the same 360.
    public static func columnWidths(lengths: [[Int]], words: [CGFloat] = []) -> [CGFloat] {
        let columns = lengths.first?.count ?? 0
        return (0..<columns).map { column in
            let longest = lengths.map { column < $0.count ? $0[column] : 0 }.max() ?? 0
            let estimate = CGFloat(longest) * Metrics.tableCharWidth + 2 * Metrics.tableCellPaddingH
            let word = column < words.count && words[column] > 0 ? words[column].rounded(.up) + 2 * Metrics.tableCellPaddingH + Metrics.tableBorder : 0
            return min(Metrics.tableMaxColumn, max(Metrics.tableMinColumn, estimate, word))
        }
    }

    private static func tableGrid(_ table: Table) -> (contentSize: CGSize, cells: [[CGRect]], rows: [CGRect], separators: [CGRect]) {
        typealias M = Metrics
        let widths = table.columnWidths
        let columns = widths.count
        var xs: [CGFloat] = []
        var x: CGFloat = 0
        for width in widths {
            xs.append(x)
            x += width
        }
        let totalWidth = x
        var y: CGFloat = 0
        var cells: [[CGRect]] = []
        var rows: [CGRect] = []
        var separators: [CGRect] = []
        for (rowIndex, row) in table.rows.enumerated() {
            let last = rowIndex == table.rows.count - 1
            // The header row always has its rule; data rows have one unless last.
            let bottomBorder: CGFloat = (rowIndex == 0 || !last) ? M.tableBorder : 0
            var textWidths: [CGFloat] = []
            var textHeights: [CGFloat] = []
            for column in 0..<columns {
                let rightBorder: CGFloat = column < columns - 1 ? M.tableBorder : 0
                let textWidth = max(0, widths[column] - 2 * M.tableCellPaddingH - rightBorder)
                textWidths.append(textWidth)
                textHeights.append(column < row.count ? row[column].height(fitting: textWidth) : 0)
            }
            let contentHeight = (textHeights.max() ?? 0) + 2 * M.tableCellPaddingV
            cells.append((0..<columns).map { column in
                CGRect(x: xs[column] + M.tableCellPaddingH, y: y + M.tableCellPaddingV, width: textWidths[column], height: textHeights[column])
            })
            rows.append(CGRect(x: 0, y: y, width: totalWidth, height: contentHeight + bottomBorder))
            for column in 0..<max(0, columns - 1) {
                separators.append(CGRect(x: xs[column] + widths[column] - M.tableBorder, y: y, width: M.tableBorder, height: contentHeight + bottomBorder))
            }
            if bottomBorder > 0 {
                separators.append(CGRect(x: 0, y: y + contentHeight, width: totalWidth, height: bottomBorder))
            }
            y += contentHeight + bottomBorder
        }
        return (CGSize(width: totalWidth, height: y), cells, rows, separators)
    }
}
