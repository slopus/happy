import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Memory's graph, laid out calm and legible: each class is a hub with its
// records around it on a sunflower (the golden angle, so a few records or
// a thousand fill a disc evenly), and the discs are packed around the
// middle, the largest first, never overlapping. Nothing moves once placed:
// the same graph is laid out the same way every time, on every phone.

public enum MemoryGraphMetrics {
    /// From one record to the next on a disc.
    public static let spacing: CGFloat = 26
    /// A record's dot and a class's hub, as radii.
    public static let node: CGFloat = 6
    public static let hub: CGFloat = 13
    /// Room kept clear around a hub before its first record.
    public static let hubRoom: CGFloat = 2.2
    /// Between two discs.
    public static let gap: CGFloat = 44
    /// How far the view zooms past fitting the graph, out and in.
    public static let leastScale: CGFloat = 0.05
    public static let mostScale: CGFloat = 4
    /// A record's name shows once the dots are this far apart on screen.
    public static let namesFrom: CGFloat = 52
    /// Labels: their words' size, their gap under the node, and how many at once.
    public static let labelSize: CGFloat = 11
    public static let hubLabelSize: CGFloat = 13
    public static let labelGap: CGFloat = 3
    public static let mostLabels = 160
    /// A tap selects the nearest node within this many points of it.
    public static let reach: CGFloat = 28
    /// The selected entity's card over the graph's foot.
    public static let cardSide: CGFloat = 16
    public static let cardBottom: CGFloat = 12
    public static let cardHeight: CGFloat = 64
    public static let cardInset: CGFloat = 14
    public static let cardSwatch: CGFloat = 12
    public static let cardChevron: CGFloat = 16
    public static let cardRadius: CGFloat = 16
}

/// Where every node of the graph goes, in the graph's own points around
/// (0, 0).
public struct MemoryGraphPlacement: Equatable, Sendable {
    public struct Disc: Equatable, Sendable {
        public var center: CGPoint
        public var radius: CGFloat
        /// The hub's point, the disc's middle; nil for a disc of no class.
        public var hub: CGPoint?
        public var members: [CGPoint]
    }

    public var discs: [Disc]
    /// Every node and its room.
    public var bounds: CGRect

    /// `clusters`: each disc's record count and whether it has a hub, in
    /// the order to place them (the largest first).
    public init(clusters: [(members: Int, hub: Bool)]) {
        typealias M = MemoryGraphMetrics
        let golden = CGFloat.pi * (3 - sqrt(5))
        var discs: [Disc] = []
        for cluster in clusters {
            // The first records stand clear of the hub, the rest spiral out.
            let start: CGFloat = cluster.hub ? M.hubRoom : 0.5
            let members = (0..<max(0, cluster.members)).map { index -> CGPoint in
                let step = CGFloat(index)
                let radius = M.spacing * sqrt(step + start)
                let angle = step * golden
                return CGPoint(x: radius * cos(angle), y: radius * sin(angle))
            }
            let reach = cluster.members == 0 ? 0 : M.spacing * sqrt(CGFloat(cluster.members - 1) + start)
            let radius = max(cluster.hub ? M.hub : M.node, reach + M.node)
            discs.append(Disc(center: .zero, radius: radius, hub: cluster.hub ? .zero : nil, members: members))
        }
        // Packed outward along a spiral: each disc at the first point
        // that keeps the gap to every disc already placed.
        var placed: [Disc] = []
        for var disc in discs {
            var point = CGPoint.zero
            if !placed.isEmpty {
                var turn: CGFloat = 0
                let pitch = M.gap / 2
                while true {
                    let distance = pitch * turn / (2 * .pi)
                    point = CGPoint(x: distance * cos(turn), y: distance * sin(turn))
                    if placed.allSatisfy({ hypot($0.center.x - point.x, $0.center.y - point.y) >= $0.radius + disc.radius + M.gap }) { break }
                    // About `pitch / 2` along the spiral each step, however far out.
                    turn += max(0.05, pitch / 2 / max(distance, pitch))
                }
            }
            disc.center = point
            disc.hub = disc.hub.map { _ in point }
            disc.members = disc.members.map { CGPoint(x: $0.x + point.x, y: $0.y + point.y) }
            placed.append(disc)
        }
        self.discs = placed
        if placed.isEmpty {
            bounds = .zero
        } else {
            var box = CGRect.null
            for disc in placed {
                box = box.union(CGRect(x: disc.center.x - disc.radius, y: disc.center.y - disc.radius, width: 2 * disc.radius, height: 2 * disc.radius))
            }
            bounds = box
        }
    }
}

/// How the graph sits in the view: a point `p` of the graph is drawn at
/// `p × scale + offset`.
public struct MemoryGraphViewport: Equatable, Sendable {
    public var scale: CGFloat
    public var offset: CGPoint

    public init(scale: CGFloat = 1, offset: CGPoint = .zero) {
        self.scale = scale
        self.offset = offset
    }

    /// The whole graph centred in `visible`, as large as fits it with a
    /// margin, and never larger than its own size.
    public static func fit(_ bounds: CGRect, in visible: CGRect, margin: CGFloat = 24) -> MemoryGraphViewport {
        guard !bounds.isEmpty, visible.width > 0, visible.height > 0 else { return MemoryGraphViewport(offset: CGPoint(x: visible.midX, y: visible.midY)) }
        let room = CGSize(width: max(1, visible.width - 2 * margin), height: max(1, visible.height - 2 * margin))
        let scale = min(1, room.width / bounds.width, room.height / bounds.height)
        return MemoryGraphViewport(scale: scale, offset: CGPoint(x: visible.midX - bounds.midX * scale, y: visible.midY - bounds.midY * scale))
    }

    public func screen(_ point: CGPoint) -> CGPoint {
        CGPoint(x: point.x * scale + offset.x, y: point.y * scale + offset.y)
    }

    public func graph(_ point: CGPoint) -> CGPoint {
        CGPoint(x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale)
    }

    /// Moved by a finger's `translation`.
    public func panned(by translation: CGPoint) -> MemoryGraphViewport {
        MemoryGraphViewport(scale: scale, offset: CGPoint(x: offset.x + translation.x, y: offset.y + translation.y))
    }

    /// Zoomed by `factor` about `anchor`, a point on screen that stays
    /// where it is, the scale held to `limits`.
    public func zoomed(by factor: CGFloat, around anchor: CGPoint, limits: ClosedRange<CGFloat>) -> MemoryGraphViewport {
        let next = min(limits.upperBound, max(limits.lowerBound, scale * factor))
        let held = graph(anchor)
        return MemoryGraphViewport(scale: next, offset: CGPoint(x: anchor.x - held.x * next, y: anchor.y - held.y * next))
    }

    /// The scales a graph fitted at `fitted` may be zoomed to.
    public static func limits(fitted: CGFloat) -> ClosedRange<CGFloat> {
        min(fitted, MemoryGraphMetrics.leastScale)...max(fitted, MemoryGraphMetrics.mostScale)
    }

    /// The node nearest `point` on screen, within `reach`, by index; nodes
    /// later in `nodes` win a tie, as they are drawn over.
    public func nearest(to point: CGPoint, in nodes: [CGPoint], reach: CGFloat = MemoryGraphMetrics.reach) -> Int? {
        let target = graph(point)
        let most = reach / max(scale, 0.0001)
        var best: (index: Int, distance: CGFloat)?
        for (index, node) in nodes.enumerated() {
            let distance = hypot(node.x - target.x, node.y - target.y)
            if distance <= most, best.map({ distance <= $0.distance }) ?? true { best = (index, distance) }
        }
        return best?.index
    }

    /// Whether records' names show at this scale.
    public var showsNames: Bool { scale * MemoryGraphMetrics.spacing >= MemoryGraphMetrics.namesFrom }

    /// A node's label on screen: centred under the node drawn `radius`
    /// (in the graph's points) at `node`, `size` big.
    public func label(under node: CGPoint, radius: CGFloat, size: CGSize) -> CGRect {
        let point = screen(node)
        return CGRect(x: (point.x - size.width / 2).rounded(), y: (point.y + radius * scale + MemoryGraphMetrics.labelGap).rounded(),
                      width: size.width, height: size.height)
    }
}

/// The selected entity's card at the graph's foot: its class's swatch, its
/// name over its class's, and a chevron, all `cardHeight` tall.
public struct MemoryGraphCardLayout: Equatable, Sendable {
    public var card: CGRect
    public var swatch: CGRect
    public var title: CGRect
    public var subtitle: CGRect
    public var chevron: CGRect

    /// `bounds` the graph's view, `bottom` the safe area's foot inset, the
    /// two lines' heights measured.
    public init(bounds: CGSize, bottom: CGFloat, left: CGFloat = 0, right: CGFloat = 0, maxWidth: CGFloat = .greatestFiniteMagnitude, title: CGFloat, subtitle: CGFloat) {
        typealias M = MemoryGraphMetrics
        let band = max(0, bounds.width - left - right - 2 * M.cardSide)
        let width = min(band, maxWidth)
        let x = left + M.cardSide + ((band - width) / 2).rounded(.down)
        card = CGRect(x: x, y: bounds.height - bottom - M.cardBottom - M.cardHeight, width: width, height: M.cardHeight)
        swatch = CGRect(x: M.cardInset, y: ((M.cardHeight - M.cardSwatch) / 2).rounded(), width: M.cardSwatch, height: M.cardSwatch)
        chevron = CGRect(x: width - M.cardInset - M.cardChevron, y: ((M.cardHeight - M.cardChevron) / 2).rounded(), width: M.cardChevron, height: M.cardChevron)
        let textX = swatch.maxX + 12
        let textWidth = max(0, chevron.minX - 8 - textX)
        let top = ((M.cardHeight - title - 2 - subtitle) / 2).rounded()
        self.title = CGRect(x: textX, y: top, width: textWidth, height: title)
        self.subtitle = CGRect(x: textX, y: top + title + 2, width: textWidth, height: subtitle)
    }
}

/// Memory's table: a name column, then one per field, each as wide as its
/// widest words within bounds, rows of one height, the header pinned to
/// the top as it scrolls.
public struct MemoryTableLayout: Equatable, Sendable {
    public enum Metrics {
        public static let side: CGFloat = 16
        public static let padding: CGFloat = 12
        public static let header: CGFloat = 36
        public static let row: CGFloat = 44
        public static let least: CGFloat = 80
        public static let most: CGFloat = 260
        public static let chipHeight: CGFloat = 24
        public static let chipPadding: CGFloat = 8
        public static let chipGap: CGFloat = 6
        public static let chipSwatch: CGFloat = 8
        public static let chipSwatchGap: CGFloat = 5
    }

    /// Each column's left edge and width, in the table's content.
    public var columns: [(x: CGFloat, width: CGFloat)]
    public var rows: Int
    public var contentSize: CGSize

    public static func == (a: Self, b: Self) -> Bool {
        a.rows == b.rows && a.contentSize == b.contentSize && a.columns.map(\.x) == b.columns.map(\.x) && a.columns.map(\.width) == b.columns.map(\.width)
    }

    /// `natural`: each column's widest words, its header's included. A
    /// table narrower than `width` gives what is left to its last column.
    public init(natural: [CGFloat], rows: Int, width: CGFloat) {
        typealias M = Metrics
        var x = M.side
        var columns: [(x: CGFloat, width: CGFloat)] = []
        for words in natural {
            let column = min(M.most, max(M.least, ceil(words) + 2 * M.padding))
            columns.append((x, column))
            x += column
        }
        if let last = columns.indices.last, x + M.side < width {
            columns[last].width += width - x - M.side
            x = width - M.side
        }
        self.columns = columns
        self.rows = max(0, rows)
        contentSize = CGSize(width: max(width, x + M.side), height: M.header + CGFloat(self.rows) * M.row)
    }

    /// Row `index`, under the header, the content's width.
    public func row(_ index: Int) -> CGRect {
        CGRect(x: 0, y: Metrics.header + CGFloat(index) * Metrics.row, width: contentSize.width, height: Metrics.row)
    }

    /// The rows any part of which is in `visible` (the content's).
    public func rows(in visible: CGRect) -> Range<Int> {
        guard rows > 0 else { return 0..<0 }
        let first = Int(floor((visible.minY - Metrics.header) / Metrics.row))
        let last = Int(ceil((visible.maxY - Metrics.header) / Metrics.row))
        return max(0, first)..<min(rows, max(0, last))
    }

    /// The header's frame when the content is scrolled to `offset` with
    /// `inset` above it: pinned under the bar.
    public func header(offset: CGPoint, inset: CGFloat) -> CGRect {
        CGRect(x: 0, y: max(0, offset.y + inset), width: contentSize.width, height: Metrics.header)
    }

    /// The words of column `index` in a row (or the header) `height` tall.
    public func text(column index: Int, height: CGFloat, line: CGFloat) -> CGRect {
        let column = columns[index]
        return CGRect(x: column.x + Metrics.padding, y: ((height - line) / 2).rounded(), width: max(0, column.width - 2 * Metrics.padding), height: line)
    }

    /// Chips of words `widths` wide along a cell of column `index`, as many
    /// as fit; the last that fits is cut short rather than left out.
    public func chips(column index: Int, widths: [CGFloat]) -> [CGRect] {
        typealias M = Metrics
        let column = columns[index]
        let right = column.x + column.width - M.padding
        var x = column.x + M.padding
        var out: [CGRect] = []
        let y = ((M.row - M.chipHeight) / 2).rounded()
        for words in widths {
            guard x < right - M.chipHeight else { break }
            let width = min(right - x, ceil(words) + 2 * M.chipPadding + M.chipSwatch + M.chipSwatchGap)
            out.append(CGRect(x: x, y: y, width: width, height: M.chipHeight))
            x += width + M.chipGap
        }
        return out
    }
}
