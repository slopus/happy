import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The New Tab page's cards, over new work's composer in its middle, in
/// place of the kind's picture and note: what it starts (Thread, Channel,
/// DM), three across, over a slot of one fixed size whichever is picked
/// (Thread's "Go to" cards, or a channel's or a DM's finder, whose list
/// scrolls inside it). The composer's "In:" or "To:" row stands right over
/// the composer, and its room is kept whichever is picked, so switching
/// moves nothing: not the cards, not the slot, not the composer.
///
/// The block stands centred between the bar and that row, as new work's
/// own does (`NewWorkLayout`); short of room it stands `margin` over the
/// row and runs up under the bar.
///
///     bar ─────────────────────────
///          [Thread] [Channel] [DM]      starts, 100 high, three across
///          ╭─────────────────────╮
///          │ [Spaces][Plugins][…]│      slot, 184 high: Go to, three
///          │  or  [ Find …     ] │      across, or a field over a list
///          │      list …         │
///          ╰─────────────────────╯
///          In: # general     Send       target row, 36 high
///     composer ────────────────────
public struct NewTabLayout: Equatable, Sendable {
    public enum Metrics {
        public static let side: CGFloat = 16
        public static let maxWidth: CGFloat = 560
        public static let radius: CGFloat = 16
        public static let cardHeight: CGFloat = 100
        public static let cardGap: CGFloat = 8
        public static let startsToSlot: CGFloat = 12
        public static let slotHeight: CGFloat = 184
        public static let fieldHeight: CGFloat = 36
        /// The field's inset in the finder's card.
        public static let fieldInset: CGFloat = 8
        public static let fieldToList: CGFloat = 4
        /// A finder row's.
        public static let itemHeight: CGFloat = 40
        public static let sectionHeight: CGFloat = 28
        public static let targetHeight: CGFloat = 36
        public static let targetToComposer: CGFloat = 6
        /// The row's words from its ends, and between "In:" and its value
        /// and the value and Send.
        public static let targetSide: CGFloat = 12
        public static let labelToValue: CGFloat = 6
        public static let valueToSend: CGFloat = 8
        /// A card's animated emoji, its name and two lines of what it does,
        /// whatever they say, so no card grows.
        public static let cardIcon: CGFloat = 30
        public static let iconToName: CGFloat = 4
        public static let nameToDetail: CGFloat = 2
        public static let detailLines = 2
        public static let nameInset: CGFloat = 6
        /// The least room kept over and under the block.
        public static let margin: CGFloat = 12
        public static var blockHeight: CGFloat { cardHeight + startsToSlot + slotHeight }
    }

    /// The block, in the screen.
    public var block: CGRect
    /// Thread, Channel and DM, in the block.
    public var starts: [CGRect]
    /// The slot, in the block.
    public var slot: CGRect
    /// Spaces, Plugins and Automations, in the slot.
    public var goTo: [CGRect]
    /// The finder's field and its list under it, in the slot.
    public var field: CGRect
    public var list: CGRect
    /// The "In:" or "To:" row over the composer, in the screen.
    public var target: CGRect
    /// There is room for the block between the bar and the row.
    public var fits: Bool

    /// The view's own frame, the screen's width from the block's top to the
    /// row's foot, so it moves as one with the composer and the keyboard;
    /// the block and the row in it.
    public var frame: CGRect
    public var blockInFrame: CGRect { block.offsetBy(dx: 0, dy: -frame.minY) }
    public var targetInFrame: CGRect { target.offsetBy(dx: 0, dy: -frame.minY) }

    /// `top` is the bar's foot and `composer` the composer's frame, in the
    /// screen. The block stands centred in what the safe area's `sides`
    /// leave of the screen's `width`, at most `maxWidth` wide.
    public init(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, composer: CGRect) {
        typealias M = Metrics
        let band = sides.sides(of: CGSize(width: width, height: 0))
        let blockWidth = max(0, min(M.maxWidth, band.width - 2 * M.side))
        starts = Self.thirds(width: blockWidth, y: 0, height: M.cardHeight)
        slot = CGRect(x: 0, y: M.cardHeight + M.startsToSlot, width: blockWidth, height: M.slotHeight)
        goTo = Self.thirds(width: blockWidth, y: 0, height: M.cardHeight)
        field = CGRect(x: M.fieldInset, y: M.fieldInset, width: max(0, blockWidth - 2 * M.fieldInset), height: M.fieldHeight)
        let listTop = field.maxY + M.fieldToList
        list = CGRect(x: 0, y: listTop, width: blockWidth, height: M.slotHeight - listTop)
        let targetX = max(band.minX + M.side, composer.minX)
        let targetRight = min(band.maxX - M.side, composer.maxX)
        target = CGRect(x: targetX, y: composer.minY - M.targetToComposer - M.targetHeight, width: max(0, targetRight - targetX), height: M.targetHeight)
        let bottom = target.minY
        let room = bottom - top - 2 * M.margin
        fits = room >= M.blockHeight
        let y = fits ? top + M.margin + ((room - M.blockHeight) / 2).rounded(.down) : bottom - M.margin - M.blockHeight
        block = CGRect(x: (band.minX + (band.width - blockWidth) / 2).rounded(.down), y: y, width: blockWidth, height: M.blockHeight)
        frame = CGRect(x: 0, y: block.minY, width: width, height: target.maxY - block.minY)
    }

    /// A card's animation over its name over what it does, centred in the
    /// card; `detailLine` is one line's height, and two are always kept.
    /// What it does, `detailFits` high, sits at the top of its two lines.
    public static func card(size: CGSize, nameHeight: CGFloat, detailLine: CGFloat, detailFits: CGFloat) -> (icon: CGRect, name: CGRect, detail: CGRect) {
        typealias M = Metrics
        let detailHeight = detailLine * CGFloat(M.detailLines)
        let top = ((size.height - M.cardIcon - M.iconToName - nameHeight - M.nameToDetail - detailHeight) / 2).rounded(.down)
        let icon = CGRect(x: ((size.width - M.cardIcon) / 2).rounded(.down), y: top, width: M.cardIcon, height: M.cardIcon)
        let width = max(0, size.width - 2 * M.nameInset)
        let name = CGRect(x: M.nameInset, y: icon.maxY + M.iconToName, width: width, height: nameHeight)
        let detail = CGRect(x: M.nameInset, y: name.maxY + M.nameToDetail, width: width, height: min(detailHeight, ceil(detailFits)))
        return (icon, name, detail)
    }

    /// The row's "In:" or "To:" at its start, Send at its end, and what it
    /// goes to between them, truncated, all its height.
    public static func target(size: CGSize, label: CGFloat, send: CGFloat) -> (label: CGRect, value: CGRect, send: CGRect) {
        typealias M = Metrics
        let labelFrame = CGRect(x: M.targetSide, y: 0, width: label, height: size.height)
        let sendFrame = CGRect(x: size.width - M.targetSide - send, y: 0, width: send, height: size.height)
        let valueX = labelFrame.maxX + M.labelToValue
        let value = CGRect(x: valueX, y: 0, width: max(0, sendFrame.minX - M.valueToSend - valueX), height: size.height)
        return (labelFrame, value, sendFrame)
    }

    /// Three cards across `width`, `cardGap` apart, the last taking what
    /// rounding leaves.
    static func thirds(width: CGFloat, y: CGFloat, height: CGFloat) -> [CGRect] {
        let gap = Metrics.cardGap
        let each = max(0, ((width - 2 * gap) / 3).rounded(.down))
        return (0..<3).map { index in
            let x = CGFloat(index) * (each + gap)
            return CGRect(x: x, y: y, width: index == 2 ? max(0, width - x) : each, height: height)
        }
    }
}
