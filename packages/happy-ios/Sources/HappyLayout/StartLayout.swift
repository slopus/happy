import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The first screen, as Android's (ui/start/StartScreen.kt): the gradient
/// fills the window; ⋯ (the other ways in and Get help) is at the top right, Close (where the
/// screen is Connect's, presented) at the top left; the toggle between Happy Cloud and
/// Self Hosted sits 16 over Start; Start is centred across, as wide as its label
/// (at least 200), 48 above the bottom inset, with a second action under it
/// where the screen has one (the first screen's Scan QR code, with a faint
/// "or" between the two; Happy Cloud's welcome's GitHub: Start rises
/// when they don't fit in its 48); the slides and their dots are centred
/// in the space between.
///
/// The slides are happy-desktop's welcome deck (WelcomeDeck.tsx): the art
/// in a fixed square, then the title and its line. Every slide's title gets
/// the room of the tallest title and every line the room of the tallest
/// line, so nothing moves as the slides change: the art, each title's
/// first line, each line's first line and the dots stay where they are. When it all outgrows the window (large text, a phone on
/// its side) nothing is free and it scrolls.
public struct StartLayout: Equatable, Sendable {
    public enum Metrics {
        public static let buttonMinWidth: CGFloat = 280
        public static let bottomPadding: CGFloat = 48
        public static let controlsPadding: CGFloat = 4
        /// Between Start and the second action under it.
        public static let buttonGap: CGFloat = 12
        /// Above and below the "or" between Start and the second action,
        /// the same both sides, in place of `buttonGap`.
        public static let separatorGap: CGFloat = 12
        /// Kept under the second action, above the bottom inset; Start
        /// rises only when the two don't fit in its own 48.
        public static let cloudBottomPadding: CGFloat = 24
        public static let control: CGFloat = 48
        /// Between the toggle and Start under it.
        public static let toggleGap: CGFloat = 16

        /// The art's square: a phone's, a tablet's, and a short window's.
        public static let art: CGFloat = 96
        public static let artRegular: CGFloat = 128
        public static let artCompact: CGFloat = 56
        /// The Happy mark fills this much of the square.
        public static let artFill: CGFloat = 0.8
        /// The liquid metal cloud's square, around the art's centre: the
        /// cloud is wider than tall, so at this size its ink is as tall as
        /// the art's square and still inside it, and reads as large as the
        /// scenes on the other slides.
        public static let cloudScale: CGFloat = 1.3
        public static let artGap: CGFloat = 24
        public static let artGapCompact: CGFloat = 16
        public static let titleGap: CGFloat = 8
        public static let dotsGap: CGFloat = 24
        public static let dotsGapCompact: CGFloat = 12
        /// Kept clear above and below the slides when it scrolls.
        public static let galleryMargin: CGFloat = 16
        /// The words' column: 24 in from the safe area, at most 440.
        public static let sidePadding: CGFloat = 24
        public static let columnMaxWidth: CGFloat = 440
        /// Below this much height (a phone on its side) the art shrinks.
        public static let compactHeight: CGFloat = 600
        /// From this width and height (a tablet) the art grows.
        public static let regularWidth: CGFloat = 600
        public static let regularHeight: CGFloat = 700
    }

    /// One slide's words, measured at the column's width.
    public struct Slide {
        public var title: Measurable
        public var body: Measurable

        public init(title: Measurable, body: Measurable) {
            self.title = title
            self.body = body
        }
    }

    /// Where the slides are and how big: every onboarding screen takes the
    /// same one, so the art and the title never move between them.
    public struct Place: Equatable, Sendable {
        /// The slides' top, in the scrolled content.
        public var top: CGFloat
        /// The short window's art and gaps.
        public var compact: Bool
        /// Up beside ⋯, whose row the art's square clears.
        public var tucks: Bool

        public init(top: CGFloat, compact: Bool = false, tucks: Bool = false) {
            self.top = top
            self.compact = compact
            self.tucks = tucks
        }
    }

    public var button: CGRect
    /// The toggle over Start, as wide as Start; zero without one.
    public var toggle: CGRect = .zero
    /// The second action under Start (the first screen's Scan QR code,
    /// the welcome's GitHub); zero without one.
    public var cloud: CGRect = .zero
    /// The "or" between Start and the second action, its own size,
    /// centred; zero without one.
    public var separator: CGRect = .zero
    /// ⋯, the other ways in and Get help: a control at the top right of
    /// the safe area.
    public var more: CGRect
    /// Close, Connect's: a control at the top left, mirroring ⋯.
    public var close: CGRect
    /// From Start's bottom to the bottom inset: 48, or more to fit the
    /// second action under it. The next screen's button sits as high.
    public var bottomPadding: CGFloat
    /// The slides and their dots, in the scrolled content.
    public var gallery: CGRect
    /// Where that is, for another screen to put its own there.
    public var place: Place
    /// In `gallery`: the pages, side by side in a pager this big.
    public var pager: CGRect
    /// In `gallery`: the dots, centred under the pager.
    public var dots: CGRect
    /// In a page: the art's square (a scene fills it) and the Happy mark
    /// in it.
    public var art: CGRect
    public var mark: CGRect
    /// In a page: the liquid metal cloud's square, `cloudScale` times the
    /// art's around its centre. Wider than the art; its ink stays in the
    /// art's row, so the words don't move.
    public var metal: CGRect
    /// Between the art and the words (less in a short window).
    public var artGap: CGFloat
    /// In a page: each slide's title and line.
    public var titles: [CGRect]
    public var bodies: [CGRect]
    /// The scrolled content's height, the safe area's when it all fits.
    public var contentHeight: CGFloat

    /// `button` is Start's own size, as wide as its label; it is widened
    /// to the minimum and kept inside the safe area. `dots` is the page
    /// control's own size for the slides. `separator` is the "or"'s own
    /// size, between Start and `cloud`, the second action; zero leaves it
    /// out. `toggle` is the toggle's height; zero leaves it out.
    /// `place` puts the slides there rather than centred, as far as they
    /// fit over the buttons; nil centres them.
    public init(size: CGSize, safeArea: LayoutInsets, button buttonSize: CGSize, cloud cloudSize: CGSize = .zero, separator separatorSize: CGSize = .zero,
                slides: [Slide] = [], dots dotsSize: CGSize = .zero, toggle toggleHeight: CGFloat = 0, place asked: Place? = nil) {
        typealias M = Metrics
        let left = safeArea.left, width = max(0, size.width - safeArea.left - safeArea.right)
        let viewport = max(0, size.height - safeArea.top - safeArea.bottom)
        let squeezed = asked?.compact ?? false, tucks = asked?.tucks ?? false
        let compact = squeezed || viewport < M.compactHeight
        let galleryMargin: CGFloat = squeezed ? 6 : M.galleryMargin
        let regular = !compact && width >= M.regularWidth && viewport >= M.regularHeight
        let side = regular ? M.artRegular : compact ? M.artCompact : M.art
        let artGap = compact ? M.artGapCompact : M.artGap
        let dotsGap = compact ? M.dotsGapCompact : M.dotsGap

        // The words: the tallest title's room, then the tallest line's.
        let column = min(M.columnMaxWidth, max(0, width - M.sidePadding * 2))
        let measured = slides.map { (title: $0.title.height(fitting: column), body: $0.body.height(fitting: column)) }
        let titleRoom = measured.map(\.title).max() ?? 0
        let words = measured.isEmpty ? 0 : titleRoom + M.titleGap + (measured.map(\.body).max() ?? 0)
        let pagerHeight = side + artGap + words
        let dotsWidth = min(width, dotsSize.width)
        let galleryHeight = pagerHeight + dotsGap + dotsSize.height

        // Under ⋯'s row, over Start.
        let top = tucks ? M.controlsPadding : M.controlsPadding + M.control
        // Both buttons as wide as the wider, so neither reads as the lesser.
        let buttonWidth = min(width, max(M.buttonMinWidth, buttonSize.width, cloudSize.width))
        // Between Start and the second action: 12, or the "or" 12 from each.
        let separated = cloudSize.height > 0 && separatorSize.height > 0
        let gap = separated ? M.separatorGap * 2 + ceil(separatorSize.height) : M.buttonGap
        // Start keeps its 48 unless the second action and its own 24 need more.
        let bottom = cloudSize.height > 0 ? max(M.bottomPadding, gap + cloudSize.height + M.cloudBottomPadding) : M.bottomPadding
        let aboveRoom = toggleHeight > 0 ? toggleHeight + M.toggleGap : 0
        let fixed = top + galleryMargin * 2 + galleryHeight + aboveRoom + buttonSize.height + bottom
        let height = max(viewport, fixed)
        let buttonY = safeArea.top + height - bottom - buttonSize.height
        button = CGRect(x: left + (width - buttonWidth) / 2, y: buttonY, width: buttonWidth, height: buttonSize.height)
        if toggleHeight > 0 {
            toggle = CGRect(x: button.minX, y: buttonY - M.toggleGap - toggleHeight, width: buttonWidth, height: toggleHeight)
        }
        if cloudSize.height > 0 {
            cloud = CGRect(x: button.minX, y: button.maxY + gap, width: buttonWidth, height: cloudSize.height)
        }
        if separated {
            let width = min(buttonWidth, ceil(separatorSize.width))
            separator = CGRect(x: button.minX + ((buttonWidth - width) / 2).rounded(), y: button.maxY + M.separatorGap,
                               width: width, height: ceil(separatorSize.height))
        }
        bottomPadding = bottom
        let free = max(0, buttonY - aboveRoom - safeArea.top - top - galleryHeight)
        let centred = safeArea.top + top + free / 2
        // Where it is asked for, but clear of what is under it, and never over the top row.
        let lowest = max(centred, buttonY - aboveRoom - galleryMargin - galleryHeight)
        let galleryY = asked.map { min(max($0.top, safeArea.top + top), lowest) } ?? centred
        place = Place(top: galleryY, compact: squeezed, tucks: tucks)
        gallery = CGRect(x: left, y: galleryY, width: width, height: galleryHeight)
        pager = CGRect(x: 0, y: 0, width: width, height: pagerHeight)
        dots = CGRect(x: (width - dotsWidth) / 2, y: pagerHeight + dotsGap, width: dotsWidth, height: dotsSize.height)

        art = CGRect(x: (width - side) / 2, y: 0, width: side, height: side)
        let markSide = side * M.artFill
        mark = CGRect(x: art.midX - markSide / 2, y: art.midY - markSide / 2, width: markSide, height: markSide)
        let metalSide = side * M.cloudScale
        metal = CGRect(x: art.midX - metalSide / 2, y: art.midY - metalSide / 2, width: metalSide, height: metalSide)
        let columnX = (width - column) / 2
        let titleY = side + artGap
        titles = measured.map { CGRect(x: columnX, y: titleY, width: column, height: $0.title) }
        bodies = measured.map { CGRect(x: columnX, y: titleY + titleRoom + M.titleGap, width: column, height: $0.body) }
        self.artGap = artGap

        more = CGRect(
            x: size.width - safeArea.right - M.controlsPadding - M.control,
            y: safeArea.top + M.controlsPadding,
            width: M.control, height: M.control
        )
        close = CGRect(x: left + M.controlsPadding, y: safeArea.top + M.controlsPadding, width: M.control, height: M.control)
        contentHeight = height
    }

    /// Page `index`'s frame in the pager's content.
    public func page(_ index: Int) -> CGRect {
        CGRect(x: CGFloat(index) * pager.width, y: 0, width: pager.width, height: pager.height)
    }

    /// The pager's content for `count` pages.
    public func pagerContent(count: Int) -> CGSize {
        CGSize(width: CGFloat(count) * pager.width, height: pager.height)
    }

    /// Which of `count` pages is showing when the pager is scrolled to
    /// `offset`: the one covering most of it.
    public func pageShowing(offset: CGFloat, count: Int) -> Int {
        guard count > 0, pager.width > 0 else { return 0 }
        return min(count - 1, max(0, Int((offset / pager.width).rounded())))
    }
}
