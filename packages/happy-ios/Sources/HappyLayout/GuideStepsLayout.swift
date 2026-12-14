import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A guide's numbered steps in a column (Continue on your computer): an
/// optional centred line over them, then each step's number in one gutter
/// as wide as the widest, its words after it, and under the words any
/// picture of Happy Desktop for that step, as wide as the words' column
/// and starting where they do, so the numbers stay clear on the left:
///
///     You'll set up AI on your computer.        centred, optional
///     12
///     1.  On your computer, download and …
///     8
///     2.  Open Happy, select Cloud, then …
///         8
///         [ window ]                            the words' column wide
///     8
///     3.  Click Continue mobile onboarding …
///         8
///         [ window ]
public struct GuideStepsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let lineGap: CGFloat = 12
        public static let stepGap: CGFloat = InstallDesktopLayout.Metrics.stepGap
        public static let numberGap: CGFloat = InstallDesktopLayout.Metrics.numberGap
        /// A step's words to the picture under them.
        public static let windowGap: CGFloat = 8
    }

    public struct Step: Equatable, Sendable {
        public var number: CGRect
        public var words: CGRect
        /// Zero where the step has none.
        public var window: CGRect
    }

    public var line: CGRect
    public var steps: [Step]
    /// The words' column: its left edge and width.
    public var wordsX: CGFloat
    public var wordsWidth: CGFloat
    public var height: CGFloat

    /// `windows[i]` measures step i's picture at a width (nil: none).
    public init(width: CGFloat, line lineText: Measurable? = nil, numbers: [Measurable], words: [Measurable], windows: [Measurable?]) {
        typealias M = Metrics
        let lineSize = lineText?.size(fitting: width) ?? .zero
        line = CGRect(x: ((width - lineSize.width) / 2).rounded(), y: 0, width: lineSize.width, height: lineSize.height)
        let numberSizes = numbers.map { $0.size(fitting: width) }
        let gutter = numberSizes.map(\.width).max() ?? 0
        wordsX = gutter + M.numberGap
        wordsWidth = max(0, width - wordsX)
        var y: CGFloat = lineSize.height > 0 ? line.maxY + M.lineGap : 0
        var rows: [Step] = []
        for (index, number) in numberSizes.enumerated() {
            let text = index < words.count ? words[index].size(fitting: wordsWidth) : .zero
            let numberFrame = CGRect(x: 0, y: y, width: gutter, height: number.height)
            let wordsFrame = CGRect(x: wordsX, y: y, width: text.width, height: text.height)
            var bottom = max(numberFrame.maxY, wordsFrame.maxY)
            var window = CGRect.zero
            if index < windows.count, let picture = windows[index] {
                let size = picture.size(fitting: wordsWidth)
                window = CGRect(x: wordsX, y: bottom + M.windowGap, width: size.width, height: size.height)
                bottom = window.maxY
            }
            rows.append(Step(number: numberFrame, words: wordsFrame, window: window))
            y = bottom + M.stepGap
        }
        steps = rows
        height = rows.isEmpty ? max(0, y - M.lineGap) : y - M.stepGap
    }
}
