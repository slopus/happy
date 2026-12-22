import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The new sidebar's icons widget, as Arc pins its favourites (desktop's
/// `SidebarIconGrid`): four equal tiles to a line, as wide as a card, each
/// its item's mark on a quiet rounded square; as many lines as it takes.
/// A line short of four shares the whole width (Steve): one tile is the
/// line, two are half of it each.
/// A carried row or tile lands before or after the tile nearest it.
///
/// An avatars widget's tiles are the same grid drawn large (`Grid.avatars`,
/// desktop's `SidebarAvatarGrid`): three to a line, each its bot's picture
/// over its name. A line short of three stands centred, as on desktop.
public enum SidebarTilesLayout {
    public static let columns = 4
    /// Between two tiles, across and down; and between a grid and the card
    /// before or after it.
    public static let gap: CGFloat = 8
    public static let tileHeight: CGFloat = 52
    public static let radius: CGFloat = 14
    /// The item's mark in the middle of its tile.
    public static let mark: CGFloat = 28

    /// One kind of grid: how many tiles to a line, how tall each is, and
    /// its corners.
    public struct Grid: Equatable, Sendable {
        public var columns: Int
        public var tileHeight: CGFloat
        public var radius: CGFloat
        /// A last line short of `columns` tiles stands centred across.
        public var centersShortLine = false
        /// A last line short of `columns` tiles shares the whole width.
        public var fillsShortLine = false

        /// An icons widget's.
        public static let icons = Grid(columns: SidebarTilesLayout.columns, tileHeight: SidebarTilesLayout.tileHeight, radius: SidebarTilesLayout.radius, fillsShortLine: true)
        /// An avatars widget's: the bot's picture over one line of its name.
        public static let avatars = Grid(columns: 3, tileHeight: Avatar.top + Avatar.picture + Avatar.nameGap + Avatar.nameLine + Avatar.bottom, radius: Avatar.radius, centersShortLine: true)
    }

    /// An avatars widget's tile (desktop's `.sidebar-avatar-tile`): its
    /// bot's picture `picture` square, `top` from the tile's top, over its
    /// name, one line, `side` in from each edge.
    public enum Avatar {
        public static let top: CGFloat = 10
        public static let side: CGFloat = 6
        public static let bottom: CGFloat = 8
        public static let picture: CGFloat = 44
        /// The picture's corners: an agent's rounded square.
        public static let pictureRadius: CGFloat = 10
        public static let nameGap: CGFloat = 6
        public static let nameSize: CGFloat = 12
        public static let nameLine: CGFloat = 16
        public static let radius: CGFloat = 12
    }

    /// How many lines `count` tiles take: one at least.
    public static func lines(count: Int, grid: Grid = .icons) -> Int { max(1, (max(0, count) + grid.columns - 1) / grid.columns) }

    /// How tall `count` tiles stand, at any width.
    public static func height(count: Int, grid: Grid = .icons) -> CGFloat {
        let lines = CGFloat(lines(count: count, grid: grid))
        return lines * grid.tileHeight + (lines - 1) * gap
    }

    /// Each tile's frame in `box` (its top-left the first tile's), reading
    /// order, on whole pixels at `scale`.
    public static func frames(count: Int, box: CGRect, scale: CGFloat = 3, grid: Grid = .icons) -> [CGRect] {
        let scale = max(1, scale)
        func pixel(_ value: CGFloat) -> CGFloat { (value * scale).rounded() / scale }
        let columns = grid.columns
        let width = max(0, (box.width - CGFloat(columns - 1) * gap) / CGFloat(columns))
        return (0..<max(0, count)).map { index in
            let column = CGFloat(index % columns), line = CGFloat(index / columns)
            let inLine = min(columns, count - index / columns * columns)
            let y = box.minY + line * (grid.tileHeight + gap)
            if grid.fillsShortLine, inLine < columns {
                let shared = max(0, (box.width - CGFloat(inLine - 1) * gap) / CGFloat(inLine))
                let left = box.minX + column * (shared + gap)
                let x = pixel(left)
                return CGRect(x: x, y: y, width: pixel(left + shared) - x, height: grid.tileHeight)
            }
            let shift = grid.centersShortLine ? CGFloat(columns - inLine) * (width + gap) / 2 : 0
            let left = box.minX + shift + column * (width + gap)
            let x = pixel(left)
            let right = pixel(left + width)
            return CGRect(x: x, y: y, width: right - x, height: grid.tileHeight)
        }
    }

    /// An avatars tile's picture: centred across, `Avatar.top` down.
    public static func avatar(in tile: CGRect) -> CGRect {
        let side = Avatar.picture
        return CGRect(x: tile.midX - side / 2, y: tile.minY + Avatar.top, width: side, height: side)
    }

    /// An avatars tile's name: one line under its picture, `Avatar.side`
    /// in from each edge.
    public static func name(in tile: CGRect) -> CGRect {
        CGRect(x: tile.minX + Avatar.side, y: avatar(in: tile).maxY + Avatar.nameGap, width: max(0, tile.width - 2 * Avatar.side), height: Avatar.nameLine)
    }

    /// The mark's square in the middle of `tile`.
    public static func mark(in tile: CGRect) -> CGRect {
        CGRect(x: tile.midX - mark / 2, y: tile.midY - mark / 2, width: mark, height: mark)
    }

    /// The square in a tile's top right where what its item's row says
    /// stands (a working signal, a question, a new item's dot), `badgeInset`
    /// in from its corner.
    public static let badgeInset: CGFloat = 4
    public static func badge(in tile: CGRect) -> CGRect {
        let side = Metrics.trailing
        return CGRect(x: tile.maxX - side - badgeInset, y: tile.minY + badgeInset, width: side, height: side)
    }

    /// `size` in the middle of `box`.
    public static func centered(_ size: CGSize, in box: CGRect) -> CGRect {
        CGRect(x: box.midX - size.width / 2, y: box.midY - size.height / 2, width: size.width, height: size.height)
    }

    /// The tile under `point`, if any.
    public static func index(at point: CGPoint, frames: [CGRect]) -> Int? {
        frames.firstIndex { $0.contains(point) }
    }

    /// Where something carried with its middle at `center` lands among
    /// `frames` (0: first, `frames.count`: last), in reading order: on the
    /// line it is over (above the first, the first; below the last, the
    /// last), after every tile there whose middle it is past.
    public static func place(center: CGPoint, frames: [CGRect]) -> Int {
        guard !frames.isEmpty else { return 0 }
        let tops = Array(Set(frames.map(\.minY))).sorted()
        let line = tops.lastIndex { $0 - gap / 2 <= center.y } ?? 0
        let first = frames.firstIndex { $0.minY == tops[line] } ?? 0
        let onLine = frames.indices.filter { frames[$0].minY == tops[line] }
        return first + onLine.filter { frames[$0].midX < center.x }.count
    }
}
