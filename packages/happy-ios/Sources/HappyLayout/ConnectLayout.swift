import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Connect your computer (`ConnectViewController`), the screen after the
/// slides. Its two buttons are pinned in the window where the slides'
/// `StartLayout` has its own, so they are in one place on both; what is
/// over them rises from the hero line only as far as it must to fit
/// (`StartLayout.rise`), then scrolls, fading out under the bar and over
/// the buttons (`fade`).
///
/// The computer's steps, laid out as a slide is so the two read as one:
///
///     TV scene                       the slides' art square and place
///     24 (16 in a short window)
///     Open Happy on your computer
///     12
///     1.  Download Happy on your computer from happy.engineering   the site, a 40 tall target
///     8
///     2.  Follow setup until you see the pairing QR code.
///
/// The two steps are one block (`NumberedStepsLayout`), centred: their numbers start on its left
/// edge in one column, as wide as the wider, and their words start
/// together after it, so a step that wraps wraps under its own words. The
/// block is as wide as its widest step, and never wider than the column.
///
/// Two smaller pictures sit in what room the steps leave, tilted
/// (`Filler`): one at the upper left between the bar and the art (beside it, as high as it goes, where that is too low a room), one at
/// the lower right between the steps and the buttons. Each is placed by
/// the room it has, and the pair is one size: 64 where both have room,
/// smaller on a short phone so the tighter room still holds its picture,
/// turned, with 12 clear between it and anything that takes a tap (the
/// bar, the link, the buttons) and 6 between it and the art. One whose
/// room can't hold 44 is left out (a very short window, large text), so
/// neither ever touches the words, the art or a control, and nothing else
/// moves for them.
public struct ConnectLayout: Equatable, Sendable {
    public enum Metrics {
        /// The title to the first step.
        public static let titleGap: CGFloat = 12
        /// One step to the next, a step's number to its words: the steps' own.
        public static let stepGap: CGFloat = NumberedStepsLayout.Metrics.stepGap
        public static let numberGap: CGFloat = NumberedStepsLayout.Metrics.numberGap
        /// Kept between what scrolls, at its end, and the buttons.
        public static let margin: CGFloat = StartLayout.Metrics.galleryMargin
        /// The site's target, as a text action's (`TextActionLayout`).
        public static let linkMinHeight: CGFloat = TextActionLayout.Metrics.minHeight
        /// What the site's target shows of itself either side of its words.
        public static let linkPadding: CGFloat = 6
        /// A filler's square at its largest, two thirds of the art's, so
        /// it reads as secondary; and the smallest worth showing.
        public static let fillerMaxSide: CGFloat = 64
        public static let fillerMinSide: CGFloat = 44
        /// What a turned filler keeps clear of what takes a tap above or
        /// below it (the bar's buttons, the link, the buttons), of the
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
        /// steps to the buttons; tilted to the right.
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
    public typealias Step = NumberedStepsLayout.Step

    /// In the window: they never scroll.
    public var primary: CGRect
    public var secondary: CGRect
    /// In the scrolled content, as everything after it.
    public var art: CGRect
    public var title: CGRect
    public var steps: [Step]
    /// The site's target, around the first step's words, and in it its label.
    public var link: CGRect
    public var linkLabel: CGRect
    /// The fillers; nil where there is no room for one.
    public var upper: Filler?
    public var lower: Filler?
    /// The scrolled content's height: the window's while it fits.
    public var contentHeight: CGFloat
    /// What scrolls fades out under the bar and over the buttons (`ScrollFade`).
    public var fade: [HeaderScrim.Stop]

    /// `start` is the slides' layout for this window, both its buttons in
    /// it, with its safe area (`safeArea`, without this screen's bar: the
    /// bar sits over the slides' top row). `barBottom` is where this
    /// screen's bar ends, from the window's top. `numbers` and `words`:
    /// each step's; the first's words are the site's link.
    public init(size: CGSize, safeArea: LayoutInsets, barBottom: CGFloat, start: StartLayout, title: Measurable, numbers: [Measurable], words: [Measurable]) {
        typealias M = Metrics
        let width = max(0, size.width - safeArea.horizontal)
        let column = CloudStageLayout.column(size: size, safeArea: safeArea)
        (primary, secondary) = start.pinned(size: size, safeArea: safeArea)
        let hero = start.hero
        art = hero.art
        let titleSize = title.size(fitting: column)
        self.title = CGRect(x: safeArea.left + (width - titleSize.width) / 2, y: hero.title, width: titleSize.width, height: titleSize.height)
        let block = NumberedStepsLayout(width: column, numbers: numbers, words: words)
        steps = block.placed(at: CGPoint(x: safeArea.left + (width - block.size.width) / 2, y: self.title.maxY + M.titleGap))
        // The site's target is its step's words, at least a text action's height around their middle.
        let site = steps.first?.text ?? .zero
        let targetHeight = max(M.linkMinHeight, site.height)
        link = CGRect(x: site.minX - M.linkPadding, y: site.midY - targetHeight / 2, width: site.width + M.linkPadding * 2, height: targetHeight)
        linkLabel = CGRect(x: M.linkPadding, y: (targetHeight - site.height) / 2, width: site.width, height: site.height)
        var bottom = max(steps.map { max($0.number.maxY, $0.text.maxY) }.max() ?? self.title.maxY, link.maxY)
        let rise = StartLayout.rise(art: art, wordsBottom: bottom, buttonsTop: primary.minY, barBottom: barBottom)
        art.origin.y -= rise
        self.title.origin.y -= rise
        for index in steps.indices {
            steps[index].number.origin.y -= rise
            steps[index].text.origin.y -= rise
        }
        link.origin.y -= rise
        bottom -= rise
        contentHeight = max(size.height, bottom + M.margin + size.height - primary.minY)
        fade = ScrollFade.stops(height: size.height, contentHeight: contentHeight, barBottom: barBottom, buttonsTop: primary.minY)
        placeFillers(barBottom: barBottom, wordsBottom: bottom, safeArea: safeArea, width: width)
    }

    private mutating func placeFillers(barBottom: CGFloat, wordsBottom: CGFloat, safeArea: LayoutInsets, width: CGFloat) {
        typealias M = Metrics
        // Each room, and what a filler keeps clear at its bottom end (at its top, always a control's margin).
        typealias Room = (top: CGFloat, bottom: CGFloat, below: CGFloat)
        let above: Room = (barBottom, art.minY, M.fillerArtMargin)
        let lowerRoom: Room = (wordsBottom, primary.minY, M.fillerMargin)
        /// The largest square that, turned by `degrees`, fits `room` with its margins.
        func fit(_ room: Room, _ degrees: CGFloat) -> CGFloat {
            (room.bottom - room.top - M.fillerMargin - room.below) / Self.spread(degrees)
        }
        // With too little over the art, down beside it to the title, where that is clear of the art.
        let upperReach = M.fillerMaxSide * Self.spread(M.upperDegrees) / 2
        let besideArt = fit(above, M.upperDegrees) < M.fillerMinSide
            && max(width * M.upperAcross, M.fillerEdge + upperReach) + upperReach + M.fillerArtMargin <= self.art.minX - safeArea.left
        let upperRoom: Room = besideArt ? (barBottom, self.title.minY, M.fillerMargin) : above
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
        upper = filler(upperRoom, across: M.upperAcross, down: besideArt ? 0 : M.upperDown, degrees: M.upperDegrees)
        lower = filler(lowerRoom, across: M.lowerAcross, down: M.lowerDown, degrees: M.lowerDegrees)
    }

    /// How much wider and taller a square is once turned by `degrees`: its
    /// bounding box over its side.
    public static func spread(_ degrees: CGFloat) -> CGFloat {
        let angle = abs(degrees) * .pi / 180
        return cos(angle) + sin(angle)
    }
}
