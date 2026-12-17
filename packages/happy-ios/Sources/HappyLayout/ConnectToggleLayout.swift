import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The first screen's toggle between Self Hosted and Happy Cloud
/// (ConnectToggle): a capsule track as wide as Start under it, split in two
/// equal halves, the chosen one under a capsule thumb `inset` in from the
/// track's edge. If either label won't fit, the choices stack and wrap.
/// A half's tag (Happy Cloud's Beta) sits astride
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
        public static let stackedPadding: CGFloat = 8
        public static let trackRadius = height / 2
        public static let thumbRadius = trackRadius - inset
        /// A tag's end this far in from its half's.
        public static let tagInset: CGFloat = 12
    }

    /// Each half's thumb: the thumb sits in `segments[selected]`.
    public var segments: [CGRect]
    /// Each half's label, in its segment.
    public var labels: [CGRect]
    /// Each half's tag, in the toggle; zero for a half without one.
    public var tags: [CGRect]
    public var height: CGFloat
    public var stacked: Bool

    /// The width needed to draw the choices side by side on one line.
    public static func preferredWidth(labels: [Measurable]) -> CGFloat {
        let widest = labels.map { ceil($0.size(fitting: .greatestFiniteMagnitude).width) }.max() ?? 0
        return Metrics.inset * 2 + CGFloat(labels.count) * (widest + Metrics.labelPadding * 2)
    }

    public init(width: CGFloat, labels titles: [Measurable], tags tagSizes: [CGSize] = []) {
        typealias M = Metrics
        let count = CGFloat(max(1, titles.count))
        let inner = max(0, width - M.inset * 2)
        let stacked = Self.preferredWidth(labels: titles) > width
        self.stacked = stacked
        let half = stacked ? inner : inner / count
        let labelLimit = max(0, half - (stacked ? M.stackedPadding : M.labelPadding) * 2)
        let labelSizes = titles.map { $0.size(fitting: labelLimit) }
        let tallest = labelSizes.map { ceil($0.height) }.max() ?? 0
        let thumbHeight = max(M.height - M.inset * 2, tallest + (stacked ? M.labelPadding : 10) * 2)
        height = M.inset * 2 + thumbHeight * (stacked ? count : 1)
        let segments = titles.indices.map { index in
            CGRect(x: M.inset + (stacked ? 0 : half * CGFloat(index)), y: M.inset + (stacked ? thumbHeight * CGFloat(index) : 0),
                   width: half, height: thumbHeight)
        }
        self.segments = segments
        labels = zip(segments, labelSizes).map { segment, size in
            let labelWidth = min(ceil(size.width), labelLimit)
            let labelHeight = ceil(size.height)
            return CGRect(x: ((segment.width - labelWidth) / 2).rounded(), y: ((segment.height - labelHeight) / 2).rounded(), width: labelWidth, height: labelHeight)
        }
        tags = segments.indices.map { number in
            guard tagSizes.indices.contains(number), tagSizes[number].height > 0 else { return .zero }
            let size = CGSize(width: ceil(tagSizes[number].width), height: ceil(tagSizes[number].height))
            let top = stacked ? segments[number].minY : 0
            return CGRect(x: segments[number].maxX - M.tagInset - size.width, y: (top - size.height / 2).rounded(), width: size.width, height: size.height)
        }
    }

    /// Which choice a touch falls in.
    public func segment(at point: CGPoint) -> Int {
        guard let last = segments.indices.last else { return 0 }
        return segments.firstIndex { stacked ? point.y < $0.maxY : point.x < $0.maxX } ?? last
    }
}
