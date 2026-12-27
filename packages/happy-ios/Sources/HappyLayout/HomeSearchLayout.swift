import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Home's search on a phone: a pill that is the first thing in home's list,
/// "Search" and its magnifier centred in it, and that opens as Telegram's
/// does, travelling up into the header's row and leaving room at its
/// trailing end for a round ✕. The iPad's sidebar has its own form
/// (`SidebarSearchLayout`).
///
///     progress 0                         progress 1
///     ☰     Account ⌄      ☎            ( ⌕ Search            ) (✕)
///     (       ⌕ Search      )            (Everything) Channels  People …
///     home's list …                      what search finds, standing still
///
/// `progress` is how open search is. Every frame, offset and opacity runs
/// straight from where it is closed to where it is open, so one spring
/// drives them all, and turned round half way they go back from where they
/// stand. Closed, the pill is in the list, which scrolls it (`SidebarList.head`),
/// and is laid out as at its rest. On its way open or shut it is over the
/// list, and starts from and goes back to where the list has its place:
/// `scrolled` is how far the list is read down from its rest (negative under
/// a pull), and the pill fades as that goes under the bar. It goes no further than
/// out of sight there, so a list read far down still opens and shuts from
/// just under the bar.
///
/// The header and the list go up with the pill (`lift`) as they fade; the
/// results come in where they stay, under the header's row and what search
/// looks for (`scopes`, `SearchScopesLayout`), which comes up under the pill
/// as it opens (`resultsTop`).
/// Frames are the screen's, but for `glyph` and `placeholder`, the pill's.
public struct HomeSearchLayout: Equatable, Sendable {
    public enum Metrics {
        /// The list's cards' own inset.
        public static let side: CGFloat = GroupedSidebarMetrics.side
        /// From the bar's foot to the pill at rest.
        public static let top: CGFloat = 4
        /// The header's own buttons', so the open row is as tall as the
        /// header it stands in for.
        public static let height: CGFloat = 44
        /// From the pill to the list's top; the grouped list pads its
        /// first card by its own `GroupedSidebarMetrics.contentTop` again.
        public static let gap: CGFloat = 4
        /// Between the open pill and ✕.
        public static let closeSpacing: CGFloat = 8
        /// From the pill to the row under it, whose capsules stand
        /// `SearchScopesLayout.Metrics.capsuleInset` further in.
        public static let scopesSpacing: CGFloat = 2
        public static let glyph: CGFloat = 20
        /// The open pill's end to its magnifier.
        public static let glyphLeading: CGFloat = 14
        public static let glyphGap: CGFloat = 6
        /// Where the text and its caret start, from the first moment on.
        public static let textLeading: CGFloat = glyphLeading + glyph + glyphGap
        public static let textTrailing: CGFloat = 14
    }

    public var field: CGRect
    /// In the pill.
    public var glyph: CGRect
    public var placeholder: CGRect
    /// ✕ as it is drawn: a dot at the pill's trailing end that grows into
    /// the room the pill leaves, never over it.
    public var close: CGRect
    /// ✕'s size of its full `Metrics.height`.
    public var closeScale: CGFloat
    /// What search looks for, across the column: it scrolls to its edges.
    public var scopes: CGRect
    /// Its own: nothing of it while search is closed.
    public var scopesAlpha: CGFloat
    /// The pill's.
    public var alpha: CGFloat
    /// How far the header and the list have gone up (0 or less).
    public var lift: CGFloat
    /// The header's and the list's; what search finds has the rest.
    public var homeAlpha: CGFloat
    /// Where the list starts, whatever search does.
    public var listTop: CGFloat
    public var resultsTop: CGFloat

    /// - Parameters:
    ///   - column: where the list's cards are laid out, their side inset
    ///     not yet taken (`HomeLayout.column`); only its sides are read.
    ///   - headerTop: the top of the header's buttons.
    ///   - chromeTop: the header's foot.
    ///   - openSides: what the open row keeps clear of at the screen's own
    ///     left and right, from its edges: an open iPhone Duo's clock stands
    ///     in the header's corner, outside the safe area.
    ///   - scopeSides: the same, for the row under it.
    ///   - scopesHeight: that row's (`SearchScopesLayout.height`).
    ///   - screenWidth: the screen's, which both sides are read against.
    ///   - placeholder: "Search", measured.
    ///   - restsInList: the pill is in the list while closed. Where search
    ///     is a button of the bar's instead (`HomeRail.isCompact`) there is
    ///     none: the list starts at the header's foot, and the open row
    ///     fades in where it stands with nothing going up.
    public init(column: CGRect, headerTop: CGFloat, chromeTop: CGFloat, scrolled: CGFloat, progress: CGFloat, openSides: LayoutInsets = .zero, scopeSides: LayoutInsets = .zero, scopesHeight: CGFloat = SearchScopesLayout.Metrics.height, screenWidth: CGFloat = 0, placeholder size: CGSize, restsInList: Bool = true, rightToLeft: Bool = false) {
        typealias M = Metrics
        let progress = min(1, max(0, progress))
        func between(_ closed: CGFloat, _ open: CGFloat) -> CGFloat { closed + (open - closed) * progress }

        let rest = chromeTop + M.top
        listTop = restsInList ? rest + M.height + M.gap : chromeTop
        resultsTop = max(chromeTop, headerTop + M.height + M.scopesSpacing + scopesHeight)
        // Out of sight just under the bar's foot, and no higher.
        let closedY = restsInList ? max(rest - scrolled, chromeTop - M.height) : headerTop
        let y = between(closedY, headerTop)
        lift = (headerTop - closedY) * progress
        homeAlpha = 1 - progress
        alpha = between(restsInList ? min(1, max(0, (closedY + M.height - chromeTop) / M.height)) : 0, 1)

        let scopesLeft = scopeSides.left > 0 ? max(column.minX, scopeSides.left) : column.minX
        let scopesRight = scopeSides.right > 0 ? min(column.maxX, screenWidth - scopeSides.right) : column.maxX
        scopes = CGRect(x: scopesLeft, y: y + M.height + M.scopesSpacing, width: max(0, scopesRight - scopesLeft), height: scopesHeight)
        scopesAlpha = progress

        let left = column.minX + M.side
        let width = max(0, column.width - 2 * M.side)
        let right = left + width
        // Where the open row starts and ends; mirrored, as if read from the left.
        var openLeft = openSides.left > 0 ? max(left, openSides.left + M.closeSpacing) : left
        var openRight = openSides.right > 0 ? min(right, screenWidth - openSides.right - M.closeSpacing) : right
        if rightToLeft { (openLeft, openRight) = (left + right - openRight, left + right - openLeft) }
        let openPill = max(0, openRight - openLeft - M.height - M.closeSpacing)
        let x = between(left, openLeft)
        let pill = between(width, openPill)
        let end = between(right, openRight)
        closeScale = progress
        let side = M.height * progress
        let closeX = end - side

        let labelWidth = min(size.width.rounded(.up), max(0, pill - M.textLeading - M.textTrailing))
        let centred = max(M.glyphLeading, (width - M.glyph - M.glyphGap - labelWidth) / 2)
        let start = between(centred, M.glyphLeading)
        let labelHeight = size.height.rounded(.up)
        let glyphFrame = CGRect(x: start, y: (M.height - M.glyph) / 2, width: M.glyph, height: M.glyph)
        let labelFrame = CGRect(x: start + M.glyph + M.glyphGap, y: (M.height - labelHeight) / 2, width: labelWidth, height: labelHeight)

        func mirrored(_ rect: CGRect, in span: CGRect) -> CGRect {
            guard rightToLeft else { return rect }
            return CGRect(x: span.minX + span.maxX - rect.maxX, y: rect.minY, width: rect.width, height: rect.height)
        }
        let row = CGRect(x: left, y: y, width: width, height: M.height)
        field = mirrored(CGRect(x: x, y: y, width: pill, height: M.height), in: row)
        close = mirrored(CGRect(x: closeX, y: y + (M.height - side) / 2, width: side, height: side), in: row)
        let inside = CGRect(x: 0, y: 0, width: pill, height: M.height)
        glyph = mirrored(glyphFrame, in: inside)
        placeholder = mirrored(labelFrame, in: inside)
    }
}
