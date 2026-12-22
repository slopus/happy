import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The sidebar as iOS's inset grouped lists draw theirs, Settings' cards
/// (`SettingsLayout`): each section's heading over a quiet card of its
/// rows, 16 in from the list's edges. Rows before the first heading are a
/// card of their own, with no heading. A separator ends a card and the
/// next one starts `cardGap` on. Rows inside a card stand edge to edge,
/// a hairline between each and the next from where its title starts; a
/// nested row stays in its parent's card, its mark under the parent's
/// title. The tree's lines aren't drawn: the indent says it.
extension SidebarLayout {
    public enum Style: Equatable, Sendable {
        /// Desktop's column (`layout`).
        case plain
        /// iOS's inset grouped cards.
        case grouped
    }

    /// A row's place in its card: the card's corners it rounds (the first
    /// row its top ones, the last its bottom ones), and the hairline under
    /// it, absent under the card's last row.
    public struct Cell: Equatable, Sendable {
        public var roundsTop: Bool
        public var roundsBottom: Bool
        public var separator: CGRect?

        public init(roundsTop: Bool, roundsBottom: Bool, separator: CGRect?) {
            self.roundsTop = roundsTop
            self.roundsBottom = roundsBottom
            self.separator = separator
        }
    }

    /// One card: its frame and the rows in it, by index.
    public struct Group: Equatable, Sendable {
        public var frame: CGRect
        public var rows: Range<Int>

        public init(frame: CGRect, rows: Range<Int>) {
            self.frame = frame
            self.rows = rows
        }
    }

    static func grouped(_ rows: [Row], width: CGFloat, top: CGFloat, bottom: CGFloat, scale: CGFloat) -> Result {
        typealias G = GroupedSidebarMetrics
        let cardX = G.side
        let cardWidth = max(0, width - 2 * G.side)
        let cardRight = cardX + cardWidth
        let hairline = 1 / max(1, scale)
        // A row of a card, as opposed to a heading or a separator.
        func inCard(_ row: Row) -> Bool { row.kind == .row || row.kind == .widget }

        var frames: [Frame] = []
        frames.reserveCapacity(rows.count)
        var groups: [Group] = []
        var y = top
        var card: (start: Int, top: CGFloat)?
        func close(at index: Int) {
            guard let open = card else { return }
            groups.append(Group(frame: CGRect(x: cardX, y: open.top, width: cardWidth, height: y - open.top), rows: open.start..<index))
            card = nil
        }

        for (index, row) in rows.enumerated() {
            // Tiles stand on the ground, not in a card, but part from what follows as one does.
            let afterCard = index > 0 && (inCard(rows[index - 1]) || rows[index - 1].kind == .tiles || rows[index - 1].kind == .card)
            switch row.kind {
            case .tiles:
                close(at: index)
                let box = CGRect(x: cardX, y: y, width: cardWidth, height: height(row))
                var frame = Frame(box: box)
                frame.tiles = SidebarTilesLayout.frames(count: row.tileCount, box: box, scale: scale, grid: row.tileGrid)
                frames.append(frame)
                y += box.height
            case .card:
                // A widget's card is its own card; one after another parts by a card's gap.
                close(at: index)
                if index > 0, rows[index - 1].kind == .card || inCard(rows[index - 1]) { y += G.cardGap }
                let box = CGRect(x: cardX, y: y, width: cardWidth, height: row.cardHeight)
                frames.append(Frame(box: box))
                y += box.height
            case .section:
                close(at: index)
                if afterCard { y += G.headingGap }
                frames.append(heading(row, y: y, cardX: cardX, cardRight: cardRight, scale: scale))
                y += G.headingHeight
            case .separator:
                close(at: index)
                // Only the gap between two cards; nothing is drawn. Beside a
                // grid of tiles, the gap between two tiles.
                let besideTiles = (index > 0 && rows[index - 1].kind == .tiles) || (index + 1 < rows.count && rows[index + 1].kind == .tiles)
                let height = afterCard ? (besideTiles ? SidebarTilesLayout.gap : G.cardGap) : 0
                frames.append(Frame(box: CGRect(x: cardX, y: y, width: cardWidth, height: height)))
                y += height
            case .row, .widget:
                if card == nil {
                    // Rows after a widget's card start a card of their own a gap on.
                    if index > 0, rows[index - 1].kind == .card { y += G.cardGap }
                    card = (index, y)
                }
                let box = CGRect(x: cardX, y: y, width: cardWidth, height: row.kind == .row && row.hasDetail ? G.detailRowHeight : height(row.kind))
                var frame = cellRow(row, box: box, cardRight: cardRight, scale: scale)
                let last = index + 1 == rows.count || !inCard(rows[index + 1])
                let start = frame.label.minX
                frame.cell = Cell(
                    roundsTop: card?.start == index, roundsBottom: last,
                    separator: last ? nil : CGRect(x: start, y: box.maxY - hairline, width: max(0, box.maxX - start), height: hairline)
                )
                frames.append(frame)
                y += box.height
            }
        }
        close(at: rows.count)
        return Result(frames: frames, connectors: [], contentHeight: y + bottom, groups: groups)
    }

    /// A row in a card: the mark `markInset` in from the card (a nested
    /// one an `indent` further a level), the trailing square as far in
    /// from its other side, and between them the plain row's own.
    static func cellRow(_ row: Row, box: CGRect, cardRight: CGFloat, scale: CGFloat) -> Frame {
        typealias G = GroupedSidebarMetrics
        typealias M = Metrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let midY = box.midY
        let trailingRect = CGRect(x: pixel(cardRight - G.endCenter - M.trailing / 2), y: pixel(midY - M.trailing / 2), width: M.trailing, height: M.trailing)
        var frame = Frame(box: box)
        var x = box.minX + G.markInset + CGFloat(row.depth) * G.indent
        if row.hasMark {
            frame.mark = CGRect(x: x, y: midY - M.mark / 2, width: M.mark, height: M.mark)
            x += M.mark + M.markGap
        }
        var right = trailingRect.maxX
        var slot = trailingRect
        if row.hasFold, row.kind == .row {
            let ink = row.foldClosed ? M.chevronRightInk : M.chevronDownInk
            let size = M.chevronGlyph
            frame.chevron = slot
            frame.chevronGlyph = CGRect(x: pixel(cardRight - G.endCenter - size / 2 - ink.dx), y: pixel(midY - size / 2 - ink.dy), width: size, height: size)
            right = slot.minX - M.trailingGap
            slot = slot.offsetBy(dx: -(M.trailing + M.trailingGap), dy: 0)
        }
        if row.hasTrailing {
            frame.trailing = slot
            right = slot.minX - M.trailingGap
        }
        // The renderer places a font-derived x-height baseline in this row box.
        frame.label = CGRect(x: x, y: box.minY, width: max(0, right - x), height: box.height)
        if row.hasTrailing == false, row.kind == .row, row.hasWorkingSignal {
            let signal = M.workingSignal
            frame.corner = CGRect(x: slot.midX - signal.width / 2, y: slot.midY - signal.height / 2, width: signal.width, height: signal.height)
            frame.label.size.width = max(0, slot.minX - M.trailingGap - x)
        }
        reserveLineChanges(row, frame: &frame, activityRight: cardRight - G.markInset, scale: scale)
        if row.hasDetail, row.kind == .row {
            // The title over its detail, the two centred on the row as one.
            let label = frame.label
            frame.label = CGRect(x: label.minX, y: box.minY + G.detailTitleTop, width: label.width, height: G.detailTitleHeight)
            frame.detail = CGRect(x: label.minX, y: frame.label.maxY + G.detailGap, width: max(0, trailingRect.maxX - label.minX), height: G.detailLine)
        }
        return frame
    }

    /// A section's heading over its card: the box the card's width and
    /// `headingHeight` tall; its title from where a top-level mark starts
    /// (after its icon, a pin group's), `headingBottom` above the card; its fold on the rows' trailing
    /// column, on the title's middle, its smaller glyph's ink centred there.
    static func heading(_ row: Row, y: CGFloat, cardX: CGFloat, cardRight: CGFloat, scale: CGFloat) -> Frame {
        typealias G = GroupedSidebarMetrics
        typealias M = Metrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let box = CGRect(x: cardX, y: y, width: max(0, cardRight - cardX), height: G.headingHeight)
        var frame = Frame(box: box)
        let titleY = box.maxY - G.headingBottom - G.headingLine
        let midY = titleY + G.headingLine / 2
        let lane = CGRect(x: pixel(cardRight - G.endCenter - M.trailing / 2), y: pixel(midY - M.trailing / 2), width: M.trailing, height: M.trailing)
        let ink = row.foldClosed ? M.chevronRightInk : M.chevronDownInk
        let shrink = G.headingGlyph / M.chevronGlyph
        frame.chevron = lane
        frame.chevronGlyph = CGRect(x: pixel(cardRight - G.endCenter - G.headingGlyph / 2 - ink.dx * shrink), y: pixel(midY - G.headingGlyph / 2 - ink.dy * shrink), width: G.headingGlyph, height: G.headingGlyph)
        var end = lane.minX
        if row.hasAdd {
            // The "+" takes the fold's square, or the one before it.
            let add = row.hasFold ? lane.offsetBy(dx: -(M.trailing + M.trailingGap), dy: 0) : lane
            frame.add = add
            let start = add.minX - G.headingAddSlop
            frame.addHit = CGRect(x: start, y: box.minY, width: (row.hasFold ? lane.minX : box.maxX) - start, height: box.height)
            end = add.minX
        }
        var x = cardX + G.markInset
        if row.hasMark {
            // A pin group's icon, on the title's line, the title after it.
            frame.mark = CGRect(x: x, y: pixel(midY - G.headingMark / 2), width: G.headingMark, height: G.headingMark)
            x += G.headingMark + G.headingMarkGap
        }
        frame.label = CGRect(x: x, y: titleY, width: max(0, end - sectionFoldGap - x), height: G.headingLine)
        return frame
    }
}
