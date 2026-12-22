#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// One class's table as drawn, worked out off the main thread
/// (`MemoryViews.table`): the columns' widths, and each cell's drawing
/// with the links it holds and where.
struct MemoryTablePlan: Sendable {
    struct Cell: Sendable {
        var drawing: CardDrawing
        /// Each link's chip, in the cell, and the entity it opens.
        var chips: [(frame: CGRect, id: String)] = []
        var accessibilityLabel = ""
    }

    var layout = MemoryTableLayout(natural: [], rows: 0, width: 0)
    var header: [Cell] = []
    var rows: [[Cell]] = []
    var recordIds: [String] = []
    var width: CGFloat = 0

    nonisolated static func make(_ table: MemoryViews.Table, width: CGFloat, dark: Bool, displayScale: CGFloat, scale: CGFloat) -> MemoryTablePlan {
        typealias T = MemoryTableLayout.Metrics
        let headerFont = CardFont(.semiBold, 12, scale: scale)
        let nameFont = CardFont(.medium, 15, scale: scale)
        let font = CardFont(.regular, 14, scale: scale)
        let chipFont = CardFont(.medium, 12, scale: scale)
        func measure(_ text: String, _ font: CardFont) -> CGFloat {
            CardText.measure(text, font: font, width: T.most, maxLines: 1, scale: displayScale).width
        }
        // Each column as wide as its widest words, looked at in at most the first 200 rows.
        var natural = table.columns.map { measure($0.title.uppercased(), headerFont) }
        for record in table.records.prefix(200) {
            natural[0] = max(natural[0], measure(record.name, nameFont))
            for (index, cell) in record.cells.enumerated() where index + 1 < natural.count {
                switch cell {
                case .empty: break
                case .text(let text): natural[index + 1] = max(natural[index + 1], measure(text, font))
                case .links(let links):
                    let chips = links.map { measure($0.name, chipFont) + 2 * T.chipPadding + T.chipSwatch + T.chipSwatchGap }
                    natural[index + 1] = max(natural[index + 1], chips.reduce(0, +) + CGFloat(max(0, chips.count - 1)) * T.chipGap)
                }
            }
        }
        let layout = MemoryTableLayout(natural: natural, rows: table.records.count, width: width)
        var plan = MemoryTablePlan(layout: layout, width: width)
        let hairline = 1 / max(1, displayScale)
        func line(_ font: CardFont) -> CGFloat { CardText.line(font, scale: displayScale) }
        plan.header = table.columns.indices.map { index in
            var drawing = CardDrawing(dark: dark, displayScale: displayScale)
            let column = layout.columns[index]
            drawing.marks.append(.fill(CGRect(x: 0, y: 0, width: column.width, height: T.header), Palette.surface))
            let frame = layout.text(column: index, height: T.header, line: line(headerFont)).offsetBy(dx: -column.x, dy: 0)
            drawing.text(table.columns[index].title.uppercased(), headerFont, Palette.settingsSecondary, frame, kern: 0.3)
            drawing.rule(CGRect(x: 0, y: T.header - hairline, width: column.width, height: hairline))
            return Cell(drawing: drawing, accessibilityLabel: table.columns[index].title)
        }
        plan.recordIds = table.records.map(\.id)
        plan.rows = table.records.map { record in
            let cells: [MemoryViews.Cell] = [.text(record.name)] + record.cells
            return cells.enumerated().map { index, cell in
                let column = layout.columns[index]
                var drawing = CardDrawing(dark: dark, displayScale: displayScale)
                var made = Cell(drawing: drawing)
                switch cell {
                case .empty:
                    break
                case .text(let text):
                    let cellFont = index == 0 ? nameFont : font
                    let frame = layout.text(column: index, height: T.row, line: line(cellFont)).offsetBy(dx: -column.x, dy: 0)
                    drawing.text(text, cellFont, index == 0 && !record.disabled ? Palette.text : Palette.settingsSecondary, frame, strike: index == 0 && record.disabled)
                    made.accessibilityLabel = text
                case .links(let links):
                    let frames = layout.chips(column: index, widths: links.map { measure($0.name, chipFont) })
                    for (link, chip) in zip(links, frames) {
                        let frame = chip.offsetBy(dx: -column.x, dy: 0)
                        let hue = MemoryHues.all[MemoryHues.of(link.classId, in: table.hues)]
                        drawing.marks.append(.tile(frame, radius: frame.height / 2, hue.fill))
                        let swatch = CGRect(x: frame.minX + T.chipPadding, y: frame.midY - T.chipSwatch / 2, width: T.chipSwatch, height: T.chipSwatch)
                        drawing.marks.append(.tile(swatch, radius: T.chipSwatch / 2, hue.ink))
                        let textX = swatch.maxX + T.chipSwatchGap
                        let words = CGRect(x: textX, y: frame.midY - line(chipFont) / 2, width: max(0, frame.maxX - T.chipPadding - textX), height: line(chipFont))
                        drawing.text(link.name, chipFont, Palette.text, words)
                        made.chips.append((frame, link.id))
                    }
                    made.accessibilityLabel = links.map(\.name).joined(separator: ", ")
                }
                drawing.rule(CGRect(x: 0, y: T.row - hairline, width: column.width, height: hairline))
                made.drawing = drawing
                return made
            }
        }
        return plan
    }
}

/// The cells' bitmaps, drawn off the main thread as the table scrolls
/// them in and kept a while, so scrolling back shows them at once.
@MainActor
private final class MemoryTableImages {
    private let images = NSCache<NSString, CGImage>()
    /// Bumped by each plan, so no cell keeps a bitmap of the one before.
    private(set) var generation = 0

    init() { images.countLimit = 600 }

    func reset() {
        generation += 1
        images.removeAllObjects()
    }

    func image(_ key: String) -> CGImage? { images.object(forKey: key as NSString) }
    func keep(_ image: CGImage, _ key: String) { images.setObject(image, forKey: key as NSString) }

    nonisolated static func render(_ drawing: CardDrawing, size: CGSize, scale: CGFloat) -> CGImage? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            drawing.draw(in: context.cgContext, bounds: CGRect(origin: .zero, size: size))
        }.cgImage
    }
}

/// A cell's bitmap: its drawing, drawn off the main thread.
private final class MemoryTableCell: UICollectionViewCell {
    private(set) var cell: MemoryTablePlan.Cell?
    private var key = ""
    private var shown = ""
    private var images: MemoryTableImages?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ cell: MemoryTablePlan.Cell, key: String, images: MemoryTableImages) {
        self.cell = cell
        self.key = key
        self.images = images
        isAccessibilityElement = !cell.accessibilityLabel.isEmpty
        accessibilityLabel = cell.accessibilityLabel
        draw()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        draw()
    }

    private func draw() {
        guard let cell, let images, bounds.width > 0, bounds.height > 0 else {
            layer.contents = nil
            shown = ""
            return
        }
        let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        let key = "\(images.generation):\(self.key):\(bounds.width)x\(bounds.height)@\(scale)"
        guard key != shown else { return }
        shown = key
        layer.contentsScale = scale
        if let image = images.image(key) {
            layer.contents = image
            return
        }
        layer.contents = nil
        let (drawing, size) = (cell.drawing, bounds.size)
        Task { [weak self] in
            guard let image = await Task.detached(priority: .userInitiated, operation: { MemoryTableImages.render(drawing, size: size, scale: scale) }).value else { return }
            images.keep(image, key)
            guard let self, self.shown == key else { return }
            self.layer.contents = image
        }
    }
}

/// The grid: one section a row, the header's first and pinned under the
/// bar as the rows scroll under it (`MemoryTableLayout`).
private final class MemoryTableGrid: UICollectionViewLayout {
    var table = MemoryTableLayout(natural: [], rows: 0, width: 0)

    override var collectionViewContentSize: CGSize { table.contentSize }

    override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool { true }

    override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
        guard let collectionView, !table.columns.isEmpty else { return [] }
        var out: [UICollectionViewLayoutAttributes] = []
        let columns = table.columns.indices.filter { rect.minX <= table.columns[$0].x + table.columns[$0].width && table.columns[$0].x <= rect.maxX }
        for row in table.rows(in: rect) {
            for column in columns { out.append(attributes(IndexPath(item: column, section: row + 1), in: collectionView)) }
        }
        for column in columns { out.append(attributes(IndexPath(item: column, section: 0), in: collectionView)) }
        return out
    }

    override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
        guard let collectionView, table.columns.indices.contains(indexPath.item) else { return nil }
        return attributes(indexPath, in: collectionView)
    }

    private func attributes(_ indexPath: IndexPath, in collectionView: UICollectionView) -> UICollectionViewLayoutAttributes {
        let attributes = UICollectionViewLayoutAttributes(forCellWith: indexPath)
        let column = table.columns[indexPath.item]
        let band = indexPath.section == 0
            ? table.header(offset: collectionView.contentOffset, inset: collectionView.adjustedContentInset.top)
            : table.row(indexPath.section - 1)
        attributes.frame = CGRect(x: column.x, y: band.minY, width: column.width, height: band.height)
        attributes.zIndex = indexPath.section == 0 ? 10 : 0
        return attributes
    }
}

/// Memory as a table of one class (`MemoryViews.table`): the name, then a
/// column per field, a link as a chip in its class's colour. A tap on a
/// chip opens what it links to; anywhere else on a row, the row's record.
final class MemoryTableView: UIView, UICollectionViewDataSource, UICollectionViewDelegate {
    var onOpen: ((String) -> Void)?
    private let grid = MemoryTableGrid()
    private lazy var collection = UICollectionView(frame: .zero, collectionViewLayout: grid)
    private(set) var plan = MemoryTablePlan()
    private let images = MemoryTableImages()

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "memory-table"
        collection.backgroundColor = .clear
        collection.alwaysBounceVertical = true
        collection.showsHorizontalScrollIndicator = true
        collection.dataSource = self
        collection.delegate = self
        collection.register(MemoryTableCell.self, forCellWithReuseIdentifier: "cell")
        addSubview(collection)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    var scroll: UIScrollView { collection }

    override func layoutSubviews() {
        super.layoutSubviews()
        collection.frame = bounds
    }

    func show(_ plan: MemoryTablePlan) {
        self.plan = plan
        images.reset()
        grid.table = plan.layout
        collection.reloadData()
    }

    func numberOfSections(in collectionView: UICollectionView) -> Int { plan.rows.count + 1 }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        section == 0 ? plan.header.count : plan.rows[section - 1].count
    }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "cell", for: indexPath)
        (cell as? MemoryTableCell)?.show(indexPath.section == 0 ? plan.header[indexPath.item] : plan.rows[indexPath.section - 1][indexPath.item],
                                         key: "\(indexPath.section):\(indexPath.item)", images: images)
        cell.accessibilityIdentifier = indexPath.section == 0 ? "memory-table-header:\(indexPath.item)" : "memory-table-cell:\(indexPath.section - 1):\(indexPath.item)"
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, shouldHighlightItemAt indexPath: IndexPath) -> Bool { indexPath.section > 0 }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: false)
        guard indexPath.section > 0, plan.recordIds.indices.contains(indexPath.section - 1) else { return }
        let cell = plan.rows[indexPath.section - 1][indexPath.item]
        if let view = collectionView.cellForItem(at: indexPath), let touch = lastTouch.map({ view.convert($0, from: collectionView) }),
           let chip = cell.chips.first(where: { $0.frame.contains(touch) }) {
            onOpen?(chip.id)
            return
        }
        onOpen?(plan.recordIds[indexPath.section - 1])
    }

    /// Where the last finger went down, in the collection, so a tap on a chip opens the chip's.
    private var lastTouch: CGPoint?

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if event?.type == .touches { lastTouch = convert(point, to: collection) }
        return super.hitTest(point, with: event)
    }
}
#endif
