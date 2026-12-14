import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The screen after the first one's Pair my computer (InstallDesktopViewController,
/// Android's InstallDesktopScreen), laid out as the first screen is so the
/// two read as one: the art in the slides' square at the slides' place,
/// Scan QR code where the first screen's Scan QR code is (centred, as
/// wide as its label, at least 280, its bottom on that one's), Continue on
/// this phone, quiet, right over it where the "or" is (Start's place where
/// the first screen has no second action), and the words where the
/// slides' words and dots were, in a slide's type:
///
///     TV scene                       the slides' art square and place
///     24 (16 in a short window)
///     Open Happy on your computer
///     12
///     1.  Download Happy on your computer from happy.engineering   the site, a 40 tall target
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
///
/// Two smaller pictures sit in what room is left, tilted, as Android's do
/// (`Filler`): one at the upper left between the bar and the art, one at
/// the lower right between the steps and the actions. Each is placed by
/// the room it has, and the pair is one size: 64 where both have room,
/// smaller on a short phone so the tighter room still holds its picture,
/// turned, with 12 clear between it and anything that takes a tap (the
/// bar, the link, Scan QR code) and 6 between it and the art. One whose
/// room can't hold 44 is left out (a very short window, large text), so
/// neither ever touches the words, the art or a control, and nothing else
/// moves for them.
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
        /// A filler's square at its largest, two thirds of the art's, so
        /// it reads as secondary; and the smallest worth showing.
        /// The steps to the picture of Happy Desktop.
        public static let previewGap: CGFloat = 16
        public static let fillerMaxSide: CGFloat = 64
        public static let fillerMinSide: CGFloat = 44
        /// What a turned filler keeps clear of what takes a tap above or
        /// below it (the bar's buttons, the link, Scan QR code), of the
        /// art, which takes none, and of the window's sides.
        public static let fillerMargin: CGFloat = 12
        public static let fillerArtMargin: CGFloat = 6
        public static let fillerEdge: CGFloat = 8
        /// Where the upper filler's centre is: across the window, and down
        /// its room from the bar to the art; tilted to the left.
        public static let upperAcross: CGFloat = 0.167
        public static let upperDown: CGFloat = 0.55
        public static let upperDegrees: CGFloat = -12
        /// The lower one's: across the window, and down its room from the
        /// steps to Scan QR code; tilted to the right.
        public static let lowerAcross: CGFloat = 0.872
        public static let lowerDown: CGFloat = 0.44
        public static let lowerDegrees: CGFloat = 11
    }

    /// A picture in the screen's free room: a square of `side` about
    /// `center`, turned by `degrees` (clockwise positive).
    public struct Filler: Equatable, Sendable {
        public var center: CGPoint
        public var side: CGFloat
        public var degrees: CGFloat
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
    /// The picture of Happy Desktop under the steps, as wide as their
    /// column; zero without one. `compactPreview` says its compact form
    /// was used, for a short window.
    public var preview: CGRect = .zero
    public var compactPreview = false
    /// The fillers; nil where there is no room for one.
    public var upper: Filler?
    public var lower: Filler?
    /// The scrolled content's height: the window's while it fits.
    public var contentHeight: CGFloat

    /// `start` is the first screen's layout for this window, with its safe
    /// area (`safeArea`, without this screen's bar: the bar sits over the
    /// first screen's top row). `button` is Scan QR code's own size.
    /// `numbers` and `steps` are each step's number and its words; the
    /// first step's words are the site's link. `barBottom` is where this
    /// screen's bar ends, from the window's top: the upper filler's room
    /// starts there. `preview` is the picture under the steps,
    /// `compactPreview` its form for when it would push the actions down.
    /// Where the words still push them down, both follow the words, the
    /// quiet one over Scan QR code, and the step scrolls.
    public init(size: CGSize, safeArea: LayoutInsets, barBottom: CGFloat, start: StartLayout, title: Measurable, numbers: [Measurable], steps stepWords: [Measurable],
                button buttonSize: CGSize, preview previewText: Measurable? = nil, compactPreview compactText: Measurable? = nil) {
        typealias M = Metrics
        let width = max(0, size.width - safeArea.horizontal)
        // The slides' column.
        let textWidth = min(StartLayout.Metrics.columnMaxWidth, max(0, width - StartLayout.Metrics.sidePadding * 2))
        let titleSize = title.size(fitting: textWidth)
        let numberSizes = numbers.map { $0.size(fitting: textWidth) }
        let numberWidth = numberSizes.map(\.width).max() ?? 0
        let wordSizes = stepWords.map { $0.size(fitting: max(0, textWidth - numberWidth - M.numberGap)) }
        let rowHeights = zip(numberSizes, wordSizes).map { max($0.height, $1.height) }
        let stepsHeight = rowHeights.reduce(0, +) + M.stepGap * CGFloat(max(0, rowHeights.count - 1))
        let buttonWidth = min(textWidth, max(StartLayout.Metrics.buttonMinWidth, buttonSize.width))

        // The first screen's slides and dots, or these words if they need more.
        let side = start.art.height
        let artY = start.gallery.minY + start.art.minY
        func stage(_ preview: CGSize) -> CGFloat {
            let words = titleSize.height + M.titleGap + stepsHeight + (preview.height > 0 ? M.previewGap + preview.height : 0)
            return max(start.gallery.height, side + start.artGap + words)
        }
        let full = previewText?.size(fitting: textWidth) ?? .zero
        let small = compactText?.size(fitting: textWidth) ?? full
        func centred(_ size: CGSize, _ y: CGFloat) -> CGRect {
            CGRect(x: safeArea.left + (width - size.width) / 2, y: y, width: size.width, height: size.height)
        }
        let scanSize = CGSize(width: buttonWidth, height: buttonSize.height)
        if start.cloud == .zero {
            // No second action on the first screen: Scan QR code where Start is.
            let fitted = artY + stage(full) + M.margin <= start.button.minY ? full : small
            compactPreview = fitted != full
            button = centred(scanSize, max(start.button.minY, artY + stage(fitted) + M.margin))
            secondary = .zero
        } else {
            // Scan QR code where the first screen's Scan QR code is, its
            // bottom on that one's; the quiet action right over it, where
            // the "or" is, at least a text action's height.
            let linkHeight = max(M.linkMinHeight, start.cloud.minY - start.button.maxY)
            let linkTop = start.cloud.minY - linkHeight
            let fitted = artY + stage(full) + M.margin <= linkTop ? full : small
            compactPreview = fitted != full
            let top = max(linkTop, artY + stage(fitted) + M.margin)
            secondary = CGRect(x: start.cloud.minX, y: top, width: start.cloud.width, height: linkHeight)
            button = centred(scanSize, max(start.cloud.maxY - buttonSize.height, secondary.maxY))
        }
        let fitted = compactPreview ? small : full
        art = centred(CGSize(width: side, height: side), artY)
        var y = art.maxY + start.artGap
        self.title = centred(titleSize, y)
        y = self.title.maxY + M.titleGap
        // The column's left edge, as every guide's steps.
        let blockX = safeArea.left + (width - textWidth) / 2
        var rows: [Step] = []
        for (index, height) in rowHeights.enumerated() {
            rows.append(Step(
                number: CGRect(x: blockX, y: y, width: numberWidth, height: numberSizes[index].height),
                text: CGRect(x: blockX + numberWidth + M.numberGap, y: y, width: wordSizes[index].width, height: wordSizes[index].height)
            ))
            y += height + M.stepGap
        }
        steps = rows
        if fitted.height > 0 {
            preview = centred(fitted, y - M.stepGap + M.previewGap)
        }
        // The site's target is its step's words, at least a text action's height around their middle.
        let site = rows.first?.text ?? .zero
        let targetHeight = max(M.linkMinHeight, site.height)
        link = CGRect(x: site.minX - M.linkPadding, y: site.midY - targetHeight / 2, width: site.width + M.linkPadding * 2, height: targetHeight)
        linkLabel = CGRect(x: M.linkPadding, y: (targetHeight - site.height) / 2, width: site.width, height: site.height)
        let lowest = start.cloud == .zero ? button.maxY + start.bottomPadding : button.maxY + StartLayout.Metrics.cloudBottomPadding
        contentHeight = max(size.height, lowest + safeArea.bottom)

        let wordsBottom = max(preview.maxY, rows.map { max($0.number.maxY, $0.text.maxY) }.max() ?? self.title.maxY)
        // Each room, and what a filler keeps clear at its bottom end (at its top, always a control's margin).
        typealias Room = (top: CGFloat, bottom: CGFloat, below: CGFloat)
        let upperRoom: Room = (barBottom, art.minY, M.fillerArtMargin)
        let lowerRoom: Room = (max(wordsBottom, link.maxY), secondary == .zero ? button.minY : secondary.minY, M.fillerMargin)
        /// The largest square that, turned by `degrees`, fits `room` with its margins.
        func fit(_ room: Room, _ degrees: CGFloat) -> CGFloat {
            (room.bottom - room.top - M.fillerMargin - room.below) / Self.spread(degrees)
        }
        // One size for the pair: the tighter room's, of those that hold a picture at all.
        let fits = [fit(upperRoom, M.upperDegrees), fit(lowerRoom, M.lowerDegrees)]
        let pairSide = min(M.fillerMaxSide, fits.filter { $0 >= M.fillerMinSide }.min() ?? 0).rounded(.down)
        /// A filler in `room`, its centre `across` the window and `down` the
        /// room, kept clear of the room's ends and the window's sides; nil
        /// when the room can't hold it.
        func filler(_ room: Room, across: CGFloat, down: CGFloat, degrees: CGFloat) -> Filler? {
            let reach = pairSide * Self.spread(degrees) / 2
            guard pairSide >= M.fillerMinSide, fit(room, degrees) >= M.fillerMinSide, width >= (reach + M.fillerEdge) * 2 else { return nil }
            let x = min(max(safeArea.left + width * across, safeArea.left + M.fillerEdge + reach), safeArea.left + width - M.fillerEdge - reach)
            let y = min(max(room.top + (room.bottom - room.top) * down, room.top + M.fillerMargin + reach), room.bottom - room.below - reach)
            return Filler(center: CGPoint(x: x, y: y), side: pairSide, degrees: degrees)
        }
        upper = filler(upperRoom, across: M.upperAcross, down: M.upperDown, degrees: M.upperDegrees)
        lower = filler(lowerRoom, across: M.lowerAcross, down: M.lowerDown, degrees: M.lowerDegrees)
    }

    /// Where the TV and the title's top are for the first screen's `start`:
    /// the slides' art square at the slides' place, the title `artGap`
    /// under it. The screens after this one put theirs here too.
    public static func hero(_ start: StartLayout) -> (art: CGRect, title: CGFloat) {
        let art = start.art.offsetBy(dx: start.gallery.minX, dy: start.gallery.minY)
        return (art, art.maxY + start.artGap)
    }

    /// How much wider and taller a square is once turned by `degrees`: its
    /// bounding box over its side.
    public static func spread(_ degrees: CGFloat) -> CGFloat {
        let angle = abs(degrees) * .pi / 180
        return cos(angle) + sin(angle)
    }
}
