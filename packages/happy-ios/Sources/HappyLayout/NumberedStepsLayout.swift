import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Numbered steps as one block, as Open Happy on your computer draws its
/// two (`InstallDesktopLayout`) and onboarding's Set up your computer its
/// three: the numbers in one column, as wide as the widest, and every
/// step's words starting together after it, so a step that wraps wraps
/// under its own words.
///
///     1.  Download Happy from happy.engineering
///         on your computer and open it.
///     8
///     2.  Switch to Happy Cloud at the top, …
///
/// Frames are in the block's own space, from its top left; the block is
/// as wide as its widest step and never wider than `width`. The caller
/// places it (centred, on both screens) with `placed(at:)`.
public struct NumberedStepsLayout: Equatable, Sendable {
    public enum Metrics {
        /// One step to the next.
        public static let stepGap: CGFloat = 8
        /// A step's number to its words.
        public static let numberGap: CGFloat = 8
    }

    /// One numbered step: its number, and its words after the numbers' column.
    public struct Step: Equatable, Sendable {
        public var number: CGRect
        public var text: CGRect

        public init(number: CGRect, text: CGRect) {
            self.number = number
            self.text = text
        }
    }

    public var steps: [Step]
    public var size: CGSize

    /// `numbers` and `words` are each step's number and its words, in order.
    public init(width: CGFloat, numbers: [Measurable], words: [Measurable]) {
        typealias M = Metrics
        let numberSizes = numbers.map { $0.size(fitting: width) }
        let numberWidth = numberSizes.map(\.width).max() ?? 0
        let wordSizes = words.map { $0.size(fitting: max(0, width - numberWidth - M.numberGap)) }
        let rowHeights = zip(numberSizes, wordSizes).map { max($0.height, $1.height) }
        var rows: [Step] = []
        var y: CGFloat = 0
        for (index, height) in rowHeights.enumerated() {
            if index > 0 { y += M.stepGap }
            rows.append(Step(
                number: CGRect(x: 0, y: y, width: numberWidth, height: numberSizes[index].height),
                text: CGRect(x: numberWidth + M.numberGap, y: y, width: wordSizes[index].width, height: wordSizes[index].height)
            ))
            y += height
        }
        steps = rows
        size = CGSize(width: numberWidth + M.numberGap + (wordSizes.map(\.width).max() ?? 0), height: y)
    }

    /// The steps with the block's top left at `origin`.
    public func placed(at origin: CGPoint) -> [Step] {
        steps.map { Step(number: $0.number.offsetBy(dx: origin.x, dy: origin.y), text: $0.text.offsetBy(dx: origin.x, dy: origin.y)) }
    }

    /// The steps with the block centred across `width`, its top at `y`.
    public func centred(in width: CGFloat, y: CGFloat = 0) -> [Step] {
        placed(at: CGPoint(x: (width - size.width) / 2, y: y))
    }
}
