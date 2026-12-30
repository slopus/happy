import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Where an item carried over the new sidebar lands: in the place (a
/// widget, a folder, or the recents) whose drawn span its middle is over,
/// else the nearest one; among an icons widget's tiles in reading order,
/// among a list's, a folder's or the recents' rows past every row whose
/// middle it is below. An unfolded folder's rows part its place's in two
/// spans, which count as one place.
public enum SidebarDropLayout {
    /// What a place draws, in the list's content.
    public enum Kind: Equatable, Sendable {
        /// An item's row, `box` spanning what nests under it too.
        case row(item: String)
        /// An icons or avatars widget's tiles, in reading order, in `grid`.
        case tiles(items: [String], grid: SidebarTilesLayout.Grid = .icons)
        /// An empty widget's place.
        case empty
    }

    public struct Shown: Equatable, Sendable {
        public var kind: Kind
        /// The widget or folder it stands in; nil: the recents.
        public var place: String?
        public var box: CGRect

        public init(kind: Kind, place: String?, box: CGRect) {
            self.kind = kind
            self.place = place
            self.box = box
        }
    }

    /// A place, and where among its items (0: first) without the carried one.
    public struct Drop: Equatable, Sendable {
        public var place: String?
        public var index: Int

        public init(place: String?, index: Int) {
            self.place = place
            self.index = index
        }
    }

    /// Where `item`, its picture's middle at `center`, lands among `shown`
    /// (top first). Nil where nothing is shown.
    public static func drop(center: CGPoint, item: String, shown: [Shown], scale: CGFloat = 3) -> Drop? {
        // Each place's drawn span, in the order shown.
        var spans: [(place: String?, box: CGRect, shown: [Shown])] = []
        for entry in shown {
            if let last = spans.indices.last, spans[last].place == entry.place {
                spans[last].box = spans[last].box.union(entry.box)
                spans[last].shown.append(entry)
            } else {
                spans.append((entry.place, entry.box, [entry]))
            }
        }
        func distance(_ box: CGRect) -> CGFloat {
            center.y < box.minY ? box.minY - center.y : center.y > box.maxY ? center.y - box.maxY : 0
        }
        guard let nearest = spans.indices.min(by: { distance(spans[$0].box) < distance(spans[$1].box) }) else { return nil }
        let span = spans[nearest]
        if let tiles = span.shown.first, case .tiles(let items, let grid) = tiles.kind {
            let frames = SidebarTilesLayout.frames(count: items.count, box: tiles.box, scale: scale, grid: grid)
            let others = zip(items, frames).filter { $0.0 != item }.map(\.1)
            let inside = CGPoint(x: center.x, y: min(max(center.y, tiles.box.minY), tiles.box.maxY))
            return Drop(place: span.place, index: SidebarTilesLayout.place(center: inside, frames: others))
        }
        func rows(_ shown: [Shown]) -> [Shown] {
            shown.filter {
                if case .row(let shown) = $0.kind { return shown != item }
                return false
            }
        }
        // The same place's rows in the spans above it come first.
        let before = spans[..<nearest].filter { $0.place == span.place }.reduce(0) { $0 + rows($1.shown).count }
        return Drop(place: span.place, index: before + rows(span.shown).filter { $0.box.midY < center.y }.count)
    }
}

extension SidebarCarryLayout {
    /// The new sidebar's carried picture's left edge: the row's `box` (its
    /// frame when lifted, `grab` the finger's distance from its left) under
    /// the finger at `finger`, kept inside a view `width` wide.
    public static func sideways(box: CGRect, grab: CGFloat, finger: CGFloat, width: CGFloat) -> CGFloat {
        min(max(finger - grab, 0), max(0, width - box.width))
    }
}
