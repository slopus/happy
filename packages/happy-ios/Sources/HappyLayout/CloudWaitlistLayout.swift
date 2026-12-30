import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Cloud's waitlist's own part, under Kirill's note
/// (`CloudStageLayout`'s `letter`), top down in the column: the sign-off
/// (his picture and who he is), the handle's field 24 under it, the
/// status line's one kept line 8 under the field; then, once joined, a
/// centred line ("Just message me") and one centred group under it:
/// Email me, X and Discord. The group sits 24 + the line + 12 under the
/// status line's room, rising no higher than 24 over the primary (the
/// bottom of `room`, the room the letter leaves its parts), and never
/// closer than 8 to the status line's room. Its room is kept whether or
/// not it shows (`keepsOffer`), so joining moves nothing.
public struct CloudWaitlistLayout: Equatable, Sendable {
    public enum Metrics {
        /// Kirill's picture in the sign-off.
        public static let picture: CGFloat = 24
        /// Between the picture and who he is.
        public static let signatureGap: CGFloat = 8
        /// The sign-off to the field.
        public static let fieldGap: CGFloat = 24
        /// The field to its status line.
        public static let statusGap: CGFloat = 8
        /// The status line's room to the line over the group.
        public static let offerGap: CGFloat = CloudStageLayout.Metrics.actionsGap
        /// The least that gap is where the room is short (an SE).
        public static let offerLeastGap: CGFloat = 8
        /// The line to the group under it.
        public static let groupGap: CGFloat = 12
        /// The group's buttons' height, and the round ones' side.
        public static let button: CGFloat = 44
        /// Between the group's buttons.
        public static let buttonGap: CGFloat = 8
        /// Email me's least width.
        public static let emailMinWidth: CGFloat = 168
        /// Inside a glass button, either side of what it holds.
        public static let buttonPadding: CGFloat = 24
        /// A glass button's glyph, and between it and its words.
        public static let glyph: CGFloat = 20
        public static let glyphGap: CGFloat = 8
        /// The joined field's check, in a room a little wider than it.
        public static let check: CGFloat = 22
        public static let checkRoom: CGFloat = 26
        /// Between "Secured" and the check's room.
        public static let securedGap: CGFloat = 4
    }

    public var picture: CGRect
    public var signature: CGRect
    public var field: CGRect
    public var status: CGRect
    /// "Don't want to wait your turn? Just message me :D", centred.
    public var offer: CGRect
    public var email: CGRect
    public var x: CGRect
    public var discord: CGRect
    /// The least height it all takes: what the step's content keeps.
    public var height: CGFloat

    /// `signature` is who he is, measured on one line; `field` the field's
    /// height; `status` the status line's height (its kept line, or more
    /// for a longer one); `offer` the line's height at `width`; `email`
    /// Email me's width (`emailWidth`). `room` is the content's height, at
    /// least `height`, whose bottom is 24 over the primary.
    public init(width: CGFloat, room: CGFloat = 0, signature: CGSize, field: CGFloat, status: CGFloat, offer: CGFloat, email: CGFloat, keepsOffer: Bool = true) {
        typealias M = Metrics
        let row = max(M.picture, signature.height)
        picture = CGRect(x: 0, y: (row - M.picture) / 2, width: M.picture, height: M.picture)
        let textX = M.picture + M.signatureGap
        self.signature = CGRect(x: textX, y: (row - signature.height) / 2, width: max(0, min(signature.width, width - textX)), height: signature.height)
        self.field = CGRect(x: 0, y: row + M.fieldGap, width: width, height: field)
        self.status = CGRect(x: 0, y: self.field.maxY + M.statusGap, width: width, height: status)
        let least = self.status.maxY + M.offerLeastGap + offer + M.groupGap
        let natural = self.status.maxY + M.offerGap + offer + M.groupGap
        let groupY = max(least, min(natural, room - M.button))
        self.offer = CGRect(x: 0, y: groupY - M.groupGap - offer, width: width, height: offer)
        let emailWidth = max(0, min(email, width - 2 * (M.buttonGap + M.button)))
        var x = (width - emailWidth - 2 * (M.buttonGap + M.button)) / 2
        self.email = CGRect(x: x, y: groupY, width: emailWidth, height: M.button)
        x += emailWidth + M.buttonGap
        self.x = CGRect(x: x, y: groupY, width: M.button, height: M.button)
        x += M.button + M.buttonGap
        discord = CGRect(x: x, y: groupY, width: M.button, height: M.button)
        height = keepsOffer ? least + M.button : self.status.maxY
    }

    /// Email me's width with words `label` wide: its glyph and words with
    /// the padding either side, at least `emailMinWidth`.
    public static func emailWidth(label: CGFloat) -> CGFloat {
        max(Metrics.emailMinWidth, (2 * Metrics.buttonPadding + Metrics.glyph + Metrics.glyphGap + label).rounded(.up))
    }

    /// A glass button's glyph and words (none for a round one), centred
    /// together in `bounds`.
    public static func button(_ bounds: CGRect, label: CGSize) -> (glyph: CGRect, label: CGRect) {
        let gap = label.width > 0 ? Metrics.glyphGap : 0
        let x = bounds.minX + ((bounds.width - Metrics.glyph - gap - label.width) / 2).rounded()
        let glyph = CGRect(x: x, y: bounds.midY - Metrics.glyph / 2, width: Metrics.glyph, height: Metrics.glyph)
        return (glyph, CGRect(x: glyph.maxX + gap, y: bounds.midY - label.height / 2, width: label.width, height: label.height))
    }

    /// The joined field's end: "Secured", `label` as measured, then the
    /// check in its room; the whole as the field's trailing view.
    public static func secured(label: CGSize) -> (size: CGSize, label: CGRect, check: CGRect) {
        let height = max(Metrics.checkRoom, label.height)
        let labelFrame = CGRect(x: 0, y: (height - label.height) / 2, width: label.width, height: label.height)
        let room = labelFrame.maxX + Metrics.securedGap
        let check = CGRect(x: room + (Metrics.checkRoom - Metrics.check) / 2, y: (height - Metrics.check) / 2, width: Metrics.check, height: Metrics.check)
        return (CGSize(width: room + Metrics.checkRoom, height: height), labelFrame, check)
    }
}
