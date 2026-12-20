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
/// own does (`NewWorkLayout`). Short of room (the keyboard coming up) it
/// stands `margin` under the bar, and the row, rising with the composer,
/// takes the room from below: nothing is ever above the bar.
///
/// Nothing pops. Each part has a `shown` from 1 to 0, a function of the
/// room alone, over `fade` points of it: the slot as the room drops under
/// the whole block, then the Starts as it drops under their own height;
/// with the finder being typed into, the Starts first and the finder
/// last. A part is drawn only in its `clip`, so the row closing in
/// covers it rather than running into it. The keyboard's every frame (or the
/// finger's, dragging it down) gives the room, so a part half way faded
/// is a keyboard half way there.
///
///     bar ─────────────────────────
///          [Thread] [Channel] [DM]      starts, 100 high, three across
///          ╭─────────────────────╮
///          │ [Spaces][Plugins][…]│      slot, 208 high: Go to, two
///          │ [Widgets][Artif.][…]│      rows of three, or a field over
///          │  or  [ Find …     ] │      a list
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
        /// Two rows of Go to cards, whichever Start is picked.
        public static var slotHeight: CGFloat { 2 * cardHeight + cardGap }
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
        /// The room over which a part fades out, or back in.
        public static let fade: CGFloat = 48
        /// A part faded out is drawn this much smaller; with Reduce Motion
        /// it only fades.
        public static let fadedScale: CGFloat = 0.96
        /// Under this a part takes no touches and VoiceOver skips it.
        public static let touchable: CGFloat = 0.1
        /// The finder's least: its field and one row.
        public static var leastFinder: CGFloat { fieldInset + fieldHeight + fieldToList + itemHeight }
        /// The finder's field alone.
        public static var leastField: CGFloat { 2 * fieldInset + fieldHeight }
    }

    /// The block, in the screen: from its top to the row's room.
    public var block: CGRect
    /// Thread, Channel and DM, in `startsClip`, which is in the block.
    public var starts: [CGRect]
    /// The row of them, in `startsClip`: it fades as one.
    public var startsRow: CGRect { CGRect(x: 0, y: 0, width: block.width, height: Metrics.cardHeight) }
    /// Where the Starts are drawn, in the block; what is outside isn't.
    public var startsClip: CGRect
    /// How much the Starts show, 0 to 1.
    public var startsShown: CGFloat
    /// The slot, in `slotClip`, which is in the block.
    public var slot: CGRect
    /// Where the slot is drawn, in the block; what is outside isn't.
    public var slotClip: CGRect
    /// How much the slot shows, 0 to 1.
    public var slotShown: CGFloat
    /// Spaces, Plugins and Automations over Widgets, Artifacts and
    /// Activity, in the slot.
    public var goTo: [CGRect]
    /// The finder's field and its list under it, in the slot.
    public var field: CGRect
    public var list: CGRect
    /// The "In:" or "To:" row over the composer, in the screen.
    public var target: CGRect
    /// There is room for the whole block between the bar and the row.
    public var fits: Bool

    /// The view's own frame, the screen's width from the block's top to the
    /// row's foot; the block and the row in it.
    public var frame: CGRect
    public var blockInFrame: CGRect { block.offsetBy(dx: 0, dy: -frame.minY) }
    public var targetInFrame: CGRect { target.offsetBy(dx: 0, dy: -frame.minY) }

    /// Thread, Channel and DM can be touched and read.
    public var showsStarts: Bool { startsShown >= Metrics.touchable }
    /// The slot (Go to, or the finder) can be touched and read.
    public var showsSlot: Bool { slotShown >= Metrics.touchable }

    /// `top` is the header's foot, its floating buttons included, and
    /// `composer` the composer's frame, in the screen, as drawn this frame.
    /// The block stands centred in what the safe area's `sides` leave of
    /// the screen's `width`, at most `maxWidth` wide. `finding` is whether
    /// the finder is being typed into.
    public init(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, composer: CGRect, finding: Bool = false) {
        self.init(width: width, sides: sides, top: top, composer: composer, finding: finding ? 1 : 0)
    }

    /// `finding` from 0 to 1, as the finder takes or gives up the keyboard:
    /// the two ways of giving way, mixed.
    public init(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, composer: CGRect, finding: CGFloat) {
        typealias M = Metrics
        let band = sides.sides(of: CGSize(width: width, height: 0))
        let blockWidth = max(0, min(M.maxWidth, band.width - 2 * M.side))
        let blockX = (band.minX + (band.width - blockWidth) / 2).rounded(.down)
        let targetX = max(band.minX + M.side, composer.minX)
        let targetRight = min(band.maxX - M.side, composer.maxX)
        target = CGRect(x: targetX, y: composer.minY - M.targetToComposer - M.targetHeight, width: max(0, targetRight - targetX), height: M.targetHeight)
        let ceiling = top + M.margin
        let floor = target.minY - M.margin
        let room = floor - ceiling
        fits = room >= M.blockHeight
        let y = fits ? ceiling + ((room - M.blockHeight) / 2).rounded(.down) : ceiling
        let mix = min(1, max(0, finding))
        let typing = Self.typing(room: room, width: blockWidth)
        let found = Self.finding(room: room, width: blockWidth)
        func lerp(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * mix }
        func lerp(_ a: CGRect, _ b: CGRect) -> CGRect {
            CGRect(x: lerp(a.minX, b.minX), y: lerp(a.minY, b.minY), width: lerp(a.width, b.width), height: lerp(a.height, b.height))
        }
        startsShown = lerp(typing.startsShown, found.startsShown)
        startsClip = lerp(typing.startsClip, found.startsClip)
        slotShown = lerp(typing.slotShown, found.slotShown)
        slotClip = lerp(typing.slotClip, found.slotClip)
        let slotInBlock = lerp(typing.slot, found.slot)
        slot = slotInBlock.offsetBy(dx: -slotClip.minX, dy: -slotClip.minY)
        starts = Self.thirds(width: blockWidth, y: 0, height: M.cardHeight)
        goTo = Self.thirds(width: blockWidth, y: 0, height: M.cardHeight)
            + Self.thirds(width: blockWidth, y: M.cardHeight + M.cardGap, height: M.cardHeight)
        field = CGRect(x: M.fieldInset, y: M.fieldInset, width: max(0, blockWidth - 2 * M.fieldInset), height: M.fieldHeight)
        let listTop = field.maxY + M.fieldToList
        list = CGRect(x: 0, y: listTop, width: blockWidth, height: max(0, slot.height - listTop))
        block = CGRect(x: blockX, y: y, width: blockWidth, height: min(M.blockHeight, max(0, room)))
        frame = CGRect(x: 0, y: min(block.minY, target.minY), width: width, height: target.maxY - min(block.minY, target.minY))
    }

    private typealias Parts = (startsShown: CGFloat, startsClip: CGRect, slotShown: CGFloat, slot: CGRect, slotClip: CGRect)

    /// From 0 at `from` to 1 at `from + fade`.
    private static func shown(_ room: CGFloat, from: CGFloat) -> CGFloat {
        min(1, max(0, (room - from) / Metrics.fade))
    }

    /// Typing into the composer, or nothing: the slot fades as the row
    /// reaches it, covered by the row as it rises, then the Starts fade
    /// before it reaches them, standing under the bar.
    private static func typing(room: CGFloat, width: CGFloat) -> Parts {
        typealias M = Metrics
        let slotTop = M.cardHeight + M.startsToSlot
        return (
            startsShown: shown(room, from: M.cardHeight),
            startsClip: CGRect(x: 0, y: 0, width: width, height: min(M.cardHeight, max(0, room))),
            slotShown: shown(room, from: M.blockHeight - M.fade),
            slot: CGRect(x: 0, y: min(slotTop, max(0, room)), width: width, height: M.slotHeight),
            // Covered whole, it is none of the room, not under the row.
            slotClip: CGRect(x: 0, y: min(slotTop, max(0, room)), width: width, height: min(M.slotHeight, max(0, room - slotTop)))
        )
    }

    /// The finder being typed into stays: its list shortens to one row,
    /// then the Starts fade over it, then it rises into their room and
    /// shortens again to its field, and last fades itself.
    private static func finding(room: CGFloat, width: CGFloat) -> Parts {
        typealias M = Metrics
        let startsRoom = M.cardHeight + M.startsToSlot
        let least = startsRoom + M.leastFinder
        let slotTop = startsRoom * shown(room, from: least - M.fade)
        let slot = CGRect(x: 0, y: slotTop, width: width, height: min(M.slotHeight, max(0, room - slotTop)))
        return (
            startsShown: shown(room, from: least),
            startsClip: CGRect(x: 0, y: 0, width: width, height: min(M.cardHeight, max(0, room))),
            slotShown: shown(room, from: M.leastField),
            slot: slot,
            slotClip: slot
        )
    }

    /// A part's scale at `shown`: smaller as it fades.
    public static func scale(shown: CGFloat) -> CGFloat {
        1 - (1 - Metrics.fadedScale) * (1 - min(1, max(0, shown)))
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
