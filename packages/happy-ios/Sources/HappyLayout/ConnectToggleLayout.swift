import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The first screen's toggle between Self Hosted and Happy Cloud
/// (ConnectToggle): a capsule track as wide as Start under it, split in two
/// equal halves, the chosen one under a capsule thumb `inset` in from the
/// track's edge. Each half's label is centred in it, cut to the half's
/// width less its padding. A half's tag (Happy Cloud's Beta) sits astride
/// the track's top edge, its end `tagInset` in from the half's, as "Last
/// used" sits on a sign-in pill, so the label keeps the whole half.
///
///                         ╭Beta╮
///     ┌──────────────────────────────┐
///     │ ╭────────────╮               │  48 tall, the thumb 4 in
///     │ │ Self Hosted│  Happy Cloud  │
///     │ ╰────────────╯               │
///     └──────────────────────────────┘
public struct ConnectToggleLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 48
        public static let inset: CGFloat = 4
        /// Kept clear either side of a label in its half.
        public static let labelPadding: CGFloat = 12
        /// A tag's end this far in from its half's.
        public static let tagInset: CGFloat = 12
    }

    /// Each half's thumb: the thumb sits in `segments[selected]`.
    public var segments: [CGRect]
    /// Each half's label, in its segment.
    public var labels: [CGRect]
    /// Each half's tag, in the toggle; zero for a half without one.
    public var tags: [CGRect]

    /// `labels` are each label's own one-line size; `tags` each half's
    /// tag's own size, zero (or none given) for a half without one.
    public init(width: CGFloat, labels labelSizes: [CGSize], tags tagSizes: [CGSize] = []) {
        typealias M = Metrics
        let count = max(1, labelSizes.count)
        let inner = max(0, width - M.inset * 2)
        let half = inner / CGFloat(count)
        let thumbHeight = M.height - M.inset * 2
        let segments = (0..<labelSizes.count).map { CGRect(x: M.inset + half * CGFloat($0), y: M.inset, width: half, height: thumbHeight) }
        self.segments = segments
        labels = zip(segments, labelSizes).map { segment, size in
            let labelWidth = min(ceil(size.width), max(0, segment.width - M.labelPadding * 2))
            let labelHeight = ceil(size.height)
            return CGRect(x: ((segment.width - labelWidth) / 2).rounded(), y: ((segment.height - labelHeight) / 2).rounded(), width: labelWidth, height: labelHeight)
        }
        tags = segments.indices.map { number in
            guard tagSizes.indices.contains(number), tagSizes[number].height > 0 else { return .zero }
            let size = CGSize(width: ceil(tagSizes[number].width), height: ceil(tagSizes[number].height))
            return CGRect(x: segments[number].maxX - M.tagInset - size.width, y: (-size.height / 2).rounded(), width: size.width, height: size.height)
        }
    }

    /// Which half a touch at `x` falls in.
    public func segment(at x: CGFloat) -> Int {
        guard let last = segments.indices.last else { return 0 }
        return segments.firstIndex { x < $0.maxX } ?? last
    }
}
