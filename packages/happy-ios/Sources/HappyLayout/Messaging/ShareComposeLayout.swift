import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The share sheet's message, from the top: what is attached in one strip
/// that scrolls sideways, what couldn't be, how the send goes, and the
/// words' card. It scrolls as one where it is taller than the sheet.
public struct ShareComposeLayout: Equatable, Sendable {
    public enum Metrics {
        public static let side: CGFloat = GroupedSidebarMetrics.side
        public static let top: CGFloat = 12
        public static let gap: CGFloat = 12
        public static let tile: CGFloat = 104
        public static let tileGap: CGFloat = 8
        public static let tileRadius: CGFloat = 14
        /// A file's tile is wider: its name is read, not seen.
        public static let fileTile: CGFloat = 168
        public static let padding: CGFloat = 12
        public static let fileIcon: CGFloat = 28
        /// The cross's circle, and the least it is tapped on.
        public static let cross: CGFloat = 22
        public static let crossInset: CGFloat = 6
        public static let hit: CGFloat = 44
        public static let noteGap: CGFloat = 6
        public static let bar: CGFloat = 4
        public static let cardRadius: CGFloat = 20
        public static let field: CGFloat = 120
        public static let noteSize: CGFloat = 13
        public static let fieldSize: CGFloat = 17
        public static let nameSize: CGFloat = 13
        public static let sizeSize: CGFloat = 12
    }

    public enum Tile: Equatable, Sendable { case picture, file }

    /// In the strip's own coordinates.
    public var tiles: [CGRect] = []
    public var stripWidth: CGFloat = 0
    public var strip: CGRect?
    public var notes: [CGRect] = []
    /// The progress bar, while sending.
    public var bar: CGRect?
    /// What went wrong, and its button.
    public var failure: CGRect?
    public var retry: CGRect?
    public var card: CGRect
    /// The words, in the card.
    public var field: CGRect
    public var height: CGFloat

    /// How wide the notes, the failure and the words may be.
    public static func textWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.side) }
    public static func fieldWidth(_ width: CGFloat) -> CGFloat { max(0, textWidth(width) - 2 * Metrics.padding) }

    /// `visible`: what the keyboard leaves of the sheet, which the card fills.
    public init(width: CGFloat, visible: CGFloat, tiles kinds: [Tile], notes noteHeights: [CGFloat] = [], sending: Bool = false,
                failure failureHeight: CGFloat? = nil, retry retrySize: CGSize? = nil, field fieldHeight: CGFloat) {
        typealias M = Metrics
        let inner = Self.textWidth(width)
        var y = M.top
        if !kinds.isEmpty {
            var x = M.side
            for kind in kinds {
                let side = kind == .picture ? M.tile : M.fileTile
                tiles.append(CGRect(x: x, y: 0, width: side, height: M.tile))
                x += side + M.tileGap
            }
            stripWidth = x - M.tileGap + M.side
            strip = CGRect(x: 0, y: y, width: width, height: M.tile)
            y += M.tile + M.gap
        }
        for (index, height) in noteHeights.enumerated() {
            notes.append(CGRect(x: M.side, y: y, width: inner, height: height))
            y += height + (index == noteHeights.count - 1 ? M.gap : M.noteGap)
        }
        if sending {
            bar = CGRect(x: M.side, y: y, width: inner, height: M.bar)
            y += M.bar + M.gap
        }
        if let failureHeight {
            failure = CGRect(x: M.side, y: y, width: inner, height: failureHeight)
            y += failureHeight + M.noteGap
            if let retrySize {
                retry = CGRect(x: M.side, y: y, width: min(inner, retrySize.width), height: max(M.hit, retrySize.height))
                y += max(M.hit, retrySize.height) + M.gap
            }
        }
        let height = max(M.field, fieldHeight + 2 * M.padding, visible - y - M.gap)
        card = CGRect(x: M.side, y: y, width: inner, height: height)
        field = CGRect(x: M.padding, y: M.padding, width: Self.fieldWidth(width), height: height - 2 * M.padding)
        self.height = y + height + M.gap
    }

    /// One tile's parts, in the tile.
    public struct FileTile: Equatable, Sendable {
        public var icon: CGRect
        public var name: CGRect
        public var size: CGRect

        public init(nameHeight: CGFloat, sizeHeight: CGFloat) {
            typealias M = Metrics
            icon = CGRect(x: M.padding, y: M.padding, width: M.fileIcon, height: M.fileIcon)
            let width = M.fileTile - 2 * M.padding
            size = CGRect(x: M.padding, y: M.tile - M.padding - sizeHeight, width: width, height: sizeHeight)
            let top = icon.maxY + 4
            name = CGRect(x: M.padding, y: max(top, size.minY - nameHeight), width: width, height: min(nameHeight, max(0, size.minY - top)))
        }
    }

    /// The cross in a tile's corner: where it is drawn, and where it takes a tap.
    public static func cross(in tile: CGSize) -> (circle: CGRect, hit: CGRect) {
        typealias M = Metrics
        return (CGRect(x: tile.width - M.crossInset - M.cross, y: M.crossInset, width: M.cross, height: M.cross),
                CGRect(x: tile.width - M.hit, y: 0, width: M.hit, height: M.hit))
    }

    /// A page that says one thing, its button under it, in the middle.
    public struct Notice: Equatable, Sendable {
        public var title: CGRect
        public var body: CGRect
        public var button: CGRect?
        public var height: CGFloat

        public static func textWidth(_ width: CGFloat) -> CGFloat { min(320, max(0, width - 2 * 24)) }

        public init(size: CGSize, title titleHeight: CGFloat, body bodyHeight: CGFloat, button buttonSize: CGSize?) {
            let width = Self.textWidth(size.width), x = ((size.width - width) / 2).rounded(.down)
            let content = titleHeight + (bodyHeight > 0 ? 8 + bodyHeight : 0) + (buttonSize.map { 20 + max(Metrics.hit, $0.height) } ?? 0)
            // A little over the middle, and never cut at the top.
            var y = max(24, ((size.height - content) * 0.4).rounded(.down))
            let top = y
            title = CGRect(x: x, y: y, width: width, height: titleHeight)
            y += titleHeight + (bodyHeight > 0 ? 8 : 0)
            body = CGRect(x: x, y: y, width: width, height: bodyHeight)
            y += bodyHeight
            if let buttonSize {
                let wide = min(width, max(140, buttonSize.width))
                button = CGRect(x: ((size.width - wide) / 2).rounded(.down), y: y + 20, width: wide, height: max(Metrics.hit, buttonSize.height))
            }
            height = max(size.height, top + content + 24)
        }
    }
}
