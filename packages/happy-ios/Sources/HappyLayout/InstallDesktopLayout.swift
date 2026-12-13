import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The screen after the first one's Start (InstallDesktopViewController,
/// Android's InstallDesktopScreen), laid out as the first screen is so the
/// two read as one: the art in the slides' square at the slides' place,
/// Scan QR code where Start was (centred, as wide as its label, at least
/// 280, as far above the bottom inset as Start), and the words where the slides' words
/// and dots were, in a slide's type:
///
///     TV scene                       the slides' art square and place
///     24 (16 in a short window)
///     Open Happy on your computer
///     12
///     1.  Download Happy from happy.engineering   the site, a 40 tall target
///     8
///     2.  Follow setup until you see a QR code.
///
/// The two steps are one block, centred: their numbers start on its left
/// edge in one column, as wide as the wider, and their words start
/// together after it, so a step that wraps wraps under its own words. The
/// block is as wide as its widest step, and never wider than the column.
///
/// It is the first screen's `StartLayout` with these words in place of the
/// slides'. Taller words extend the scrollable content below the same art.
public struct InstallDesktopLayout: Equatable, Sendable {
    public enum Metrics {
        /// The title to the first step.
        public static let titleGap: CGFloat = 12
        /// One step to the next.
        public static let stepGap: CGFloat = 8
        /// A step's number to its words.
        public static let numberGap: CGFloat = 8
        public static let margin: CGFloat = StartLayout.Metrics.galleryMargin
        public static let bottomPadding: CGFloat = StartLayout.Metrics.bottomPadding
        /// The site's target, as a text action's (`TextActionLayout`).
        public static let linkMinHeight: CGFloat = TextActionLayout.Metrics.minHeight
        /// What the site's target shows of itself either side of its words.
        public static let linkPadding: CGFloat = 6
    }

    /// One numbered step: its number, and its words after the numbers' column.
    public struct Step: Equatable, Sendable {
        public var number: CGRect
        public var text: CGRect
    }

    public var art: CGRect
    public var title: CGRect
    public var steps: [Step]
    /// The site's target, around the first step's words, and in it its label.
    public var link: CGRect
    public var linkLabel: CGRect
    public var button: CGRect
    public var secondary: CGRect
    /// The scrolled content's height: the window's while it fits.
    public var contentHeight: CGFloat

    /// `start` is the first screen's layout for this window, with its safe
    /// area (`safeArea`, without this screen's bar: the bar sits over the
    /// first screen's top row). `button` is Scan QR code's own size.
    /// `numbers` and `steps` are each step's number and its words; the
    /// first step's words are the site's link.
    public init(size: CGSize, safeArea: LayoutInsets, start: StartLayout, title: Measurable, numbers: [Measurable], steps stepWords: [Measurable], button buttonSize: CGSize) {
        typealias M = Metrics
        let width = max(0, size.width - safeArea.horizontal)
        // The slides' column.
        let textWidth = min(StartLayout.Metrics.columnMaxWidth, max(0, width - StartLayout.Metrics.sidePadding * 2))
        let titleSize = title.size(fitting: textWidth)
        let numberSizes = numbers.map { $0.size(fitting: textWidth) }
        let numberWidth = numberSizes.map(\.width).max() ?? 0
        let wordSizes = stepWords.map { $0.size(fitting: max(0, textWidth - numberWidth - M.numberGap)) }
        let blockWidth = numberWidth + M.numberGap + (wordSizes.map(\.width).max() ?? 0)
        let rowHeights = zip(numberSizes, wordSizes).map { max($0.height, $1.height) }
        let stepsHeight = rowHeights.reduce(0, +) + M.stepGap * CGFloat(max(0, rowHeights.count - 1))
        let buttonWidth = min(textWidth, max(StartLayout.Metrics.buttonMinWidth, buttonSize.width))

        // The first screen's slides and dots, or these words if they need more.
        let side = start.art.height
        let words = titleSize.height + M.titleGap + stepsHeight
        let stage = max(start.gallery.height, side + start.artGap + words)
        let artY = start.gallery.minY + start.art.minY
        let buttonY = max(start.button.minY, artY + stage + M.margin)
        func centred(_ size: CGSize, _ y: CGFloat) -> CGRect {
            CGRect(x: safeArea.left + (width - size.width) / 2, y: y, width: size.width, height: size.height)
        }
        button = centred(CGSize(width: buttonWidth, height: buttonSize.height), buttonY)
        secondary = start.cloud == .zero ? .zero : start.cloud.offsetBy(dx: 0, dy: button.minY - start.button.minY)
        art = centred(CGSize(width: side, height: side), artY)
        var y = art.maxY + start.artGap
        self.title = centred(titleSize, y)
        y = self.title.maxY + M.titleGap
        let blockX = safeArea.left + (width - blockWidth) / 2
        var rows: [Step] = []
        for (index, height) in rowHeights.enumerated() {
            rows.append(Step(
                number: CGRect(x: blockX, y: y, width: numberWidth, height: numberSizes[index].height),
                text: CGRect(x: blockX + numberWidth + M.numberGap, y: y, width: wordSizes[index].width, height: wordSizes[index].height)
            ))
            y += height + M.stepGap
        }
        steps = rows
        // The site's target is its step's words, at least a text action's height around their middle.
        let site = rows.first?.text ?? .zero
        let targetHeight = max(M.linkMinHeight, site.height)
        link = CGRect(x: site.minX - M.linkPadding, y: site.midY - targetHeight / 2, width: site.width + M.linkPadding * 2, height: targetHeight)
        linkLabel = CGRect(x: M.linkPadding, y: (targetHeight - site.height) / 2, width: site.width, height: site.height)
        contentHeight = max(size.height, button.maxY + start.bottomPadding + safeArea.bottom)
    }
}
