import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Happy Calls' frames in a channel: a call's card in the transcript, and the
// strip under the header that shows the call going on there (the phone's
// own, one ringing, or one to join).

public enum HappyCallMetrics {
    /// A card in the transcript: at most this wide, this far in from the
    /// column's side its starter's messages are on.
    public static let cardMaxWidth: CGFloat = 300
    public static let cardInset: CGFloat = 12
    public static let cardPadding: CGFloat = 12
    public static let cardRadius: CGFloat = 16
    /// Over and under the card, so with a message's half of the gap between
    /// runs it stands 12 apart from a bubble.
    public static let cardVertical: CGFloat = 6
    /// The round glyph at the card's lead, and the icon in it.
    public static let glyphCircle: CGFloat = 36
    public static let glyph: CGFloat = 18
    public static let glyphGap: CGFloat = 10
    /// The band under the head: a hairline, then a row this tall.
    public static let bandHeight: CGFloat = 40
    public static let bandIcon: CGFloat = 20
    public static let bandGap: CGFloat = 8

    /// The strip under the header.
    public static let stripPadding: CGFloat = 12
    public static let stripVertical: CGFloat = 8
    public static let stripRadius: CGFloat = 16
    public static let stripGap: CGFloat = 8
    public static let stripLineGap: CGFloat = 2
    /// A round button in the strip, inside a hit area of `stripHit`.
    public static let stripButton: CGFloat = 36
    public static let stripHit: CGFloat = 44
    /// A labelled button ("Join", "Accept"): its words this far from its ends.
    public static let stripLabelPadding: CGFloat = 14
    /// The Recording badge: a red dot and the word on a red wash.
    public static let badgeHeight: CGFloat = 20
    public static let badgePadding: CGFloat = 7
    public static let badgeDot: CGFloat = 6
    public static let badgeGap: CGFloat = 5
}

/// A call in a channel's transcript: a card on the side of whoever started
/// it, its round glyph at the lead, its title and when (and how long) beside
/// it, and under a hairline what it offers (join it, its recording) where it
/// offers anything.
public struct HappyCallCardLayout: Equatable, Sendable {
    public var size: CGSize
    public var card: CGRect
    public var circle: CGRect
    public var glyph: CGRect
    public var title: CGRect
    public var meta: CGRect?
    public var separator: CGRect?
    public var bandIcon: CGRect?
    public var bandLabel: CGRect?

    /// The width the title and the meta line wrap at.
    public static func textWidth(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        typealias M = HappyCallMetrics
        return max(0, cardWidth(width: width, maxWidth: maxWidth) - 2 * M.cardPadding - M.glyphCircle - M.glyphGap)
    }

    /// The width the band's words wrap at.
    public static func bandTextWidth(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        typealias M = HappyCallMetrics
        return max(0, cardWidth(width: width, maxWidth: maxWidth) - 2 * M.cardPadding - M.bandIcon - M.bandGap)
    }

    static func cardWidth(width: CGFloat, maxWidth: CGFloat) -> CGFloat {
        typealias M = HappyCallMetrics
        return max(0, min(min(max(0, width), max(0, maxWidth)) - 2 * M.cardInset, M.cardMaxWidth))
    }

    /// `title`, `meta` and `band` measured at their text widths; no band
    /// where the card offers nothing under its head.
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, own: Bool, title: CGSize, meta: CGSize?, band: CGSize?) {
        typealias M = HappyCallMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down)
        let cardWidth = Self.cardWidth(width: width, maxWidth: maxWidth)
        let textWidth = Self.textWidth(width: width, maxWidth: maxWidth)
        let textHeight = title.height + (meta?.height ?? 0)
        let headHeight = max(M.glyphCircle, textHeight)
        // The band's row has its own room over and under its words, in place of the card's padding.
        let bandRow = band.map { max(M.bandHeight, $0.height + 2 * M.bandGap) }
        let cardHeight = M.cardPadding + headHeight + (bandRow.map { M.bandGap + 1 + $0 } ?? M.cardPadding)
        let x = own ? left + columnWidth - M.cardInset - cardWidth : left + M.cardInset
        card = CGRect(x: x, y: M.cardVertical, width: cardWidth, height: cardHeight)
        size = CGSize(width: max(0, width), height: cardHeight + 2 * M.cardVertical)
        let headTop = card.minY + M.cardPadding
        circle = CGRect(x: card.minX + M.cardPadding, y: headTop + ((headHeight - M.glyphCircle) / 2).rounded(.down), width: M.glyphCircle, height: M.glyphCircle)
        glyph = CGRect(x: circle.minX + (M.glyphCircle - M.glyph) / 2, y: circle.minY + (M.glyphCircle - M.glyph) / 2, width: M.glyph, height: M.glyph)
        let textLeft = circle.maxX + M.glyphGap
        let textTop = headTop + ((headHeight - textHeight) / 2).rounded(.down)
        self.title = CGRect(x: textLeft, y: textTop, width: min(textWidth, title.width.rounded(.up)), height: title.height)
        self.meta = meta.map { CGRect(x: textLeft, y: textTop + title.height, width: min(textWidth, $0.width.rounded(.up)), height: $0.height) }
        if let band, let bandRow {
            let top = headTop + headHeight + M.bandGap
            separator = CGRect(x: card.minX + M.cardPadding, y: top, width: cardWidth - 2 * M.cardPadding, height: 1)
            let row = CGRect(x: card.minX + M.cardPadding, y: top + 1, width: cardWidth - 2 * M.cardPadding, height: bandRow)
            bandIcon = CGRect(x: row.minX, y: row.minY + ((row.height - M.bandIcon) / 2).rounded(.down), width: M.bandIcon, height: M.bandIcon)
            bandLabel = CGRect(x: row.minX + M.bandIcon + M.bandGap, y: row.minY + ((row.height - band.height) / 2).rounded(.down),
                               width: min(Self.bandTextWidth(width: width, maxWidth: maxWidth), band.width.rounded(.up)), height: band.height)
        } else {
            separator = nil
            bandIcon = nil
            bandLabel = nil
        }
    }
}

/// The call going on in a channel, on a card under the header: the
/// Recording badge and where the call stands on its first line, a note
/// under it (that everyone can play it back, why the microphone is off),
/// and its buttons at the right, in the order given.
public struct HappyCallStripLayout: Equatable, Sendable {
    public enum Button: Equatable, Sendable {
        /// A round button holding a glyph.
        case round
        /// A capsule with words measured this size.
        case labelled(CGSize)
    }

    public var size: CGSize
    public var card: CGRect
    public var badge: CGRect
    public var badgeDot: CGRect
    public var badgeLabel: CGRect
    public var status: CGRect
    public var note: CGRect?
    /// Each button's visible shape, in the order given.
    public var buttons: [CGRect]
    /// Each button's hit area, at least `stripHit` square.
    public var hits: [CGRect]

    /// How wide the strip's words may run: what the buttons and the badge leave.
    public static func textWidth(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, badgeLabel: CGSize, buttons: [Button]) -> (status: CGFloat, note: CGFloat) {
        typealias M = HappyCallMetrics
        let inner = cardWidth(width: width, maxWidth: maxWidth) - 2 * M.stripPadding - buttonsWidth(buttons)
        let reserved = badgeLabel == .zero ? 0 : badgeLabel.width.rounded(.up) + 2 * M.badgePadding + M.badgeDot + M.badgeGap + M.stripGap
        return (max(0, inner - reserved), max(0, inner))
    }

    static func cardWidth(width: CGFloat, maxWidth: CGFloat) -> CGFloat {
        max(0, min(max(0, width), max(0, maxWidth)) - 2 * HappyCallMetrics.cardInset)
    }

    static func buttonWidth(_ button: Button) -> CGFloat {
        typealias M = HappyCallMetrics
        switch button {
        case .round: return M.stripButton
        case .labelled(let label): return max(M.stripButton, label.width.rounded(.up) + 2 * M.stripLabelPadding)
        }
    }

    static func buttonsWidth(_ buttons: [Button]) -> CGFloat {
        buttons.isEmpty ? 0 : buttons.map(buttonWidth).reduce(0, +) + CGFloat(buttons.count) * HappyCallMetrics.stripGap
    }

    /// `top`: where the strip starts (under the header). `status` and
    /// `note` measured at `textWidth`'s widths.
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, top: CGFloat, badgeLabel: CGSize, status: CGSize, note: CGSize?, buttons: [Button]) {
        typealias M = HappyCallMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down) + M.cardInset
        let cardWidth = Self.cardWidth(width: width, maxWidth: maxWidth)
        let widths = Self.textWidth(width: width, maxWidth: maxWidth, badgeLabel: badgeLabel, buttons: buttons)
        let badgeSize = badgeLabel
        let shapes = buttons
        let firstLine = max(M.badgeHeight, status.height)
        let textHeight = firstLine + (note.map { M.stripLineGap + $0.height } ?? 0)
        let inner = max(textHeight, M.stripButton)
        card = CGRect(x: left, y: top, width: cardWidth, height: inner + 2 * M.stripVertical)
        size = CGSize(width: max(0, width), height: card.maxY + M.stripVertical)
        let textTop = card.minY + M.stripVertical + ((inner - textHeight) / 2).rounded(.down)
        let badgeWidth = badgeSize.width.rounded(.up) + 2 * M.badgePadding + M.badgeDot + M.badgeGap
        badge = CGRect(x: card.minX + M.stripPadding, y: textTop + ((firstLine - M.badgeHeight) / 2).rounded(.down), width: badgeWidth, height: M.badgeHeight)
        badgeDot = CGRect(x: badge.minX + M.badgePadding, y: badge.minY + (M.badgeHeight - M.badgeDot) / 2, width: M.badgeDot, height: M.badgeDot)
        self.badgeLabel = CGRect(x: badgeDot.maxX + M.badgeGap, y: badge.minY + ((M.badgeHeight - badgeSize.height) / 2).rounded(.down),
                            width: badgeSize.width.rounded(.up), height: badgeSize.height)
        if badgeSize == .zero { badge = .zero; badgeDot = .zero; self.badgeLabel = .zero }
        self.status = CGRect(x: badgeSize == .zero ? card.minX + M.stripPadding : badge.maxX + M.stripGap, y: textTop + ((firstLine - status.height) / 2).rounded(.down),
                             width: min(widths.status, status.width.rounded(.up)), height: status.height)
        let noteLeft = card.minX + M.stripPadding
        self.note = note.map { CGRect(x: noteLeft, y: textTop + firstLine + M.stripLineGap, width: min(widths.note, $0.width.rounded(.up)), height: $0.height) }
        var right = card.maxX - M.stripPadding
        var placed: [CGRect] = []
        var hits: [CGRect] = []
        for button in shapes.reversed() {
            let buttonWidth = Self.buttonWidth(button)
            let frame = CGRect(x: right - buttonWidth, y: card.minY + ((card.height - M.stripButton) / 2).rounded(.down), width: buttonWidth, height: M.stripButton)
            placed.insert(frame, at: 0)
            hits.insert(frame.insetBy(dx: min(0, (frame.width - M.stripHit) / 2), dy: (frame.height - M.stripHit) / 2), at: 0)
            right = frame.minX - M.stripGap
        }
        self.buttons = placed
        self.hits = hits
    }
}
