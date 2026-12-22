import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The V2 sidebar's frames: one column of rows, each a fixed height
/// by its kind, so folding a section moves only the rows after it and no row
/// ever changes size.
public enum SidebarLayout {
    public enum Kind: Equatable, Sendable {
        case row, section, separator, widget
        /// The new sidebar's icons widget: `tileCount` tiles in a grid
        /// (`SidebarTilesLayout`), as tall as their lines.
        case tiles
        /// A widget's live card (`cardHeight` tall), the full width of a
        /// list's card, standing on the ground as tiles do.
        case card
    }

    /// What the layout needs to know about a row.
    public struct Row: Equatable, Sendable {
        public var kind: Kind
        public var depth: Int
        public var hasMark: Bool
        /// A status mark or an unread dot in the trailing square.
        public var hasTrailing: Bool
        public var hasWorkingSignal: Bool
        /// Rows nested under it fold: its chevron takes the trailing square,
        /// and a status or dot stands just before it.
        public var hasFold: Bool
        /// A section heading's "+", which makes something new in it: in
        /// the trailing square, or one square before its fold.
        public var hasAdd: Bool
        /// The fold points right ("›"), not down ("⌄"): its ink weighs elsewhere.
        public var foldClosed: Bool
        public var lineChangesWidth: CGFloat
        public var trailingInk: CGRect?
        /// A line under the title, as a search result's snippet: in a
        /// grouped list, the row is `detailRowHeight` tall.
        public var hasDetail: Bool
        /// A `tiles` row's tiles.
        public var tileCount: Int
        /// A `tiles` row's grid: an icons widget's, or an avatars widget's.
        public var tileGrid: SidebarTilesLayout.Grid
        /// A `card` row's height, measured at the list's card width.
        public var cardHeight: CGFloat = 0

        public init(kind: Kind, depth: Int = 0, hasMark: Bool = true, hasTrailing: Bool = false, hasWorkingSignal: Bool = false, hasFold: Bool = false, hasAdd: Bool = false, foldClosed: Bool = false, lineChangesWidth: CGFloat = 0, trailingInk: CGRect? = nil, hasDetail: Bool = false, tileCount: Int = 0, tileGrid: SidebarTilesLayout.Grid = .icons) {
            self.kind = kind
            self.tileCount = tileCount
            self.tileGrid = tileGrid
            self.hasAdd = hasAdd
            self.depth = depth
            self.hasMark = hasMark
            self.hasTrailing = hasTrailing
            self.hasWorkingSignal = hasWorkingSignal
            self.hasFold = hasFold
            self.foldClosed = foldClosed
            self.lineChangesWidth = lineChangesWidth
            self.trailingInk = trailingInk
            self.hasDetail = hasDetail
        }
    }

    public struct Frame: Equatable, Sendable {
        /// The row box: the tap target and its fill, in content coordinates.
        public var box: CGRect
        /// The leading mark, absent for a row without one; then the label
        /// starts there.
        public var mark: CGRect?
        public var label: CGRect
        /// The status mark or unread dot.
        public var trailing: CGRect?
        /// A section's fold chevron, on the same trailing column: its lane.
        public var chevron: CGRect?
        /// The chevron's image (`chevronGlyph` square), placed so its ink's
        /// optical centre is the fold's: `trailingCenter` from the right,
        /// on the row's middle. On whole pixels at `scale`.
        public var chevronGlyph: CGRect?
        /// A section's "+" (`hasAdd`): its glyph's square.
        public var add: CGRect?
        /// Where a touch on the heading is the "+": the heading's height,
        /// from a little before the "+" to the fold's square or the end,
        /// never on the fold's.
        public var addHit: CGRect?
        /// A separator's hairline, across the row box's whole width.
        public var rule: CGRect?
        /// The working signal, the braille loader, in the trailing square's place.
        public var corner: CGRect?
        /// In a grouped list, the row's place in its card; nil in a plain
        /// list, and for a heading or a separator.
        public var cell: Cell?
        public var lineChanges: CGRect?
        /// The line under the title, for a row that has one.
        public var detail: CGRect?
        /// A `tiles` row's tiles, reading order.
        public var tiles: [CGRect] = []

        public init(box: CGRect, mark: CGRect? = nil, label: CGRect = .zero, trailing: CGRect? = nil, chevron: CGRect? = nil, chevronGlyph: CGRect? = nil, rule: CGRect? = nil, corner: CGRect? = nil, cell: Cell? = nil) {
            self.box = box
            self.mark = mark
            self.label = label
            self.trailing = trailing
            self.chevron = chevron
            self.chevronGlyph = chevronGlyph
            self.rule = rule
            self.corner = corner
            self.cell = cell
        }
    }

    public struct Result: Equatable, Sendable {
        public var frames: [Frame]
        /// The tree's lines: vertical stems and the elbows into nested rows, `line` wide.
        public var connectors: [CGRect]
        public var contentHeight: CGFloat
        /// A grouped list's cards, top first; none in a plain list.
        public var groups: [Group] = []
    }

    public static func height(_ kind: Kind) -> CGFloat {
        switch kind {
        case .row: Metrics.rowHeight
        case .section: Metrics.sectionHeight
        case .separator: Metrics.separatorHeight
        case .widget: Metrics.widgetMinHeight
        case .tiles: SidebarTilesLayout.height(count: 0)
        case .card: 0
        }
    }

    /// How tall `row` stands: its kind's height, a `tiles` row its lines'.
    public static func height(_ row: Row) -> CGFloat {
        switch row.kind {
        case .tiles: SidebarTilesLayout.height(count: row.tileCount, grid: row.tileGrid)
        case .card: row.cardHeight
        default: height(row.kind)
        }
    }


    public static func layout(_ rows: [Row], width: CGFloat, top: CGFloat = Metrics.contentTop, bottom: CGFloat = Metrics.contentBottom, scale: CGFloat = 3) -> Result {
        layout(rows, width: width, top: top, bottom: bottom, scale: scale, style: .plain)
    }

    /// `rows` in `style`: desktop's column, or iOS's inset grouped cards.
    public static func layout(_ rows: [Row], width: CGFloat, top: CGFloat, bottom: CGFloat, scale: CGFloat = 3, style: Style) -> Result {
        if style == .grouped { return grouped(rows, width: width, top: top, bottom: bottom, scale: scale) }
        typealias M = Metrics
        var frames: [Frame] = []
        frames.reserveCapacity(rows.count)
        var y = top
        let boxX = M.inset
        let boxWidth = max(0, width - 2 * M.inset)
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        for (index, row) in rows.enumerated() {
            if index > 0 { y += M.rowGap }
            let height = height(row)
            let box = CGRect(x: boxX, y: y, width: boxWidth, height: height)
            let midY = y + height / 2
            // Centred `trailingCenter` in, on the row's middle, on whole pixels.
            let trailingRect = CGRect(x: pixel(width - M.trailingCenter - M.trailing / 2), y: pixel(midY - M.trailing / 2), width: M.trailing, height: M.trailing)
            let inkRight = trailingRect.maxX
            var frame = Frame(box: box)
            func fold(_ midY: CGFloat = midY) -> CGRect {
                let ink = row.foldClosed ? M.chevronRightInk : M.chevronDownInk
                let size = M.chevronGlyph
                return CGRect(x: pixel(width - M.trailingCenter - size / 2 - ink.dx), y: pixel(midY - size / 2 - ink.dy), width: size, height: size)
            }
            switch row.kind {
            case .tiles:
                frame.tiles = SidebarTilesLayout.frames(count: row.tileCount, box: box, scale: scale, grid: row.tileGrid)
            case .card:
                break
            case .separator:
                frame.rule = CGRect(x: boxX, y: (midY - M.line / 2).rounded(.down), width: boxWidth, height: M.line)
            case .section:
                // The title starts where a top-level glyph's ink does, and keeps
                // clear of the fold's lane (`padding-right: row padding + 22`),
                // so showing the fold moves nothing.
                let x = boxX + M.sectionTitleInset
                let end = trailingRect.minX
                frame.label = CGRect(x: x, y: y, width: max(0, end - sectionFoldGap - x), height: height)
                frame.chevron = trailingRect
                frame.chevronGlyph = fold()
            case .widget, .row:
                var x = leadingX(depth: row.depth)
                if row.hasMark {
                    frame.mark = CGRect(x: x, y: midY - M.mark / 2, width: M.mark, height: M.mark)
                    x += M.mark + M.markGap
                }
                var right = inkRight
                var slot = trailingRect
                if row.hasFold, row.kind == .row {
                    frame.chevron = slot
                    frame.chevronGlyph = fold()
                    right = slot.minX - M.trailingGap
                    slot = slot.offsetBy(dx: -(M.trailing + M.trailingGap), dy: 0)
                }
                if row.hasTrailing {
                    frame.trailing = slot
                    right = slot.minX - M.trailingGap
                }
                // The renderer centers the font's x-height in this row box.
                frame.label = CGRect(x: x, y: y, width: max(0, right - x), height: height)
                if row.hasTrailing == false, row.kind == .row, row.hasWorkingSignal {
                    let signal = M.workingSignal
                    frame.corner = CGRect(x: slot.midX - signal.width / 2, y: slot.midY - signal.height / 2, width: signal.width, height: signal.height)
                    frame.label.size.width = max(0, slot.minX - M.trailingGap - x)
                }
            }
            reserveLineChanges(row, frame: &frame, activityRight: box.maxX - (M.endInset - M.mark / 2), scale: scale)
            frames.append(frame)
            y += height
        }
        return Result(frames: frames, connectors: connectors(rows, frames), contentHeight: y + bottom)
    }

    /// Between a section's title and its fold: `22 − 18`.
    static let sectionFoldGap: CGFloat = 4 * Metrics.phone

    /// Counts take their measured width before the activity/fold lanes.
    /// Only the title yields space; no count update changes a row's height.
    /// The working signal, a question, a clock or a new row's dot stands in
    /// one `statusSlot` square ending at `activityRight`, its ink centred
    /// there, so every row's mark lines up in one column. The title's box,
    /// where its fade ends, and the counts stop `statusGap` before that
    /// square; the title stops the row's gap (`trailingGap`) before counts.
    static func reserveLineChanges(_ row: Row, frame: inout Frame, activityRight: CGFloat, scale: CGFloat) {
        let slot = statusSlot(box: frame.box, activityRight: activityRight)
        var slotted = false
        if var corner = frame.corner, !row.hasFold {
            let ink = workingInk(scale: scale)
            corner.origin.x = slot.midX - ink.midX
            corner.origin.y = slot.midY - ink.midY
            frame.corner = corner
            slotted = true
        }
        if var trailing = frame.trailing, let statusInk = row.trailingInk, !row.hasFold {
            trailing.origin.x = slot.midX - statusInk.midX
            trailing.origin.y = slot.midY - statusInk.midY
            frame.trailing = trailing
            slotted = true
        }
        if slotted { frame.label.size.width = max(0, slot.minX - Metrics.statusGap - frame.label.minX) }
        guard row.kind == .row, row.lineChangesWidth > 0 else { return }
        let right: CGFloat
        if slotted {
            right = slot.minX - Metrics.statusGap
        } else {
            right = !row.hasTrailing && !row.hasFold ? activityRight : frame.label.maxX
        }
        let width = min(row.lineChangesWidth, max(0, right - frame.label.minX))
        frame.lineChanges = CGRect(x: right - width, y: frame.box.minY, width: width, height: frame.box.height)
        frame.label.size.width = max(0, right - width - Metrics.trailingGap - frame.label.minX)
    }

    /// The status column's square on a row: `statusSlot` wide and tall,
    /// ending at `activityRight`, on the row's middle.
    public static func statusSlot(box: CGRect, activityRight: CGFloat) -> CGRect {
        let side = Metrics.statusSlot
        return CGRect(x: activityRight - side, y: box.midY - side / 2, width: side, height: side)
    }

    static func workingInk(scale: CGFloat) -> CGRect {
        let scale = max(1, scale)
        let signal = Metrics.workingSignal
        let dots = Braille.origins(width: Int((signal.width * scale).rounded()), height: Int((signal.height * scale).rounded()))
        let left = dots.origins.map(\.x).min() ?? 0
        let top = dots.origins.map(\.y).min() ?? 0
        let right = (dots.origins.map(\.x).max() ?? 0) + dots.diameter
        let bottom = (dots.origins.map(\.y).max() ?? 0) + dots.diameter
        return CGRect(x: CGFloat(left) / scale, y: CGFloat(top) / scale, width: CGFloat(right - left) / scale, height: CGFloat(bottom - top) / scale)
    }

    /// Where a row's mark (or, without one, its label) starts: a top-level
    /// mark centred `endInset` in from the row box, `indent` more per level.
    static func leadingX(depth: Int) -> CGFloat {
        typealias M = Metrics
        return M.markCenter - M.mark / 2 + CGFloat(depth) * M.indent
    }

    /// `SidebarTreeConnectors`: one stem per parent down its mark's centre,
    /// from under the mark to a point past its last child's middle, and an
    /// elbow into each child at its middle, stopping short of its mark.
    static func connectors(_ rows: [Row], _ frames: [Frame]) -> [CGRect] {
        typealias M = Metrics
        var lines: [CGRect] = []
        var parents: [Int: Int] = [:]
        var children: [Int: [Int]] = [:]
        var order: [Int] = []
        for (index, row) in rows.enumerated() where row.depth > 0 && row.kind == .row {
            var parent = index - 1
            while parent >= 0, rows[parent].depth >= row.depth { parent -= 1 }
            guard parent >= 0, rows[parent].depth == row.depth - 1 else { continue }
            parents[index] = parent
            if children[parent] == nil { order.append(parent) }
            children[parent, default: []].append(index)
        }
        for parent in order {
            let kids = children[parent] ?? []
            let parentMark = frames[parent].mark
            let stemX = ((parentMark.map(\.midX) ?? leadingX(depth: rows[parent].depth) + M.mark / 2) - M.line / 2).rounded(.down)
            let top = frames[parent].box.midY + (parentMark.map { $0.height / 2 } ?? M.stemInset)
            let bottom = (kids.map { frames[$0].box.midY }.max() ?? top) + M.line
            lines.append(CGRect(x: stemX, y: top, width: M.line, height: max(0, bottom - top)))
            for kid in kids {
                let end = leadingX(depth: rows[kid].depth) - M.elbowGap
                lines.append(CGRect(x: stemX + M.line, y: (frames[kid].box.midY - M.line / 2).rounded(.down), width: max(0, end - stemX - M.line), height: M.line))
            }
        }
        return lines
    }
}
