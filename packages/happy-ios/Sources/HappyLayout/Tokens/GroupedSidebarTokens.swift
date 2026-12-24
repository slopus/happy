import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Home's list as iOS's inset grouped lists draw theirs, in Settings' card
// shapes (`SettingsLayout`), but quiet: the cards barely lift off the
// screen's own ground, enough to tell one section from the next. Hairlines
// run between rows from the title's start, and each section's heading
// stands over its card. A top-level row's glyph sits on a softly tinted
// tile, one tint per kind.

extension Palette {
    /// The screen's ground under the cards: the conversation's own.
    public static let groupedGround = surface
    /// A card: a breath off the ground. Its role is not the ground's: a
    /// theme that sets `surface` would paint both one colour, and the
    /// groups would be gone.
    public static let groupedCard = ColorToken("#f6f6f8", "#1f1f21", role: .surfaceHighest)
    /// Between rows in a card.
    public static let groupedSeparator = ColorToken("#e6e6ea", "#2e2e31", role: .divider)
    /// A row pressed or open: iOS's own cell highlight (systemGray4). It
    /// stands off the card and off every ground under it, the phone's
    /// surface and the iPad sidebar's glass (#e6e6e6, #292929) alike.
    public static let groupedCellHighlight = ColorToken("#d1d1d6", "#3a3a3c", role: .surfaceSelected)

    /// A glyph tile's ink and its fill: iOS's system colours, the fill
    /// the same colour very light.
    public static let tileBlue = ColorToken("#007aff", "#0a84ff")
    /// Art's and an emoji's tile: no colour of its own.
    public static let tileNeutralFill = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.06), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.1))
    public static let tileBlueFill = ColorToken(light: RGBA(red: 0, green: 0.478, blue: 1, alpha: 0.11), dark: RGBA(red: 0.039, green: 0.518, blue: 1, alpha: 0.2))
    public static let tileGreen = ColorToken("#28a745", "#30d158")
    public static let tileGreenFill = ColorToken(light: RGBA(red: 0.204, green: 0.78, blue: 0.349, alpha: 0.14), dark: RGBA(red: 0.188, green: 0.82, blue: 0.345, alpha: 0.2))
    public static let tileOrange = ColorToken("#f08c00", "#ff9f0a")
    public static let tileOrangeFill = ColorToken(light: RGBA(red: 1, green: 0.584, blue: 0, alpha: 0.14), dark: RGBA(red: 1, green: 0.624, blue: 0.039, alpha: 0.2))
    public static let tileIndigo = ColorToken("#5856d6", "#7d7aff")
    public static let tileIndigoFill = ColorToken(light: RGBA(red: 0.345, green: 0.337, blue: 0.839, alpha: 0.12), dark: RGBA(red: 0.369, green: 0.361, blue: 0.902, alpha: 0.24))
    public static let tilePurple = ColorToken("#a347d6", "#bf5af2")
    public static let tilePurpleFill = ColorToken(light: RGBA(red: 0.686, green: 0.322, blue: 0.871, alpha: 0.12), dark: RGBA(red: 0.749, green: 0.353, blue: 0.949, alpha: 0.2))
    public static let tileRed = ColorToken("#ff3b30", "#ff453a")
    public static let tileRedFill = ColorToken(light: RGBA(red: 1, green: 0.231, blue: 0.188, alpha: 0.11), dark: RGBA(red: 1, green: 0.271, blue: 0.227, alpha: 0.2))
    public static let tileTeal = ColorToken("#1c9fb8", "#40c8e0")
    public static let tileTealFill = ColorToken(light: RGBA(red: 0.188, green: 0.69, blue: 0.78, alpha: 0.14), dark: RGBA(red: 0.251, green: 0.784, blue: 0.878, alpha: 0.2))
}

/// The grouped sidebar's sizes. Rows keep the plain sidebar's height, mark
/// and type (`Metrics`); only the room around them is the card's.
public enum GroupedSidebarMetrics {
    /// The cards' inset from the list's edges, and their corners: Settings'.
    public static let side: CGFloat = SettingsLayout.Metrics.side
    public static let radius: CGFloat = SettingsLayout.Metrics.radius

    /// The corners of a card, or of the row that is its end, `height`
    /// tall: the cards' radius, but no more than half a card that is one
    /// row both ends of. A row is 48 and the radius Settings' 26 (its rows
    /// are 52): past half its height, iOS's continuous curve draws a
    /// one-row card as a squashed capsule (the drawer's Settings, Kirill).
    public static func cornerRadius(height: CGFloat, roundsTop: Bool = true, roundsBottom: Bool = true) -> CGFloat {
        guard roundsTop || roundsBottom else { return 0 }
        return roundsTop && roundsBottom ? min(radius, max(0, height) / 2) : radius
    }
    /// A top-level mark's left edge, from its card's: iOS's cell margin.
    public static let markInset: CGFloat = 16
    /// Each end of a row holds its mark the same way: the mark's centre this
    /// far from the card's left, the trailing square's from its right.
    public static let endCenter: CGFloat = markInset + Metrics.mark / 2
    /// A nested row's mark stands under its parent's title: a mark and its gap.
    public static let indent: CGFloat = Metrics.mark + Metrics.markGap

    /// A section's heading over its card: its title (13 on an 18 line)
    /// stands `headingBottom` above the card, in a box `headingHeight` tall
    /// that a finger folds anywhere along.
    public static let headingHeight: CGFloat = 36
    public static let headingLine: CGFloat = 18
    public static let headingBottom: CGFloat = 7
    public static let headingSize: CGFloat = 13
    /// The heading's fold, smaller than a row's, on the rows' trailing column.
    public static let headingGlyph: CGFloat = 14
    /// A heading's "+", a little larger than its fold: the one thing on the
    /// heading a finger is meant to find.
    public static let headingAddGlyph: CGFloat = 18
    /// How far before its "+" a touch still makes something.
    public static let headingAddSlop: CGFloat = 12
    /// From a card down to the next heading.
    public static let headingGap: CGFloat = 14
    /// Between two cards with no heading between them: Settings'.
    public static let cardGap: CGFloat = SettingsLayout.Metrics.cardGap
    /// Room above the first card or heading and below the last.
    public static let contentTop: CGFloat = 8
    public static let contentBottom: CGFloat = 24
    /// A glyph's tile: the mark's square, rounded as Settings' tiles are
    /// for their size, the glyph smaller inside it; a picture's rounding.
    /// A row with a line under its title (a search result's snippet): the
    /// title's box from the row's top, the gap, and the line's box.
    public static let detailRowHeight: CGFloat = 64
    public static let detailTitleTop: CGFloat = 6
    public static let detailTitleHeight: CGFloat = 30
    public static let detailGap: CGFloat = 0
    public static let detailLine: CGFloat = 20
    public static let detailSize: CGFloat = 14
    public static let tileRadius: CGFloat = 8
    public static let tileGlyph: CGFloat = 18
}
