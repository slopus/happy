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
/// The cards live in one scrolling area, exactly the room between the
/// header's foot and that row, which moves with the composer on every
/// frame of the keyboard. With room for all of it the block stands
/// centred in the area and nothing scrolls. Short of room nothing is
/// hidden: the area scrolls, clipped at the header, with a soft edge
/// where there is more. The Starts stay pinned at its top and the slot
/// scrolls under them; with too little room even for that, the Starts
/// scroll too. While the finder is typed into, the Starts scroll away
/// first: the finder fills what is left, its field showing and its list
/// scrolling inside it.
///
///     bar ─────────────────────────     area's top
///          [Thread] [Channel] [DM]      starts, 100 high, three across
///          ╭─────────────────────╮
///          │ [Spaces][Plugins][…]│      slot, 208 high: Go to, two
///          │ [Widgets][Artif.][…]│      rows of three, or a field over
///          │  or  [ Find …     ] │      a list
///          │      list …         │
///          ╰─────────────────────╯      area's foot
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
        /// Three rows of Go to cards, whichever Start is picked.
        public static let goToRows = 3
        public static var slotHeight: CGFloat { CGFloat(goToRows) * cardHeight + CGFloat(goToRows - 1) * cardGap }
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
        /// The room kept over and under the block, in the area.
        public static let margin: CGFloat = 12
        public static var blockHeight: CGFloat { cardHeight + startsToSlot + slotHeight }
        /// The soft edge where the area has more to scroll.
        public static let edgeFade: CGFloat = 16
        /// The least of the slot showing under pinned Starts: a finder row's.
        public static var leastUnderStarts: CGFloat { itemHeight }
        /// The finder's field alone.
        public static var leastField: CGFloat { 2 * fieldInset + fieldHeight }
        /// The slot's top in the block.
        public static var slotTop: CGFloat { cardHeight + startsToSlot }
    }

    /// The scrolling area, in the screen: the header's foot to the row's
    /// top, the screen's width. Nothing of it draws outside.
    public var area: CGRect
    /// The area's content height; more than the area's when it scrolls.
    public var contentHeight: CGFloat
    /// How far it is scrolled, held to `0...maxOffset`.
    public var offset: CGFloat
    public var maxOffset: CGFloat { max(0, contentHeight - area.height) }
    /// There is more than the area holds.
    public var scrolls: Bool { maxOffset > 0 }
    /// The Starts stay at the area's top while the slot scrolls.
    public var pinsStarts: Bool
    /// Thread, Channel and DM's row, in the area's content.
    public var startsRow: CGRect
    /// Thread, Channel and DM, in `startsRow`.
    public var starts: [CGRect]
    /// Where the slot is drawn, in the area's content: under pinned Starts,
    /// what of it the area shows; else the slot whole.
    public var slotClip: CGRect
    /// The slot, in `slotClip`.
    public var slot: CGRect
    /// The soft edges, on the slot's clip under pinned Starts, else on the
    /// area: where there is more to scroll that way.
    public var fadesTop: Bool
    public var fadesBottom: Bool
    /// Spaces, Plugins and Automations over Widgets, Artifacts and
    /// Activity over Handbook, Memory and Files, in the slot.
    public var goTo: [CGRect]
    /// The finder's field and its list under it, in the slot.
    public var field: CGRect
    public var list: CGRect
    /// The "In:" or "To:" row over the composer, in the screen.
    public var target: CGRect
    /// There is room for the whole block in the area.
    public var fits: Bool
    /// The finder is typed into: the area rests at its foot, the finder showing.
    public var finding: Bool

    /// The view's own frame, the screen's width from the area's top to the
    /// row's foot; the area and the row in it.
    public var frame: CGRect
    public var areaInFrame: CGRect { area.offsetBy(dx: 0, dy: -frame.minY) }
    public var targetInFrame: CGRect { target.offsetBy(dx: 0, dy: -frame.minY) }

    private var width: CGFloat
    private var sides: LayoutInsets
    private var top: CGFloat
    private var composer: CGRect

    /// `top` is the header's foot, its floating buttons included, and
    /// `composer` the composer's frame, in the screen, as drawn this frame;
    /// `offset` how far the area is scrolled. The block stands centred in
    /// what the safe area's `sides` leave of the screen's `width`, at most
    /// `maxWidth` wide. `finding` is whether the finder is typed into.
    public init(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, composer: CGRect, finding: Bool = false, offset: CGFloat = 0) {
        typealias M = Metrics
        (self.width, self.sides, self.top, self.composer, self.finding) = (width, sides, top, composer, finding)
        let band = sides.sides(of: CGSize(width: width, height: 0))
        let blockWidth = max(0, min(M.maxWidth, band.width - 2 * M.side))
        let blockX = (band.minX + (band.width - blockWidth) / 2).rounded(.down)
        let targetX = max(band.minX + M.side, composer.minX)
        let targetRight = min(band.maxX - M.side, composer.maxX)
        target = CGRect(x: targetX, y: composer.minY - M.targetToComposer - M.targetHeight, width: max(0, targetRight - targetX), height: M.targetHeight)
        area = CGRect(x: 0, y: top, width: width, height: max(0, target.minY - top))
        let room = area.height
        fits = room >= 2 * M.margin + M.blockHeight
        var slotHeight = M.slotHeight
        let startsY: CGFloat
        if fits {
            startsY = M.margin + ((room - 2 * M.margin - M.blockHeight) / 2).rounded(.down)
            contentHeight = room
            pinsStarts = false
        } else if finding {
            // The Starts scroll away first; the finder fills what is left.
            slotHeight = min(M.slotHeight, max(M.leastField, room - 2 * M.margin))
            startsY = M.margin
            contentHeight = 2 * M.margin + M.slotTop + slotHeight
            pinsStarts = false
        } else {
            startsY = M.margin
            contentHeight = 2 * M.margin + M.blockHeight
            pinsStarts = room >= M.margin + M.slotTop + M.leastUnderStarts
        }
        let most = max(0, contentHeight - room)
        self.offset = min(most, max(0, offset))
        let shown = self.offset
        let slotInContent = CGRect(x: blockX, y: startsY + M.slotTop, width: blockWidth, height: slotHeight)
        if pinsStarts {
            startsRow = CGRect(x: blockX, y: startsY + shown, width: blockWidth, height: M.cardHeight)
            let clipTop = shown + M.margin + M.slotTop
            slotClip = CGRect(x: blockX, y: clipTop, width: blockWidth, height: max(0, shown + room - clipTop))
            slot = CGRect(x: 0, y: slotInContent.minY - clipTop, width: blockWidth, height: slotHeight)
        } else {
            startsRow = CGRect(x: blockX, y: startsY, width: blockWidth, height: M.cardHeight)
            slotClip = slotInContent
            slot = CGRect(x: 0, y: 0, width: blockWidth, height: slotHeight)
        }
        fadesTop = shown > 0.5
        fadesBottom = shown < most - 0.5
        starts = Self.thirds(width: blockWidth, y: 0, height: M.cardHeight)
        goTo = (0..<M.goToRows).flatMap { Self.thirds(width: blockWidth, y: CGFloat($0) * (M.cardHeight + M.cardGap), height: M.cardHeight) }
        field = CGRect(x: M.fieldInset, y: M.fieldInset, width: max(0, blockWidth - 2 * M.fieldInset), height: M.fieldHeight)
        let listTop = field.maxY + M.fieldToList
        list = CGRect(x: 0, y: listTop, width: blockWidth, height: max(0, slotHeight - listTop))
        frame = CGRect(x: 0, y: area.minY, width: width, height: max(0, target.maxY - area.minY))
    }

    /// The same, scrolled to `offset`.
    public func scrolled(to offset: CGFloat) -> NewTabLayout {
        NewTabLayout(width: width, sides: sides, top: top, composer: composer, finding: finding, offset: offset)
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
