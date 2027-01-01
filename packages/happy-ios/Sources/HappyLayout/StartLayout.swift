import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The first screen: the gradient fills the window; ⋯ (the other ways in
/// and Get help) is at the top right; its button is centred across, as wide
/// as its label (at least 280), over a second action
/// (Connect's Sign in or Create a server, whose room the slides keep; the
/// sign-in's GitHub and email), the last of them on every step's bottom
/// line (`CloudStageLayout.bottomLine`); the slides and their dots are centred in the space between.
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
        public static let controlsPadding: CGFloat = 4
        /// Between Start and the second action under it.
        public static let buttonGap: CGFloat = 12
        public static let control: CGFloat = 48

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
        public static let titleGap: CGFloat = 12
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

    public var button: CGRect
    /// The second action under Start (Connect's, the sign-in's GitHub);
    /// zero without one.
    public var cloud: CGRect = .zero
    /// ⋯, the other ways in and Get help: a control at the top right of
    /// the safe area.
    public var more: CGRect
    /// From Start's bottom to the bottom inset: the bottom line, and the
    /// second action over it. The next screen's button sits as high.
    public var bottomPadding: CGFloat
    /// The slides and their dots, in the scrolled content.
    public var gallery: CGRect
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
    /// control's own size for the slides. `galleryTop` puts the slides
    /// there rather than centred, as far as they fit over the buttons; nil
    /// centres them. Every onboarding screen takes the same one, so the art
    /// and the title never move between them.
    public init(size: CGSize, safeArea: LayoutInsets, button buttonSize: CGSize, cloud cloudSize: CGSize = .zero,
                slides: [Slide] = [], dots dotsSize: CGSize = .zero, galleryTop asked: CGFloat? = nil) {
        typealias M = Metrics
        let left = safeArea.left, width = max(0, size.width - safeArea.left - safeArea.right)
        let viewport = max(0, size.height - safeArea.top - safeArea.bottom)
        let compact = viewport < M.compactHeight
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
        let top = M.controlsPadding + M.control
        // Both buttons as wide as the wider, so neither reads as the lesser.
        let buttonWidth = min(width, max(M.buttonMinWidth, buttonSize.width, cloudSize.width))
        let bottom = CloudStageLayout.bottomLine(safeBottom: safeArea.bottom) - safeArea.bottom + (cloudSize.height > 0 ? M.buttonGap + cloudSize.height : 0)
        let fixed = top + M.galleryMargin * 2 + galleryHeight + buttonSize.height + bottom
        let height = max(viewport, fixed)
        let buttonY = safeArea.top + height - bottom - buttonSize.height
        button = CGRect(x: left + (width - buttonWidth) / 2, y: buttonY, width: buttonWidth, height: buttonSize.height)
        if cloudSize.height > 0 {
            cloud = CGRect(x: button.minX, y: button.maxY + M.buttonGap, width: buttonWidth, height: cloudSize.height)
        }
        bottomPadding = bottom
        let free = max(0, buttonY - safeArea.top - top - galleryHeight)
        let centred = safeArea.top + top + free / 2
        // Where it is asked for, but clear of what is under it, and never over the top row.
        let lowest = max(centred, buttonY - M.galleryMargin - galleryHeight)
        let galleryY = asked.map { min(max($0, safeArea.top + top), lowest) } ?? centred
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
        contentHeight = height
    }

    /// The slides' art square and title top in the scrolled content: where
    /// every screen after the slides puts its own.
    public var hero: (art: CGRect, title: CGFloat) {
        let art = art.offsetBy(dx: gallery.minX, dy: gallery.minY)
        return (art, art.maxY + artGap)
    }

    /// How far a Hero rises from the hero line so its words, which end at
    /// `wordsBottom` there, keep `galleryMargin` over its buttons: nothing
    /// where they fit, never so far that its art goes past the bar. What
    /// doesn't fit even then scrolls.
    public static func rise(art: CGRect, wordsBottom: CGFloat, buttonsTop: CGFloat, barBottom: CGFloat) -> CGFloat {
        min(max(0, wordsBottom + Metrics.galleryMargin - buttonsTop), max(0, art.minY - barBottom))
    }

    /// Both buttons pinned in the window for the screens after the slides,
    /// whose content alone scrolls: where they are here, or as the end of
    /// slides too tall for the window has them.
    public func pinned(size: CGSize, safeArea: LayoutInsets) -> (primary: CGRect, secondary: CGRect) {
        let over = max(0, contentHeight + safeArea.vertical - size.height)
        return (button.offsetBy(dx: 0, dy: -over), cloud.offsetBy(dx: 0, dy: -over))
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
