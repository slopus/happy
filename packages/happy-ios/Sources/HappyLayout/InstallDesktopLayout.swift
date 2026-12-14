import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The screen after the first one's Pair self hosted agent, and Setup desktop app (InstallDesktopViewController,
/// Android's InstallDesktopScreen), laid out as the first screen is so the
/// two read as one: the art in the slides' square at the slides' place,
/// Scan QR code exactly where the first screen's Scan QR code is (its
/// bounds, so it stays put between them and only becomes the filled
/// one; where Start is on a first screen without it), and the words
/// where the slides' words and dots were, in a slide's type. Setup
/// desktop app adds Skip for now, a quiet text action, under Scan QR
/// code, the pair as low as a step's actions:
///
///     TV scene                       the slides' art square and place
///     24 (16 in a short window)
///     Open Happy on your computer
///     12
///     1.  Download Happy on your computer from happy.engineering   the site, a 40 tall target
///     8
///     2.  Follow setup until you see a QR code.
///
/// Under the steps, the screen's picture of Happy Desktop's welcome
/// (`preview`, `DesktopPreviewLayout`), as wide as the words' column, and
/// for Happy Cloud a faint line under it (`hint`):
///
///     2.  Install and open Happy…
///     16
///     [Desktop preview]
///     12
///     A QR code will appear on your computer.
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
/// the lower right between the steps and Scan QR code. Each is placed by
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
        /// The steps to the Desktop preview, and the preview to its line.
        public static let previewGap: CGFloat = 16
        public static let hintGap: CGFloat = 12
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
    /// Skip for now under Scan QR code, a text action as wide; zero without one.
    public var secondary: CGRect
    /// The Desktop preview and the line under it; zero without them.
    public var preview: CGRect = .zero
    public var hint: CGRect = .zero
    /// The picture in its compact form, `compactPreview`'s, for a short phone.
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
    /// starts there. `skip` is a quiet text action's own size under Scan QR code
    /// (Setup desktop app's Skip for now); zero leaves it out.
    public init(size: CGSize, safeArea: LayoutInsets, barBottom: CGFloat, start: StartLayout, title: Measurable, numbers: [Measurable], steps stepWords: [Measurable],
                button buttonSize: CGSize, skip skipSize: CGSize = .zero, preview previewText: Measurable? = nil, compactPreview compactText: Measurable? = nil, hint hintText: Measurable? = nil) {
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
        let side = start.art.height
        let artY = start.gallery.minY + start.art.minY
        // The first screen's slides and dots, or these words if they need more.
        func stage(_ preview: CGSize, _ hint: CGSize) -> CGFloat {
            let words = titleSize.height + M.titleGap + stepsHeight + (preview.height > 0 ? M.previewGap + preview.height : 0)
                + (hint.height > 0 ? M.hintGap + hint.height : 0)
            return max(start.gallery.height, side + start.artGap + words)
        }
        func centred(_ size: CGSize, _ y: CGFloat) -> CGRect {
            CGRect(x: safeArea.left + (width - size.width) / 2, y: y, width: size.width, height: size.height)
        }
        // Scan QR code where the first screen's is (its second action),
        // the same bounds, so it stays put between the two; under Start's
        // place without one. With Skip for now, the pair sits as low as a
        // step's actions (`CloudStageLayout`): Skip `bottomPadding` over
        // the bottom inset, Scan QR code `textActionGap` over it. Taller
        // words push them down by as much, and the content scrolls.
        let skipHeight = ceil(skipSize.height)
        let resting: CGFloat
        if skipHeight > 0 {
            let floor = start.button.maxY + start.bottomPadding - CloudStageLayout.Metrics.bottomPadding
            resting = floor - skipHeight - CloudStageLayout.Metrics.textActionGap - buttonSize.height
        } else {
            resting = start.cloud == .zero ? start.button.minY : start.cloud.minY
        }
        // The picture is as wide as the steps' column. Where it and its line
        // would push Scan QR code down (a short phone), its compact form
        // (`compactPreview`), then without the line, as long as one fits.
        let full = previewText?.size(fitting: textWidth) ?? .zero
        let small = compactText?.size(fitting: textWidth) ?? full
        let line = hintText?.size(fitting: textWidth) ?? .zero
        let choices = [(full, line), (small, line), (small, .zero)]
        let chosen = choices.first { artY + stage($0.0, $0.1) + M.margin <= resting } ?? choices[2]
        let (previewFitted, hintSize) = chosen
        compactPreview = previewFitted != full
        let buttonY = max(resting, artY + stage(previewFitted, hintSize) + M.margin)
        let place = start.cloud == .zero || skipHeight > 0 ? centred(CGSize(width: buttonWidth, height: buttonSize.height), buttonY) : start.cloud
        button = place.offsetBy(dx: 0, dy: buttonY - place.minY)
        secondary = skipHeight > 0 ? CGRect(x: button.minX, y: button.maxY + CloudStageLayout.Metrics.textActionGap, width: button.width, height: skipHeight) : .zero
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
        let stepsBottom = y - (rows.isEmpty ? 0 : M.stepGap)
        y = stepsBottom
        if previewFitted.height > 0 {
            preview = centred(previewFitted, y + M.previewGap)
            y = preview.maxY
        }
        if hintSize.height > 0 {
            hint = centred(hintSize, y + M.hintGap)
            y = hint.maxY
        }
        let blockBottom = y
        // The site's target is its step's words, at least a text action's height around their middle.
        let site = rows.first?.text ?? .zero
        let targetHeight = max(M.linkMinHeight, site.height)
        link = CGRect(x: site.minX - M.linkPadding, y: site.midY - targetHeight / 2, width: site.width + M.linkPadding * 2, height: targetHeight)
        linkLabel = CGRect(x: M.linkPadding, y: (targetHeight - site.height) / 2, width: site.width, height: site.height)
        let lowest = secondary == .zero ? button : secondary
        let under = secondary == .zero ? (start.cloud == .zero ? start.bottomPadding : start.button.maxY + start.bottomPadding - start.cloud.maxY) : CloudStageLayout.Metrics.bottomPadding
        contentHeight = max(size.height, lowest.maxY + under + safeArea.bottom)

        let wordsBottom = max(blockBottom, rows.map { max($0.number.maxY, $0.text.maxY) }.max() ?? self.title.maxY)
        // Each room, and what a filler keeps clear at its bottom end (at its top, always a control's margin).
        typealias Room = (top: CGFloat, bottom: CGFloat, below: CGFloat)
        let upperRoom: Room = (barBottom, art.minY, M.fillerArtMargin)
        let lowerRoom: Room = (max(wordsBottom, link.maxY), button.minY, M.fillerMargin)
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
