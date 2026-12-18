import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The new sidebar's icons widget, as Arc pins its favourites (desktop's
/// `SidebarIconGrid`): four equal tiles to a line, as wide as a card, each
/// its item's mark on a quiet rounded square; as many lines as it takes.
/// A carried row or tile lands before or after the tile nearest it.
public enum SidebarTilesLayout {
    public static let columns = 4
    /// Between two tiles, across and down.
    public static let gap: CGFloat = 8
    public static let tileHeight: CGFloat = 52
    public static let radius: CGFloat = 14
    /// The item's mark in the middle of its tile.
    public static let mark: CGFloat = 28

    /// How many lines `count` tiles take: one at least.
    public static func lines(count: Int) -> Int { max(1, (max(0, count) + columns - 1) / columns) }

    /// How tall `count` tiles stand, at any width.
    public static func height(count: Int) -> CGFloat {
        let lines = CGFloat(lines(count: count))
        return lines * tileHeight + (lines - 1) * gap
    }

    /// Each tile's frame in `box` (its top-left the first tile's), reading
    /// order, on whole pixels at `scale`.
    public static func frames(count: Int, box: CGRect, scale: CGFloat = 3) -> [CGRect] {
        let scale = max(1, scale)
        func pixel(_ value: CGFloat) -> CGFloat { (value * scale).rounded() / scale }
        let width = max(0, (box.width - CGFloat(columns - 1) * gap) / CGFloat(columns))
        return (0..<max(0, count)).map { index in
            let column = CGFloat(index % columns), line = CGFloat(index / columns)
            let x = pixel(box.minX + column * (width + gap))
            let right = pixel(box.minX + column * (width + gap) + width)
            return CGRect(x: x, y: box.minY + line * (tileHeight + gap), width: right - x, height: tileHeight)
        }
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
