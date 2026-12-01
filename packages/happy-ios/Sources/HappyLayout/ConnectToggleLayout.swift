import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The first screen's toggle between Happy Cloud and the computer
/// (ConnectToggle): a capsule track as wide as Start under it, split in two
/// equal halves, the chosen one under a capsule thumb `inset` in from the
/// track's edge. Each half's label is centred in it, cut to the half's
/// width less its padding.
///
///     ┌──────────────────────────────┐
///     │ ╭────────────╮               │  48 tall, the thumb 4 in
///     │ │ Happy Cloud│  My computer  │
///     │ ╰────────────╯               │
///     └──────────────────────────────┘
public struct ConnectToggleLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 48
        public static let inset: CGFloat = 4
        /// Kept clear either side of a label in its half.
        public static let labelPadding: CGFloat = 12
    }

    /// Each half's thumb: the thumb sits in `segments[selected]`.
    public var segments: [CGRect]
    /// Each half's label, in its segment.
    public var labels: [CGRect]

    /// `labels` are each label's own one-line size.
    public init(width: CGFloat, labels labelSizes: [CGSize]) {
        typealias M = Metrics
        let count = max(1, labelSizes.count)
        let inner = max(0, width - M.inset * 2)
        let half = inner / CGFloat(count)
        let thumbHeight = M.height - M.inset * 2
        segments = (0..<labelSizes.count).map { CGRect(x: M.inset + half * CGFloat($0), y: M.inset, width: half, height: thumbHeight) }
        labels = zip(segments, labelSizes).map { segment, size in
            let labelWidth = min(ceil(size.width), max(0, segment.width - M.labelPadding * 2))
            let labelHeight = ceil(size.height)
            return CGRect(x: ((segment.width - labelWidth) / 2).rounded(), y: ((segment.height - labelHeight) / 2).rounded(), width: labelWidth, height: labelHeight)
        }
    }

    /// Which half a touch at `x` falls in.
    public func segment(at x: CGFloat) -> Int {
        guard let last = segments.indices.last else { return 0 }
        return segments.firstIndex { x < $0.maxX } ?? last
    }
}
