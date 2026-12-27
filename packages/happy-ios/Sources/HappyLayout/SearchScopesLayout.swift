import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// What search looks for, a row of words under the open search field, one
/// of them picked: a capsule under its word. The row scrolls sideways when
/// its words run past it, from edge to edge of the list's column.
///
///     ( ⌕ Search                       ) (✕)
///     (Everything)  Channels   People   Age…
///     what search finds …
///
/// Each word takes a touch over the row's whole height and up to the next
/// one's; only the capsule is less tall. Frames are the row's content's.
public struct SearchScopesLayout: Equatable, Sendable {
    public enum Metrics {
        /// The least a touch needs, and the row's height until the text is
        /// too large for it.
        public static let height: CGFloat = 44
        /// Over and under the capsule in the row.
        public static let capsuleInset: CGFloat = 6
        /// From the capsule's ends to its word, and over and under it.
        public static let padding: CGFloat = 14
        public static let verticalPadding: CGFloat = 4
        /// From the row's ends to the first and last capsule: the field's own.
        public static let side: CGFloat = GroupedSidebarMetrics.side
        /// How much of the next word shows past the picked one.
        public static let peek: CGFloat = 28
    }

    /// Each word's touch, in the order given.
    public var items: [CGRect]
    public var contentWidth: CGFloat
    private var width: CGFloat

    /// The row's height for words `textHeight` tall.
    public static func height(textHeight: CGFloat) -> CGFloat {
        max(Metrics.height, textHeight.rounded(.up) + 2 * (Metrics.verticalPadding + Metrics.capsuleInset))
    }

    /// The capsule in an item `size` big.
    public static func capsule(in size: CGSize) -> CGRect {
        CGRect(x: 0, y: Metrics.capsuleInset, width: size.width, height: max(0, size.height - 2 * Metrics.capsuleInset))
    }

    /// `textWidths` are the words', in order; the row is `width` wide and
    /// `height` tall. Right to left the first is at the right.
    public init(textWidths: [CGFloat], width: CGFloat, height: CGFloat, rightToLeft: Bool = false) {
        typealias M = Metrics
        self.width = width
        var x = M.side
        var items: [CGRect] = []
        for text in textWidths {
            let item = CGRect(x: x, y: 0, width: max(M.height, text.rounded(.up) + 2 * M.padding), height: height)
            items.append(item)
            x = item.maxX
        }
        let contentWidth = max(width, x + M.side)
        self.contentWidth = contentWidth
        self.items = rightToLeft ? items.map { CGRect(x: contentWidth - $0.maxX, y: 0, width: $0.width, height: height) } : items
    }

    /// Where the row is read from when nothing has moved it: its first word.
    public func start(rightToLeft: Bool) -> CGFloat { rightToLeft ? contentWidth - width : 0 }

    /// Where the row, read from `offset`, scrolls to show item `index` whole
    /// with some of its neighbours: `offset` where it does already.
    public func reveal(_ index: Int, from offset: CGFloat) -> CGFloat {
        guard items.indices.contains(index) else { return offset }
        let item = items[index].insetBy(dx: -Metrics.peek, dy: 0)
        // Wider than the row itself: its middle.
        guard item.width <= width else { return min(max(0, item.midX - width / 2), contentWidth - width) }
        let revealed = min(max(offset, item.maxX - width), item.minX)
        return min(max(0, revealed), contentWidth - width)
    }
}
