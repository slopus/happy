import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The sign-in (CloudWelcomeViewController), laid out as the first screen
/// is so the two read as one flow: Happy Cloud's slide in the first
/// screen's gallery with its top where the slides' is (as far as it fits),
/// Continue with Apple where Start is, Continue with Google 12 under it,
/// and Sign in with GitHub under them (12 under, 24 above the bottom inset,
/// Apple's and Google's rising to make room), Continue with email 12 under
/// GitHub's when there is one, in Connect's second button's place, all as
/// wide as the widest (the first screen's 280 at least).
public struct CloudWelcomeLayout: Equatable, Sendable {
    public enum Metrics {
        /// Between Apple's button and Google's.
        public static let googleGap: CGFloat = StartLayout.Metrics.buttonGap
        /// The "Last used" badge's end this far in from the button's.
        public static let badgeInset: CGFloat = 20
    }

    /// The first screen's layout with Apple's and Google's buttons as Start
    /// and GitHub's as the action under it: the gallery, its pages and dots,
    /// and the scrolled content's height.
    public var start: StartLayout
    /// Continue with Apple.
    public var button: CGRect
    /// Continue with Google, under it; zero without one.
    public var google: CGRect
    /// Sign in with GitHub, under them.
    public var secondary: CGRect
    /// Continue with email, under GitHub's; zero without it.
    public var tertiary: CGRect = .zero

    /// The "Last used" badge on `button`: astride its top edge, its end
    /// `badgeInset` in from the button's, so the button's words never move.
    public static func badge(_ size: CGSize, on button: CGRect) -> CGRect {
        CGRect(x: button.maxX - Metrics.badgeInset - size.width, y: (button.minY - size.height / 2).rounded(),
               width: size.width, height: size.height)
    }

    /// `safeArea` is the first screen's (without this one's bar, which
    /// sits over the first screen's top row). `button`, `google`,
    /// `secondary` and `tertiary` are the buttons' own sizes; a zero
    /// `google` or `tertiary` leaves that one out. `galleryTop` is where
    /// every onboarding screen's slides are, which this takes as far as it fits.
    public init(size: CGSize, safeArea: LayoutInsets, button buttonSize: CGSize, google googleSize: CGSize = .zero, secondary: CGSize,
                tertiary: CGSize = .zero, slides: [StartLayout.Slide], dots: CGSize, galleryTop: CGFloat? = nil) {
        let googleRoom = googleSize.height > 0 ? Metrics.googleGap + googleSize.height : 0
        // Apple's button and Google's are one block where Start is;
        // GitHub's and email's one block under it, as `StartLayout`'s
        // second action, the last 24 above the bottom inset.
        let lower = tertiary.height > 0
            ? CGSize(width: max(secondary.width, tertiary.width), height: secondary.height + StartLayout.Metrics.buttonGap + tertiary.height)
            : secondary
        start = StartLayout(size: size, safeArea: safeArea,
                            button: CGSize(width: max(buttonSize.width, googleSize.width), height: buttonSize.height + googleRoom),
                            cloud: lower, slides: slides, dots: dots, galleryTop: galleryTop)
        let block = start.button
        button = CGRect(x: block.minX, y: block.maxY - googleRoom - buttonSize.height, width: block.width, height: buttonSize.height)
        google = googleSize.height > 0
            ? CGRect(x: block.minX, y: block.maxY - googleSize.height, width: block.width, height: googleSize.height)
            : .zero
        let cloud = start.cloud
        self.secondary = CGRect(x: cloud.minX, y: cloud.minY, width: cloud.width, height: secondary.height)
        if tertiary.height > 0 {
            self.tertiary = CGRect(x: cloud.minX, y: cloud.maxY - tertiary.height, width: cloud.width, height: tertiary.height)
        }
    }
}

/// One of Happy Cloud's steps after its welcome (CloudStageViewController):
/// art, a title, a line, what the step holds, and its actions at the
/// bottom, all in the slides' column (24 in from the safe area, at most
/// 440):
///
///     art                        a scene's or a picture's 96 square
///     24                         (a picture's caption, 4 under it, fills it)
///     title
///     12
///     line                       room for two lines kept
///     32
///     content                    when there is any
///     24 at least                (a form: 24, whatever the room)
///     actions                    16 above the bottom inset (or 16 above
///                                the screen's edge where there is none)
///
/// Every step puts its art and title in the same place: where a reference
/// step (a field and its status line under two lines, one action) is
/// centred in the room over the actions, as desktop's centred setup pages
/// are, a step whose action is in its content too. A step whose own steady
/// block (`steadyBody`, `steadyContent`: a status line at the room kept for
/// it) doesn't fit under that place rises only as far as it must, never
/// above its top margin; past that the screen scrolls. What then comes and
/// goes grows down from where the block already is, so an error, a hint or
/// a list arriving never moves the title. The actions ride the keyboard,
/// and the place rises with them. The art never goes: where the keyboard
/// leaves no room for it, it scrolls up with the title and words, under
/// the bar (Kirill, 2026-12-15). A step without a line keeps no room for
/// one.
///
/// A step whose content is a list (`pinsActions`) starts at
/// the same place whatever the list's length, and its actions stay where
/// they rest: its art, title and line stay put too, and only the list
/// scrolls, between them and the actions (`listTop`). However long the
/// list, the actions are in sight, and scrolled to its end the list stops
/// 24 over them.
///
/// Onboarding's steps raise their header (`raised`): the art sits 8 under
/// the bar rather than where the reference step is centred, the title and
/// line follow at their gaps, and what the step holds starts 24 under the
/// line, so a list shows more of itself. A raised list with less than
/// `raisedListRoom` left for it under the header (very large text, or the
/// keyboard up) takes the header with it as it scrolls (`headerScrolls`).
public struct CloudStageLayout: Equatable, Sendable {
    /// What is left of a step that scrolls whole (`scrollsHeader`) down its
    /// scroll of `height`, its pinned action's middle at `from`: whole down
    /// to `footFadeReach` of the way up from the foot to there, then a fade
    /// into the ground along home's dock's curve (`HeaderScrim.footCurve`),
    /// `footFadePeak` of it gone at the screen's foot: home's, a little
    /// more and from higher (Kirill, 2026-12-15; deeper and earlier again the same day). Locations run from the
    /// scroll's top (0) to its foot (1). With nothing under `from` the
    /// step is whole.
    public static func footFade(height: CGFloat, from: CGFloat) -> [HeaderScrim.Stop] {
        guard height > 0, from < height else { return [.init(location: 0, alpha: 1), .init(location: 1, alpha: 1)] }
        let top = max(0, height - (height - max(0, from)) * Metrics.footFadeReach)
        let steps = HeaderScrim.featherSteps
        let foot = (0...steps).map { step in
            let t = Double(step) / Double(steps)
            let gone = Metrics.footFadePeak * pow(t, HeaderScrim.footCurve)
            return HeaderScrim.Stop(location: Double((top + CGFloat(t) * (height - top)) / height), alpha: ((1 - gone) * 10_000).rounded() / 10_000)
        }
        return (top > 0 ? [.init(location: 0, alpha: 1)] : []) + foot
    }

    /// What is left of a step that scrolls whole under a pill with a text
    /// action below it, which starts at `clear`: whole down to the pill,
    /// then gone by the text, which has no ground to read on.
    public static func quietFade(height: CGFloat, clear: CGFloat) -> [HeaderScrim.Stop] {
        guard height > 0, clear < height else { return [.init(location: 0, alpha: 1), .init(location: 1, alpha: 1)] }
        let end = max(0, clear - Metrics.textActionGap), start = max(0, end - Metrics.pinnedFade)
        return [.init(location: 0, alpha: 1), .init(location: Double(start / height), alpha: 1), .init(location: Double(end / height), alpha: 0), .init(location: 1, alpha: 0)]
    }

    public enum Header: Equatable, Sendable {
        case centered, raised
        /// A Form (email, code, create server, profile, the test sign-in):
        /// the art and title on the hero line (`heroArt`, `heroTitle`),
        /// keyboard or not, and the actions right under what the step holds.
        /// The keyboard scrolls the block once, just far enough to show the
        /// primary; the text actions under it are a scroll away
        /// (docs/full-screen-steps.md, "Forms and the keyboard").
        case form
        /// The Letter variant (the waitlist): the art and title where the
        /// screen before put its own (`letterArt`, `letterTitle`: the
        /// first screen's), else the art right under the bar, its title
        /// close under it; what the step holds starts close under the note
        /// (`letterContentGap`, the sign-off's place) and takes the room
        /// down to the actions, which stay at the bottom; the step places
        /// its own parts in it, top down (`CloudWaitlistLayout`).
        case letter
    }

    public enum Metrics {
        public static let sidePadding: CGFloat = StartLayout.Metrics.sidePadding
        public static let columnMaxWidth: CGFloat = StartLayout.Metrics.columnMaxWidth
        public static let top: CGFloat = 24
        /// A raised header's art under the bar.
        public static let raisedTop: CGFloat = 8
        /// Between a raised header's line and what the step holds.
        public static let raisedContentGap: CGFloat = 24
        public static let keyboardAccessoryRoom: CGFloat = 48
        /// Over pinned actions, what scrolls fades out from this far above them.
        public static let pinnedFade: CGFloat = 44
        /// From a list's end to its pinned actions, scrolled all the way.
        public static let pinnedGap: CGFloat = 16
        /// How much of a step that scrolls whole is gone at the screen's
        /// foot (home's dock: 0.55).
        public static let footFadePeak: Double = 0.9
        /// How far up that fade starts, in the distance from the screen's
        /// foot to the action's middle (home's dock: 1).
        public static let footFadeReach: CGFloat = 1.8
        /// The least room a raised list keeps under a fixed header.
        public static let raisedListRoom: CGFloat = 160
        /// A step's list of short lines (the admin bot's points), in from the column's sides.
        public static let pointsInset: CGFloat = 12
        /// The most a person's text size grows the words in a pill of a
        /// fixed height (the actions, a row's button): past it they would
        /// be cut short.
        public static let pillTextMaxScale: CGFloat = 1.4
        /// The most it grows the step's lines (`TextStyles.cloudStageBody`):
        /// under the title's 1.2 of 28, and the field or list still on the
        /// first screen of a phone. Their 24 grows to a whole 30, so a
        /// frame snapped to the screen's pixels never cuts off a last line.
        public static let bodyMaxScale: CGFloat = 1.25
        public static let artGap: CGFloat = 24
        /// A letter's art to its title.
        public static let letterArtGap: CGFloat = 12
        /// A letter's note to what the step holds: its sign-off, right under it.
        public static let letterContentGap: CGFloat = 8
        /// The art's room, whatever is in it: a scene, or a picture, so
        /// every step's title is in the same place.
        public static let artSlot: CGFloat = StartLayout.Metrics.art
        /// A scene's square in it: the slides' own.
        public static let scene: CGFloat = StartLayout.Metrics.art
        /// The reference step's content: a field (58) and its status line (8 + 24).
        public static let referenceContent: CGFloat = 90
        /// Between the art and a caption under it (Create your profile's Add photo).
        public static let captionGap: CGFloat = 4
        /// From a caption's box to the title: its words' foot, as far in
        /// from the box's as its room for a finger, is `artGap` over it.
        public static let captionTitleGap: CGFloat = artGap - (CloudProfileLayout.Metrics.captionHeight - CloudProfileLayout.Metrics.captionLine) / 2
        public static let titleGap: CGFloat = 12
        public static let bodyGap: CGFloat = 32
        public static let actionsGap: CGFloat = 24
        /// Under the actions: above the bottom inset, at least this far
        /// from the screen's edge, and above the keyboard.
        public static let bottomPadding: CGFloat = 16
        /// Between a filled action and the next one; a text action under a
        /// filled one sits closer (`textActionGap`).
        public static let actionGap: CGFloat = 12
        public static let textActionGap: CGFloat = 4
        /// At each side of an answer's words where two share a row (`halves`).
        public static let answerPadding: CGFloat = 8
    }

    /// One action at the bottom: its height at the column's width and the
    /// gap above it (ignored for the first).
    public struct Action: Equatable, Sendable {
        public var height: CGFloat
        public var gap: CGFloat

        public init(height: CGFloat, gap: CGFloat = Metrics.actionGap) {
            self.height = height
            self.gap = gap
        }
    }

    /// Where the art is.
    public var art: CGRect
    /// Whether the step has art: it stays whatever room the keyboard
    /// leaves, scrolling up with the words instead.
    public var artShown: Bool
    /// Under the art, centred; zero without one.
    public var caption: CGRect
    public var title: CGRect
    public var body: CGRect
    public var content: CGRect
    /// With `pinsActions`, in the view rather than the scrolled content.
    public var actions: [CGRect]
    /// With `pinsActions`, how far up from the screen's bottom edge the
    /// pinned actions (and the gap over them) cover the scrolled content
    /// while the keyboard is down; zero without.
    public var pinnedInset: CGFloat
    /// The scrolled content's height. With `pinsActions` the keyboard's
    /// inset is taken off, so the two together are the room the list
    /// needs: the screen's height while it fits.
    public var contentHeight: CGFloat
    /// How far the keyboard covers the scroll view, for its bottom inset.
    public var keyboardInset: CGFloat
    /// Where the screen scrolls to while the keyboard is up so the last
    /// action rests 16 over it and the room kept for its accessory bar:
    /// zero when everything already fits. With `pinsActions` and a header
    /// that scrolls, so the steady content rests over the actions.
    public var keyboardOffset: CGFloat
    /// With `pinsActions`, where the scrolled list starts to fade out under
    /// the line over it; zero without.
    public var listTop: CGFloat
    /// A raised list too short under its header, or one whose step asks
    /// (`scrollsHeader`): the art, title and line scroll with it, fading out
    /// under the bar (`listTop` is the bar's foot).
    public var headerScrolls = false

    /// The column's width in a window this size: what the step's own parts
    /// and its actions are measured at.
    public static func column(size: CGSize, safeArea: LayoutInsets) -> CGFloat {
        min(Metrics.columnMaxWidth, max(0, size.width - safeArea.horizontal - Metrics.sidePadding * 2))
    }

    /// From the last action's bottom to the screen's edge, on every step and
    /// on the slides, Connect, the sign-in and Your servers.
    public static func bottomLine(safeBottom: CGFloat) -> CGFloat { max(safeBottom, Metrics.bottomPadding) + Metrics.bottomPadding }

    /// Two answers where neither leads (the emoji match's), sharing `row`
    /// at equal widths, 12 apart; nil where `widest`, the longer one's
    /// words, doesn't fit in a half with `answerPadding` at each side: they
    /// stand one over the other instead.
    public static func halves(_ row: CGRect, widest: CGFloat) -> (first: CGRect, last: CGRect)? {
        let half = max(0, (row.width - Metrics.actionGap) / 2)
        guard widest + 2 * Metrics.answerPadding <= half else { return nil }
        return (CGRect(x: row.minX, y: row.minY, width: half, height: row.height), CGRect(x: row.maxX - half, y: row.minY, width: half, height: row.height))
    }

    /// Where a step scrolls to so `frame` (in the scrolled content) rests
    /// over the bottom edge with the step's bottom room under it, the
    /// least scroll that shows it: zero when it already shows, never past
    /// the content's end.
    public static func reveal(_ frame: CGRect, viewport: CGFloat, safeBottom: CGFloat, contentHeight: CGFloat, offset: CGFloat) -> CGFloat {
        let bottom = frame.maxY + bottomLine(safeBottom: safeBottom)
        let end = max(0, contentHeight - viewport)
        return min(end, max(offset, bottom - viewport, 0))
    }

    /// Keep the form still for an accessory-height change; a new keyboard
    /// or a larger change (e.g. orientation) establishes a new anchor.
    public static func keyboardAnchor(current: CGFloat?, reported: CGFloat?) -> CGFloat? {
        guard let reported, let current, abs(reported - current) <= Metrics.keyboardAccessoryRoom else { return reported }
        return current
    }

    /// `safeArea` includes the bar. `keyboardTop` is the keyboard's top in
    /// the view, the safe area's bottom while it is down. `art` is the
    /// scene's or picture's side, zero without one, and `caption` the size
    /// of a line under it, zero without one; with either, the art slot is
    /// kept. `titleLine` and `bodyLine` are one line of each as drawn: the
    /// reference step is measured by them, and two of `bodyLine` are kept
    /// for the line. An empty `body` or `content` measures zero tall and
    /// takes no gap. `pinsActions` keeps the actions in place while the
    /// rest scrolls; `raised` puts the header right under the bar.
    public init(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat? = nil, keyboardViewportTop: CGFloat? = nil, art side: CGFloat = 0, caption captionSize: CGSize = .zero,
                title: Measurable, body: Measurable, content: Measurable, steadyBody: Measurable? = nil, steadyContent: Measurable? = nil,
                titleLine: CGFloat = 0, bodyLine: CGFloat = 0, pinsActions: Bool = false, header: Header = .centered,
                letterArt: CGRect? = nil, letterTitle: CGFloat? = nil, heroArt: CGRect? = nil, heroTitle: CGFloat? = nil,
                scrollsHeader: Bool = false, actions: [Action]) {
        typealias M = Metrics
        let width = max(0, size.width - safeArea.horizontal)
        let column = Self.column(size: size, safeArea: safeArea)
        let x = safeArea.left + (width - column) / 2
        // Whole, so what is under a grown title keeps to the pixels: a last line is never cut off.
        let titleHeight = title.height(fitting: column).rounded(.up)
        let bodyHeight = body.height(fitting: column)
        let contentHeight = content.height(fitting: column)
        let steadyBodyHeight = steadyBody?.height(fitting: column) ?? bodyHeight
        let steadyContentHeight = steadyContent?.height(fitting: column) ?? contentHeight
        let captioned = side > 0 && captionSize.height > 0
        let letter = header == .letter
        let artSlot = side > 0 ? letter ? side : max(M.artSlot, side + (captioned ? M.captionGap + captionSize.height : 0)) : 0
        // The title keeps its line whatever is over it: a picture with a caption reaches up.
        let artGap = letter ? M.letterArtGap : captioned ? M.captionTitleGap : M.artGap
        let raised = header == .raised || letter
        let form = header == .form
        let titleGap = M.titleGap
        let bodyRoom = 2 * bodyLine
        // A step with no line at all keeps no room for one.
        let keptBodyRoom = bodyHeight > 0 || steadyBodyHeight > 0 ? bodyRoom : 0

        // Measured steady: what may come and go under the title doesn't count.
        var block = titleHeight
        let steadyBodyRoom = max(steadyBodyHeight, keptBodyRoom)
        if steadyBodyRoom > 0 { block += titleGap + steadyBodyRoom }
        let contentGap = letter ? M.letterContentGap : raised ? M.raisedContentGap : M.bodyGap
        if steadyContentHeight > 0 { block += contentGap + steadyContentHeight }
        let actionsHeight = actions.enumerated().reduce(CGFloat(0)) { $0 + $1.element.height + ($1.offset > 0 ? $1.element.gap : 0) }
        // The reference step every step's art and title are placed by.
        var reference = titleLine + M.titleGap + bodyRoom + M.bodyGap + M.referenceContent
        if artSlot > 0 { reference += artSlot + M.artGap }

        let edge = max(safeArea.bottom, M.bottomPadding)
        let resting = size.height - edge - M.bottomPadding
        let bottom = min(resting, (keyboardTop ?? size.height) - M.bottomPadding)
        let minTop = safeArea.top + M.top
        let room = bottom - actionsHeight - M.actionsGap - minTop
        // The art stays with the keyboard up: where the rest leaves it no
        // room, it scrolls up with the words rather than going, so nothing
        // jumps as the keyboard comes or goes.
        artShown = artSlot > 0
        if artShown { block += artSlot + artGap }
        // The reference centred over one action, wherever the keyboard has
        // put it, or in the whole room when the step has none (its way on
        // is in the bar); a taller block rises only as far as it must to fit.
        let referenceRoom = actions.isEmpty ? 0 : actions[0].height + M.actionsGap
        let place = raised ? safeArea.top + M.raisedTop : minTop + max(0, (bottom - referenceRoom - minTop - reference) / 2)
        var y = pinsActions || raised ? place : min(place, minTop + max(0, room - block))

        // A letter's art centred where the screen before had its own, and
        // its title where that one's was; a hero-anchored step's (`heroArt`,
        // `heroTitle`: the first screen's mark and title) the same while
        // its art shows, so the mark stays put from the first screen on.
        let pinnedTitle = letter ? letterTitle : artShown || form ? heroTitle : nil
        let pinnedArt = letter ? letterArt : artShown ? heroArt : nil
        if let pinnedTitle { y = pinnedTitle - (artShown ? artSlot + artGap : 0) }
        // A picture smaller than a scene, with nothing under it (Meet your
        // Chief of Staff's), centred where a scene's middle is, as every
        // other step's art looks: not at the slot's top over an empty gap.
        var artY = y + (letter || captioned ? 0 : max(0, (M.scene - side) / 2))
        if let pinnedArt, !captioned { artY = pinnedArt.midY - side / 2 }
        art = side > 0 ? CGRect(x: safeArea.left + (width - side) / 2, y: artY, width: side, height: side) : .zero
        let captionWidth = min(column, captionSize.width)
        caption = captioned ? CGRect(x: safeArea.left + (width - captionWidth) / 2, y: artY + side + M.captionGap, width: captionWidth, height: captionSize.height) : .zero
        if artShown { y += artSlot + artGap }
        if let pinnedTitle { y = pinnedTitle }
        self.title = CGRect(x: x, y: y, width: column, height: titleHeight)
        y += titleHeight
        if bodyHeight > 0 || keptBodyRoom > 0 { y += titleGap }
        self.body = CGRect(x: x, y: y, width: column, height: bodyHeight)
        y += max(bodyHeight, keptBodyRoom)
        listTop = pinsActions ? y : 0
        if contentHeight > 0 { y += contentGap }
        self.content = CGRect(x: x, y: y, width: column, height: contentHeight)
        y += contentHeight

        var top = pinsActions ? bottom - actionsHeight : max(y + M.actionsGap, bottom - actionsHeight)
        if form { top = y + M.actionsGap }
        if actions.isEmpty { top = y }
        var frames: [CGRect] = []
        for (index, action) in actions.enumerated() {
            if index > 0 { top += action.gap }
            frames.append(CGRect(x: x, y: top, width: column, height: action.height))
            top += action.height
        }
        self.actions = frames
        // A letter's parts take the room down to the actions.
        if letter, !pinsActions, let first = frames.first {
            self.content.size.height = max(contentHeight, first.minY - M.actionsGap - self.content.minY)
        }
        if raised, pinsActions, scrollsHeader || (frames.first?.minY ?? bottom) - M.pinnedGap - self.content.minY < M.raisedListRoom {
            headerScrolls = true
            listTop = safeArea.top
        }
        pinnedInset = pinsActions ? edge + M.bottomPadding + actionsHeight + (actions.isEmpty ? 0 : M.pinnedGap) : 0
        let viewport = keyboardViewportTop ?? keyboardTop
        keyboardInset = viewport.map { max(0, size.height - $0 - edge) } ?? 0
        // The last action rests over the room the form keeps for the
        // keyboard's accessory bar too (`keyboardTop`), as it does when
        // everything fits, so the bar coming or going scrolls nothing; the
        // content runs on far enough to scroll there.
        if let viewport, !pinsActions {
            let over = min(resting, min(viewport, keyboardTop ?? viewport) - M.bottomPadding)
            // A form shows its primary; what is under it can be scrolled to.
            keyboardOffset = max(0, ((form ? frames.first : frames.last)?.maxY ?? y) - over)
        } else if viewport != nil, headerScrolls, let first = frames.first {
            // A list's steady part (Invite your team's field) clear of the
            // pinned actions' fade, its header tucking under the bar: once,
            // as the keyboard settles.
            keyboardOffset = max(0, self.content.minY + steadyContentHeight + M.pinnedFade - first.minY)
        } else {
            keyboardOffset = 0
        }
        if pinsActions {
            // What the pinned actions and the gap over them cover, wherever
            // the keyboard has put them: with the keyboard's inset the list
            // scrolls just far enough to show its end over them (or to
            // `keyboardOffset`), and not at all while it fits.
            let covered = size.height - (frames.first?.minY ?? bottom) + (actions.isEmpty ? 0 : M.pinnedGap)
            self.contentHeight = max(size.height + keyboardOffset, y + covered) - keyboardInset
        } else if viewport != nil {
            // With the keyboard up it scrolls exactly as far as
            // `keyboardOffset`, the last action over the keyboard, and no
            // further: what fits over the keyboard doesn't slide about under
            // a finger, and nothing is ever scrolled under it.
            let end = max(keyboardOffset, form ? (frames.last?.maxY ?? y) + M.bottomPadding - (size.height - edge - keyboardInset) : 0)
            self.contentHeight = size.height - keyboardInset + end
        } else {
            self.contentHeight = max(size.height, top + edge + M.bottomPadding)
        }
    }
}

/// A step's own part, top to bottom in the column: rows, fields, a status
/// line, quiet links. Each item is as wide as the column, or its own width
/// centred.
public enum CloudColumnLayout {
    public struct Item: Equatable, Sendable {
        public var size: CGSize
        /// Above it; ignored for the first item.
        public var gap: CGFloat
        /// Its own width, centred, rather than the column's.
        public var centred: Bool

        public init(height: CGFloat, gap: CGFloat = 12) {
            self.init(size: CGSize(width: 0, height: height), gap: gap, centred: false)
        }

        public init(size: CGSize, gap: CGFloat = 12, centred: Bool) {
            self.size = size
            self.gap = gap
            self.centred = centred
        }
    }

    /// Each item's frame and the whole height. An item zero tall takes no
    /// room and no gap, so a part that is hidden leaves nothing behind.
    public static func stack(_ items: [Item], width: CGFloat) -> (frames: [CGRect], height: CGFloat) {
        var y: CGFloat = 0
        var placed = false
        var frames: [CGRect] = []
        for item in items {
            guard item.size.height > 0 else {
                frames.append(CGRect(x: 0, y: y, width: item.centred ? item.size.width : width, height: 0))
                continue
            }
            if placed { y += item.gap }
            let itemWidth = item.centred ? min(width, item.size.width) : width
            frames.append(CGRect(x: (width - itemWidth) / 2, y: y, width: itemWidth, height: item.size.height))
            y += item.size.height
            placed = true
        }
        return (frames, y)
    }
}

/// GitHub's card on the plugins step (Android's `GitHubCard`), as wide as
/// the column, on a dark ground of its own:
///
///     padding 20
///     picture 56 | 14 | name            the name over the pitch, the two
///                       pitch           centred on the picture
///     16
///     glyph 18 | 10 | point             each point as tall as its words,
///     10 between points                 at least the glyph, which is
///     20                                centred on it
///     button                            as wide as the card's inside
///     padding 20
public struct OnboardingGitHubCardLayout: Equatable, Sendable {
    public enum Metrics {
        /// Every card of the onboarding, the chat's and the steps'.
        public static let radius: CGFloat = SetupStepCardLayout.Metrics.radius
        public static let padding: CGFloat = 20
        public static let picture: CGFloat = 56
        public static let pictureRadius: CGFloat = 14
        public static let pictureGap: CGFloat = 14
        public static let pointsLead: CGFloat = 16
        public static let pointGap: CGFloat = 10
        public static let pointIcon: CGFloat = 18
        public static let pointIconGap: CGFloat = 10
        public static let buttonLead: CGFloat = 20
    }

    public struct Point: Equatable, Sendable {
        public var icon: CGRect
        public var text: CGRect
    }

    public var picture: CGRect
    public var name: CGRect
    public var pitch: CGRect
    public var points: [Point]
    public var button: CGRect
    public var height: CGFloat

    /// The name's and the pitch's width beside the picture, and a point's
    /// beside its glyph, in a card `width` wide: what each is measured at.
    public static func nameWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 2 * Metrics.padding - Metrics.picture - Metrics.pictureGap)
    }

    public static func pointWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 2 * Metrics.padding - Metrics.pointIcon - Metrics.pointIconGap)
    }

    /// `name` is the name's height and `pitch` the pitch's at
    /// `nameWidth(width)`, `points` each point's at `pointWidth(width)`,
    /// `button` the button's.
    public init(width: CGFloat, name nameHeight: CGFloat, pitch pitchHeight: CGFloat, points heights: [CGFloat], button buttonHeight: CGFloat) {
        typealias M = Metrics
        let words = nameHeight + pitchHeight
        let head = max(M.picture, words)
        picture = CGRect(x: M.padding, y: M.padding + (head - M.picture) / 2, width: M.picture, height: M.picture)
        name = CGRect(x: picture.maxX + M.pictureGap, y: M.padding + (head - words) / 2, width: Self.nameWidth(width), height: nameHeight)
        pitch = CGRect(x: name.minX, y: name.maxY, width: name.width, height: pitchHeight)
        var y = M.padding + head + M.pointsLead
        let textX = M.padding + M.pointIcon + M.pointIconGap
        var points: [Point] = []
        for (index, height) in heights.enumerated() {
            if index > 0 { y += M.pointGap }
            let row = max(M.pointIcon, height)
            points.append(Point(icon: CGRect(x: M.padding, y: y + (row - M.pointIcon) / 2, width: M.pointIcon, height: M.pointIcon),
                                text: CGRect(x: textX, y: y + (row - height) / 2, width: Self.pointWidth(width), height: height)))
            y += row
        }
        self.points = points
        button = CGRect(x: M.padding, y: y + M.buttonLead, width: max(0, width - 2 * M.padding), height: buttonHeight)
        height = button.maxY + M.padding
    }
}

/// One group of the plugins step's other tools (Android's `ToolCard`): a
/// store's feature card as wide as the column, dark on its own colour.
/// Its backdrop lies across the top, as wide as the card and as tall as
/// its picture (1280 by 704), fading into the card's ground over its last
/// two fifths; the picture's one drawing is in the top trailing corner,
/// inside a box that is the same share of the card on every phone
/// (`artSafe…`). Under that corner:
///
///     art room                   0.24 of the card's width
///     pitch                      two lines, always
///     4
///     note
///     16
///     logos                      five across the card's inside, 56 at
///                                most, 12 apart at least; fewer keep
///                                their places from the leading side
///     padding 20
public struct OnboardingToolCardLayout: Equatable, Sendable {
    public enum Metrics {
        /// Every card of the onboarding, the chat's and the steps'.
        public static let radius: CGFloat = SetupStepCardLayout.Metrics.radius
        /// Between two cards, and over the first.
        public static let gap: CGFloat = 16
        public static let padding: CGFloat = 20
        /// The backdrops' height over their width.
        public static let artAspect: CGFloat = 704.0 / 1280.0
        /// The drawing's safe corner, in shares of the card's width: from
        /// `artSafeStart` to `artSafeEnd` across, `artSafeTop` to
        /// `artSafeBottom` down. A new backdrop is cropped to keep its
        /// drawing there.
        public static let artSafeStart: CGFloat = 0.80
        public static let artSafeEnd: CGFloat = 0.96
        public static let artSafeTop: CGFloat = 0.03
        public static let artSafeBottom: CGFloat = 0.20
        /// Where the words begin, as a share of the card's width down it.
        public static let artRoom: CGFloat = 0.24
        /// The backdrop gives way to the card's ground from here down its own height.
        public static let scrimFrom: CGFloat = 0.6
        /// The pitch: this size, smaller where a line would not fit, never a third line.
        public static let pitchSize: CGFloat = 24
        public static let pitchLine: CGFloat = 29
        public static let pitchMinSize: CGFloat = 16
        public static let noteGap: CGFloat = 4
        public static let tilesLead: CGFloat = 16
        public static let tile: CGFloat = 56
        public static let tileGap: CGFloat = 12
        /// A logo's corner, as a share of its side.
        public static let tileRadius: CGFloat = 0.25
        /// The logos a card has room for, whatever it holds.
        public static let slots = 5
    }

    public var art: CGRect
    /// Where the backdrop fades into the card's ground: clear at its top,
    /// the ground at its foot, which is the backdrop's.
    public var scrim: CGRect
    public var pitch: CGRect
    public var note: CGRect
    public var tiles: [CGRect]
    public var tileRadius: CGFloat
    public var height: CGFloat

    /// The words' width in a card `width` wide.
    public static func textWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding) }

    /// The corner the backdrop's drawing keeps to, in a card `width` wide.
    public static func artSafe(_ width: CGFloat) -> CGRect {
        typealias M = Metrics
        return CGRect(x: width * M.artSafeStart, y: width * M.artSafeTop, width: width * (M.artSafeEnd - M.artSafeStart), height: width * (M.artSafeBottom - M.artSafeTop))
    }

    /// `pitch` and `note` are their heights at `textWidth(width)`;
    /// `tiles` how many logos the card shows, `slots` at most.
    public init(width: CGFloat, pitch pitchHeight: CGFloat, note noteHeight: CGFloat, tiles count: Int) {
        typealias M = Metrics
        let inner = Self.textWidth(width)
        art = CGRect(x: 0, y: 0, width: width, height: (width * M.artAspect).rounded())
        scrim = CGRect(x: 0, y: (art.height * M.scrimFrom).rounded(), width: width, height: art.height - (art.height * M.scrimFrom).rounded())
        pitch = CGRect(x: M.padding, y: (width * M.artRoom).rounded(), width: inner, height: pitchHeight)
        note = CGRect(x: M.padding, y: pitch.maxY + M.noteGap, width: inner, height: noteHeight)
        // Five across whatever the width: the logos shrink before they
        // crowd, and spread before they grow.
        let slots = CGFloat(M.slots)
        let side = max(0, min(M.tile, ((inner - M.tileGap * (slots - 1)) / slots).rounded(.down)))
        let gap = (inner - side * slots) / (slots - 1)
        let top = note.maxY + M.tilesLead
        tiles = (0..<max(0, min(count, M.slots))).map { CGRect(x: M.padding + CGFloat($0) * (side + gap), y: top, width: side, height: side) }
        tileRadius = side * M.tileRadius
        height = top + side + M.padding
    }
}

/// The plugins step's own part, top to bottom (`CloudColumnLayout`):
/// GitHub's card and any other plugin the server needs, a row each, 12
/// apart; the other tools' cards 16 under them and 16 apart; then the
/// first read's spinner, centred.
public enum OnboardingToolsLayout {
    public enum Metrics {
        public static let rowGap: CGFloat = 12
        public static let spinner: CGFloat = 44
    }

    /// `rows`: the heights of GitHub's card and the needed plugins' rows,
    /// in order; `cards`: the tool cards' heights.
    public static func items(rows: [CGFloat], cards: [CGFloat], spinner: Bool) -> [CloudColumnLayout.Item] {
        rows.map { CloudColumnLayout.Item(height: $0, gap: Metrics.rowGap) }
            + cards.map { CloudColumnLayout.Item(height: $0, gap: OnboardingToolCardLayout.Metrics.gap) }
            + [CloudColumnLayout.Item(size: CGSize(width: Metrics.spinner, height: spinner ? Metrics.spinner : 0), gap: Metrics.rowGap, centred: true)]
    }
}

/// A server in Join a server's list (desktop's server row): its picture,
/// its name over `@name`, and Join, or Joined, at the right.
public struct CloudServerRowLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 76
        public static let picture: CGFloat = 48
        public static let padding: CGFloat = 14
        public static let gap: CGFloat = 12
        public static let titleHeight: CGFloat = 22
        public static let subtitleHeight: CGFloat = 20
        /// Join's width, desktop's 104, at least its label's.
        public static let buttonWidth: CGFloat = 104
    }

    public var picture: CGRect
    public var title: CGRect
    public var subtitle: CGRect
    public var button: CGRect

    /// The row's height with a subtitle of `lines` lines, its name and
    /// subtitle `titleHeight` and `subtitleHeight` a line: bigger text
    /// grows the row by what it grows, the padding kept.
    public static func height(subtitleLines lines: Int = 1, titleHeight: CGFloat = Metrics.titleHeight, subtitleHeight: CGFloat = Metrics.subtitleHeight) -> CGFloat {
        let lines = CGFloat(max(1, lines))
        let grown = titleHeight - Metrics.titleHeight + lines * (subtitleHeight - Metrics.subtitleHeight)
        return Metrics.height + (lines - 1) * Metrics.subtitleHeight + max(0, grown)
    }

    /// `button` is Join's (or Joined's) own size; `minButton` the least
    /// width it takes (Join's 104; a row of a list of its own, its own
    /// width). The row has room for `subtitleLines` subtitle lines; the
    /// name and the `usedLines` its subtitle fills are centred down it
    /// (none: the name alone, centred).
    public init(width: CGFloat, button buttonSize: CGSize, minButton: CGFloat = Metrics.buttonWidth, subtitleLines: Int = 1, usedLines: Int? = nil,
                titleHeight: CGFloat = Metrics.titleHeight, subtitleHeight: CGFloat = Metrics.subtitleHeight, picture side: CGFloat = Metrics.picture) {
        typealias M = Metrics
        let lines = usedLines == 0 ? 0 : CGFloat(min(max(1, usedLines ?? subtitleLines), max(1, subtitleLines)))
        let height = Self.height(subtitleLines: subtitleLines, titleHeight: titleHeight, subtitleHeight: subtitleHeight)
        picture = CGRect(x: M.padding, y: (height - side) / 2, width: side, height: side)
        let buttonWidth = max(minButton, buttonSize.width)
        button = CGRect(x: width - M.padding - buttonWidth, y: (height - buttonSize.height) / 2, width: buttonWidth, height: buttonSize.height)
        let textX = picture.maxX + M.gap
        let textWidth = max(0, button.minX - M.gap - textX)
        let textTop = (height - titleHeight - lines * subtitleHeight) / 2
        title = CGRect(x: textX, y: textTop, width: textWidth, height: titleHeight)
        subtitle = CGRect(x: textX, y: title.maxY, width: textWidth, height: lines * subtitleHeight)
    }
}

/// Create your profile's picture: the person's photo, else their
/// placeholder, round, with a camera badge on its edge at the bottom right.
public enum CloudProfileLayout {
    public enum Metrics {
        /// Desktop's 96, in the step's art slot with its caption.
        public static let avatar: CGFloat = 96
        public static let badge: CGFloat = 32
        public static let badgeGlyph: CGFloat = 16
        /// The badge's border, the gradient's colour, to part it from the photo.
        public static let badgeBorder: CGFloat = 3
        /// "Add photo": its text, and room around it for a thumb.
        public static let captionHeight: CGFloat = 32
        /// Its words' line, in the middle of that.
        public static let captionLine: CGFloat = 20
        public static let captionPadding: CGFloat = 12
    }

    /// The badge over `avatar`: its centre on the edge, at 45°, of a
    /// circle, or of a rounded square's corner of `radius`.
    public static func badge(avatar: CGRect, radius: CGFloat? = nil) -> CGRect {
        typealias M = Metrics
        let corner = min(radius ?? avatar.width / 2, avatar.width / 2)
        let reach = avatar.width / 2 - corner + corner * 0.70710678
        let centre = CGPoint(x: avatar.midX + reach, y: avatar.midY + reach)
        return CGRect(x: (centre.x - M.badge / 2).rounded(), y: (centre.y - M.badge / 2).rounded(), width: M.badge, height: M.badge)
    }

    /// The caption's size for its text `width` as measured.
    public static func caption(textWidth: CGFloat) -> CGSize {
        CGSize(width: textWidth.rounded(.up) + 2 * Metrics.captionPadding, height: Metrics.captionHeight)
    }
}

/// An invite's own part (CloudInviteViewController), the same in every
/// state so nothing moves as it loads, fails or joins: who invited them (a
/// small picture beside "<name> invited you", the pair centred), and a line
/// for what the invite says, as tall as `status` whatever it holds. The
/// server's picture is the step's art, over its name and `@name`, which are
/// the title's and the line's, as on desktop.
public struct CloudInviteLayout: Equatable, Sendable {
    public enum Metrics {
        /// The server's picture, in the step's art slot: a picture's 96.
        public static let picture: CGFloat = CloudProfileLayout.Metrics.avatar
        public static let inviter: CGFloat = 24
        public static let inviterGap: CGFloat = 8
        public static let statusGap: CGFloat = 8
    }

    public var inviterPicture: CGRect
    public var inviterLabel: CGRect
    public var status: CGRect
    public var height: CGFloat

    /// `inviterLabel` is the label's own width, kept within the column
    /// beside the picture; `status` the room its line keeps.
    public init(width: CGFloat, inviterLabel labelWidth: CGFloat, status statusHeight: CGFloat) {
        typealias M = Metrics
        let label = min(labelWidth, max(0, width - M.inviter - M.inviterGap))
        let pair = M.inviter + M.inviterGap + label
        let top: CGFloat = 0
        inviterPicture = CGRect(x: (width - pair) / 2, y: top, width: M.inviter, height: M.inviter)
        inviterLabel = CGRect(x: inviterPicture.maxX + M.inviterGap, y: top, width: label, height: M.inviter)
        status = CGRect(x: 0, y: inviterPicture.maxY + M.statusGap, width: width, height: statusHeight)
        height = status.maxY
    }

    /// The size the screen's title is drawn at so that it stays on one
    /// line, as "Join <server>" is: `full` when that `fits`, else the
    /// largest whole point under it that does, down to `least`. A refusal
    /// with more to say (Invitation already accepted, on a phone) is drawn
    /// a little smaller instead of running to a second line, which would
    /// move everything under it. `least` when nothing fits: then it wraps.
    public static func titleSize(full: CGFloat, least: CGFloat = 20, fits: (CGFloat) -> Bool) -> CGFloat {
        var size = full
        while size > least, !fits(size) { size = max(least, size - 1) }
        return size
    }
}

/// Onboarding's Add a card, while the `card-bonus` promotion is available:
/// what the credit buys, as one glass card of rows, each its emoji in a
/// column of its own and its title over its detail beside it:
///
///     padding 16
///     emoji 32 | 12 | title
///                     2
///                     detail
///     16 between rows
///     padding 16
///
/// A row is as tall as its words, at least the emoji's square; the emoji
/// sits at the row's top, level with the title.
public struct OnboardingPerksLayout: Equatable, Sendable {
    public enum Metrics {
        public static let padding: CGFloat = 16
        public static let emoji: CGFloat = 32
        public static let emojiGap: CGFloat = 12
        public static let titleToDetail: CGFloat = 2
        public static let rowGap: CGFloat = 16
    }

    public struct Row: Equatable, Sendable {
        public var emoji: CGRect
        public var title: CGRect
        public var detail: CGRect
    }

    public var rows: [Row]
    /// The card's height; zero without rows.
    public var height: CGFloat

    /// `rows`: each row's title and detail heights at `textWidth(width)`;
    /// a zero detail leaves its gap out.
    public init(width: CGFloat, rows sizes: [(title: CGFloat, detail: CGFloat)]) {
        typealias M = Metrics
        let textX = M.padding + M.emoji + M.emojiGap
        let textWidth = Self.textWidth(width)
        var y = M.padding
        var rows: [Row] = []
        for (index, size) in sizes.enumerated() {
            if index > 0 { y += M.rowGap }
            let title = CGRect(x: textX, y: y, width: textWidth, height: size.title)
            let detail = CGRect(x: textX, y: title.maxY + (size.detail > 0 ? M.titleToDetail : 0), width: textWidth, height: size.detail)
            let emoji = CGRect(x: M.padding, y: y, width: M.emoji, height: M.emoji)
            rows.append(Row(emoji: emoji, title: title, detail: detail))
            y = max(detail.maxY, emoji.maxY)
        }
        self.rows = rows
        height = rows.isEmpty ? 0 : y + M.padding
    }

    /// The words' width in a card `width` wide.
    public static func textWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 2 * Metrics.padding - Metrics.emoji - Metrics.emojiGap)
    }
}

/// Onboarding's Add credit: the amounts a top-up offers, side by side as
/// one row of equal pills across the column, the chosen one filled:
///
///     pill | 12 | pill | 12 | pill
///
/// Each pill is 56 tall; any number of amounts share the row evenly.
public struct OnboardingAmountsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 56
        public static let gap: CGFloat = 12
        /// A step's fields' own too.
        public static let radius: CGFloat = 18
    }

    public var pills: [CGRect]
    /// The row's height; zero without amounts.
    public var height: CGFloat

    public init(width: CGFloat, count: Int) {
        typealias M = Metrics
        guard count > 0 else { pills = []; height = 0; return }
        let pill = max(0, (width - M.gap * CGFloat(count - 1)) / CGFloat(count))
        pills = (0..<count).map { CGRect(x: CGFloat($0) * (pill + M.gap), y: 0, width: pill, height: M.height) }
        height = M.height
    }

    /// The amount's words in a pill `size` big: as wide as it, centred
    /// on its height.
    public static func label(in size: CGSize, height: CGFloat) -> CGRect {
        CGRect(x: 0, y: (size.height - height) / 2, width: size.width, height: height)
    }
}
