import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The rounded ground under a chip in a composer's line of text. The
/// chip's own text pads its ends, so the ground runs exactly from its first
/// character to its last; a chip that wraps has one on each line.
///
///     ┌ line ───────────────────────────────┐ 1 clear above
///     │ Can you check (@Fix login crash) now │
///     └─────────────────────────────────────┘ 1 clear below
public enum ComposerChipLayout {
    public enum Metrics {
        /// Between the grounds of chips on lines above one another.
        public static let clear: CGFloat = 1
        public static let radius: CGFloat = 7
    }

    /// `from` and `to`: where the chip's text starts and ends on the line,
    /// from the line's own left edge, whichever way it runs.
    public static func ground(from: CGFloat, to: CGFloat, line: CGRect) -> CGRect {
        CGRect(x: line.minX + min(from, to), y: line.minY + Metrics.clear, width: abs(to - from), height: max(0, line.height - 2 * Metrics.clear))
    }

    /// No rounder than its ends allow, for the sliver of one that wraps.
    public static func radius(_ ground: CGRect) -> CGFloat {
        min(Metrics.radius, ground.width / 2, ground.height / 2)
    }
}
