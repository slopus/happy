import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

public enum EntityIconPickerMetrics {
    public static let inset: CGFloat = 20
    public static let top: CGFloat = 16
    /// The icon as it stands now, beside its title.
    public static let preview: CGFloat = 64
    public static let previewRadius: CGFloat = 14
    public static let previewGap: CGFloat = 14
    public static let field: CGFloat = 44
    public static let sectionGap: CGFloat = 24
    public static let labelGap: CGFloat = 8
    /// A colour's dot: as large as this, smaller where a row has to fit.
    public static let swatch: CGFloat = 32
    public static let swatchMinGap: CGFloat = 6
    /// A grid tile; its icon fills it, margin and all.
    public static let tile: CGFloat = 56
    /// An emoji's tile: smaller, more of them a row.
    public static let emojiTile: CGFloat = 44
    public static let tileRadius: CGFloat = 12
    public static let tileMinGap: CGFloat = 8
    /// Upload image and Remove icon: full-width buttons.
    public static let button: CGFloat = 44
    public static let buttonGap: CGFloat = 16
    /// Icons, Colour and Emoji, where there is more than one.
    public static let segments: CGFloat = 32
    /// The emoji's search field.
    public static let search: CGFloat = 36
    public static let bottom: CGFloat = 24
}

/// The icon picker's sheet, under its navigation bar, scrolling as one:
///
///     [icon] [ title field            ]
///     [ 🖼 Upload image                ]
///     [ Icons | Colour | Emoji ]          where there is more than one
///     Colour                               Icons alone
///     ● ● ● ● ● ● ● ● ●
///     [ 🔍 Search ]                        Emoji alone
///     Icons / a category
///     ▢ ▢ ▢ ▢ ▢ ▢     the tab's tiles, a section a label
///     ▢ ▢ ▢ ▢ ▢ ▢
///     [ Remove icon                    ]   where it has one
///
/// Without the server's icons (an older server, or none read yet) there
/// is no colour row and no grid: Upload image stands alone.
public struct EntityIconPickerLayout: Equatable, Sendable {
    /// A run of tiles under its own label, or none.
    public struct Grid: Equatable, Sendable {
        public var count: Int
        public var labeled: Bool
        public init(count: Int, labeled: Bool = true) {
            self.count = count
            self.labeled = labeled
        }
    }

    public struct Section: Equatable, Sendable {
        public var label: CGRect?
        public var tiles: [CGRect]
    }

    public var preview: CGRect
    public var field: CGRect
    public var upload: CGRect
    public var segments: CGRect?
    public var colorLabel: CGRect?
    public var colors: [CGRect]
    public var search: CGRect?
    public var sections: [Section]
    public var remove: CGRect?
    public var contentHeight: CGFloat

    /// The first section's label, and every tile in order.
    public var gridLabel: CGRect? { sections.first?.label }
    public var tiles: [CGRect] { sections.flatMap(\.tiles) }

    /// One labelled grid of `tiles`, as the picker with icons alone has it.
    public init(width: CGFloat, safe: LayoutInsets, colors: Int, tiles: Int, removable: Bool, label: CGFloat) {
        self.init(width: width, safe: safe, segments: false, colors: colors, search: false, grids: [Grid(count: tiles)],
                  tile: EntityIconPickerMetrics.tile, removable: removable, label: label)
    }

    /// `width` across, inside `safe`'s sides; `grids` are the tab's
    /// sections, each `tile` square; `label` is a section label's measured
    /// height.
    public init(width: CGFloat, safe: LayoutInsets, segments: Bool, colors: Int, search: Bool, grids: [Grid], tile: CGFloat,
                removable: Bool, label: CGFloat) {
        typealias M = EntityIconPickerMetrics
        let left = max(0, safe.left) + M.inset
        let across = max(0, width - max(0, safe.left) - max(0, safe.right) - 2 * M.inset)
        var y = M.top
        preview = CGRect(x: left, y: y, width: M.preview, height: M.preview)
        let fieldX = left + M.preview + M.previewGap
        field = CGRect(x: fieldX, y: y + ((M.preview - M.field) / 2).rounded(), width: max(0, left + across - fieldX), height: M.field)
        y += M.preview + M.buttonGap
        upload = CGRect(x: left, y: y, width: across, height: M.button)
        y += M.button + M.sectionGap

        if segments {
            self.segments = CGRect(x: left, y: y, width: across, height: M.segments)
            y += M.segments + M.sectionGap
        } else {
            self.segments = nil
        }

        func row(_ count: Int) -> [CGRect] {
            guard count > 0 else { return [] }
            let side = min(M.swatch, max(1, ((across - CGFloat(count - 1) * M.swatchMinGap) / CGFloat(count)).rounded(.down)))
            let gap = count > 1 ? (across - CGFloat(count) * side) / CGFloat(count - 1) : 0
            return (0..<count).map { CGRect(x: (left + CGFloat($0) * (side + gap)).rounded(), y: y, width: side, height: side) }
        }
        if colors > 0 {
            colorLabel = CGRect(x: left, y: y, width: across, height: label)
            y += label + M.labelGap
            self.colors = row(colors)
            y += (self.colors.first?.height ?? 0) + M.sectionGap
        } else {
            colorLabel = nil
            self.colors = []
        }

        if search {
            self.search = CGRect(x: left, y: y, width: across, height: M.search)
            y += M.search + M.sectionGap
        } else {
            self.search = nil
        }

        let filled = grids.filter { $0.count > 0 }
        guard !filled.isEmpty else {
            sections = []
            y -= M.sectionGap
            if removable {
                y += M.buttonGap
                remove = CGRect(x: left, y: y, width: across, height: M.button)
                y += M.button
            } else {
                remove = nil
            }
            contentHeight = y + M.bottom + max(0, safe.bottom)
            return
        }

        let columns = max(1, Int((across + M.tileMinGap) / (tile + M.tileMinGap)))
        let gap = columns > 1 ? (across - CGFloat(columns) * tile) / CGFloat(columns - 1) : 0
        var sections: [Section] = []
        for (index, grid) in filled.enumerated() {
            if index > 0 { y += M.sectionGap }
            var labelFrame: CGRect?
            if grid.labeled {
                labelFrame = CGRect(x: left, y: y, width: across, height: label)
                y += label + M.labelGap
            }
            let top = y
            let tiles = (0..<grid.count).map { index in
                let column = CGFloat(index % columns), line = CGFloat(index / columns)
                return CGRect(x: (left + column * (tile + gap)).rounded(), y: top + line * (tile + M.tileMinGap), width: tile, height: tile)
            }
            if let last = tiles.last { y = last.maxY }
            sections.append(Section(label: labelFrame, tiles: tiles))
        }
        self.sections = sections

        if removable {
            y += M.sectionGap
            remove = CGRect(x: left, y: y, width: across, height: M.button)
            y += M.button
        } else {
            remove = nil
        }
        contentHeight = y + M.bottom + max(0, safe.bottom)
    }
}
