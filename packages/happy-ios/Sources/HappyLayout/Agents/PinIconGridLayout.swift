import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The pin group icon picker's grid: square tiles in as many columns as
/// fit between the screen's margins, the grid centred, row after row.
public enum PinIconGridLayout {
    public enum Metrics {
        public static let tile: CGFloat = 52
        public static let gap: CGFloat = 12
        public static let side: CGFloat = 16
        public static let top: CGFloat = 16
        public static let bottom: CGFloat = 24
        /// The glyph inside a tile.
        public static let glyph: CGFloat = 24
        public static let radius: CGFloat = 12
    }

    public struct Result: Equatable, Sendable {
        public var tiles: [CGRect]
        public var contentHeight: CGFloat
        public var columns: Int
    }

    /// `count` tiles across `width`, from `top` (the safe area's) down.
    public static func layout(count: Int, width: CGFloat, top: CGFloat = 0) -> Result {
        typealias M = Metrics
        let room = max(0, width - 2 * M.side)
        let columns = max(1, Int(((room + M.gap) / (M.tile + M.gap)).rounded(.down)))
        let used = CGFloat(columns) * M.tile + CGFloat(columns - 1) * M.gap
        let left = ((width - used) / 2).rounded(.down)
        var tiles: [CGRect] = []
        tiles.reserveCapacity(count)
        for index in 0..<max(0, count) {
            let column = index % columns, row = index / columns
            tiles.append(CGRect(x: left + CGFloat(column) * (M.tile + M.gap), y: top + M.top + CGFloat(row) * (M.tile + M.gap), width: M.tile, height: M.tile))
        }
        let bottom = tiles.last.map { $0.maxY } ?? top + M.top
        return Result(tiles: tiles, contentHeight: bottom + M.bottom, columns: columns)
    }
}
