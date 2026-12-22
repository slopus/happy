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
/// The cards are the plain content of one scroll view, the room between
/// the header's foot and that row, which moves with the composer on every
/// frame of the keyboard. With room for all of it the block stands in its
/// middle, and nothing scrolls. Short of room nothing is
/// hidden: the block lies top to bottom and scrolls as one, clipped at
/// the header. With no row to show (Thread) the scroll view runs on over
/// the row's room to the composer, so no room is wasted. While the
/// finder is typed into, it fills what the room leaves under the Starts,
/// its list scrolling inside it, so that scrolled to the end its field
/// shows.
///
/// While the composer is being written in (focused, or holding words or
/// pictures), Thread's Go to gives way: `goTo` runs from 1 (shown) to 0
/// (gone) with the keyboard's motion or on a spring (`NewTabMotion`), and
/// the block is the Starts and that much of the slot, still in the
/// middle. The Starts glide down to the middle, the one thing that moves,
/// as the slot fades and sinks under them.
///
///     bar ─────────────────────────     area's top
///          [Thread] [Channel] [DM]      starts, 100 high, three across
///          ╭─────────────────────╮
///          │ [Spaces][Plugins][…]│      slot, 208 high: Go to, two
///          │ [Widgets][Artif.][…]│      rows of three, or a field over
///          │  or  [ Find …     ] │      a list
///          │      list …         │
///          ╰─────────────────────╯      area's foot (Thread, short of
///                                       room: the row's foot)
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
        /// Go to giving way: faded out by the time this much of it is
        /// left, and this small by the time it is gone.
        public static let goToFadeEnd: CGFloat = 0.45
        public static let goToLeastScale: CGFloat = 0.94
        public static var blockHeight: CGFloat { cardHeight + startsToSlot + slotHeight }
        /// The finder's field alone.
        public static var leastField: CGFloat { 2 * fieldInset + fieldHeight }
        /// The slot's top in the block.
        public static var slotTop: CGFloat { cardHeight + startsToSlot }
    }

    /// The scroll view, in the screen: the header's foot to the row's top,
    /// or short of room with no row, the row's foot; the screen's width.
    /// Nothing of it draws outside.
    public var area: CGRect
    /// Its content's height; more than the area's when it scrolls.
    public var contentHeight: CGFloat
    public var maxOffset: CGFloat { max(0, contentHeight - area.height) }
    /// There is more than the area holds.
    public var scrolls: Bool { maxOffset > 0 }
    /// Thread, Channel and DM's row, in the content.
    public var startsRow: CGRect
    /// Thread, Channel and DM, in `startsRow`.
    public var starts: [CGRect]
    /// The slot, in the content.
    public var slot: CGRect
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
    /// The slot's opacity and its scale about its centre, as Go to gives
    /// way: gone well before the slot has sunk from under the Starts.
    public var slotAlpha: CGFloat
    public var slotScale: CGFloat

    /// The view's own frame, the screen's width from the area's top to the
    /// row's foot; the area and the row in it.
    public var frame: CGRect
    public var areaInFrame: CGRect { area.offsetBy(dx: 0, dy: -frame.minY) }
    public var targetInFrame: CGRect { target.offsetBy(dx: 0, dy: -frame.minY) }

    /// `top` is the header's foot, its floating buttons included, and
    /// `composer` the composer's frame, in the screen, as drawn this frame.
    /// The block stands centred in what the safe area's `sides` leave of
    /// the screen's `width`, at most `maxWidth` wide. `finding` is whether
    /// the finder is typed into, and `row` whether the "In:" or "To:" row
    /// shows (Channel and DM). `goTo` is how much of the slot the block
    /// holds, 1 whole and 0 none, as Thread's Go to gives way to the
    /// composer.
    public init(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, composer: CGRect, finding: Bool = false, row: Bool = true, goTo: CGFloat = 1) {
        typealias M = Metrics
        let band = sides.sides(of: CGSize(width: width, height: 0))
        let blockWidth = max(0, min(M.maxWidth, band.width - 2 * M.side))
        let blockX = (band.minX + (band.width - blockWidth) / 2).rounded(.down)
        let targetX = max(band.minX + M.side, composer.minX)
        let targetRight = min(band.maxX - M.side, composer.maxX)
        target = CGRect(x: targetX, y: composer.minY - M.targetToComposer - M.targetHeight, width: max(0, targetRight - targetX), height: M.targetHeight)
        // Whether it fits is the row's room alone, whichever is picked, so
        // switching moves nothing.
        let room = max(0, target.minY - top)
        let shown = min(1, max(0, goTo))
        let block = M.cardHeight + shown * (M.blockHeight - M.cardHeight)
        fits = room >= 2 * M.margin + block
        // With no row (Thread) the scroll view runs on over the row's room
        // to the composer, so Go to sinks behind the composer's edge, not
        // at a line in mid-air; what lies in it stays where it is.
        let foot = row ? target.minY : target.maxY
        area = CGRect(x: 0, y: top, width: width, height: max(0, foot - top))
        // Typed into, the finder fills what is left under the Starts.
        let slotHeight = fits || !finding ? M.slotHeight : min(M.slotHeight, max(M.leastField, room - 2 * M.margin))
        // With room, in the middle of it (Steve), not at its foot.
        let startsY = fits ? ((room - block) / 2).rounded(.down) : M.margin
        contentHeight = fits ? room : 2 * M.margin + M.cardHeight + shown * (M.startsToSlot + slotHeight)
        slotAlpha = min(1, max(0, (shown - M.goToFadeEnd) / (1 - M.goToFadeEnd)))
        slotScale = M.goToLeastScale + shown * (1 - M.goToLeastScale)
        startsRow = CGRect(x: blockX, y: startsY, width: blockWidth, height: M.cardHeight)
        slot = CGRect(x: blockX, y: startsY + M.slotTop, width: blockWidth, height: slotHeight)
        starts = Self.thirds(width: blockWidth, y: 0, height: M.cardHeight)
        self.goTo = (0..<M.goToRows).flatMap { Self.thirds(width: blockWidth, y: CGFloat($0) * (M.cardHeight + M.cardGap), height: M.cardHeight) }
        field = CGRect(x: M.fieldInset, y: M.fieldInset, width: max(0, blockWidth - 2 * M.fieldInset), height: M.fieldHeight)
        let listTop = field.maxY + M.fieldToList
        list = CGRect(x: 0, y: listTop, width: blockWidth, height: max(0, slotHeight - listTop))
        frame = CGRect(x: 0, y: area.minY, width: width, height: max(0, target.maxY - area.minY))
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

/// How Thread's Go to gives way and comes back: with the keyboard, on its
/// motion (`ridden`); without it (a hardware keyboard, words left in the
/// composer), on a spring, critically damped, about 0.35 s, so it never
/// overshoots, and a change of mind partway keeps its speed. Stepped once a
/// frame by the New Tab page.
public enum NewTabMotion {
    /// Its natural frequency, ω, in radians a second.
    public static let frequency: CGFloat = 2 * .pi / 0.4
    /// Close enough to rest to stop.
    public static let rest: CGFloat = 0.001

    /// How far the composer has come on a move from `from` to `to` (its
    /// top, as drawn at `at`), 0 to 1: Go to changing with the keyboard
    /// rides its motion instead of the spring, so the Starts glide one way
    /// only, however fast the keyboard goes.
    public static func ridden(from: CGFloat, to: CGFloat, at: CGFloat) -> CGFloat {
        guard abs(to - from) >= 1 else { return 1 }
        return min(1, max(0, (at - from) / (to - from)))
    }

    /// `value` and `velocity` after `dt` seconds towards `target`: the
    /// exact solution of a critically damped spring, so a long frame lands
    /// where many short ones would.
    public static func step(value: CGFloat, velocity: CGFloat, target: CGFloat, dt: CGFloat) -> (value: CGFloat, velocity: CGFloat) {
        let w = frequency
        let x0 = value - target
        let t = max(0, dt)
        let decay = CGFloat(exp(Double(-w * t)))
        let b = velocity + w * x0
        let x = (x0 + b * t) * decay
        let v = (velocity - w * b * t) * decay
        if abs(x) < rest, abs(v) < rest { return (target, 0) }
        return (target + x, v)
    }
}
