import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A strip in a row that scrolls sideways across the whole screen (a wide
/// table's card, `MarkdownLayout.tableCard`). Rows stand inside the safe
/// area's sides (`ChatScreenLayout.transcript`), off an iPhone Duo's
/// vertical bar or a sideways phone's camera; a strip as wide as its row
/// runs on through those sides to the screen's edges, instead of being cut
/// where the row ends. At rest, and scrolled to its end, its content keeps
/// where the row put it, clear of both sides.
///
///     │ row ───────────── │ side │
///     │ [strip ───────────────── │
public struct ScreenStrip: Equatable, Sendable {
    /// The strip, in the row's coordinates: past them at a side.
    public var frame: CGRect
    /// Its scroll view's content insets: the sides it runs through.
    public var insets: LayoutInsets

    /// `sides`: the room between the row and the screen's edges.
    public init(frame: CGRect, rowWidth: CGFloat, sides: LayoutInsets) {
        guard Self.crosses(frame, rowWidth: rowWidth) else {
            self.frame = frame
            insets = .zero
            return
        }
        let left = max(0, sides.left), right = max(0, sides.right)
        self.frame = CGRect(x: frame.minX - left, y: frame.minY, width: frame.width + left + right, height: frame.height)
        insets = LayoutInsets(left: left, right: right)
    }

    /// Whether `frame` goes from one side of its row to the other.
    public static func crosses(_ frame: CGRect, rowWidth: CGFloat) -> Bool {
        rowWidth > 0 && frame.minX <= 0.5 && frame.maxX >= rowWidth - 0.5
    }

    /// How far the strip may scroll, its content `width` wide.
    public func offsets(contentWidth width: CGFloat) -> ClosedRange<CGFloat> {
        let least = -insets.left
        return least...max(least, width + insets.right - frame.width)
    }
}
