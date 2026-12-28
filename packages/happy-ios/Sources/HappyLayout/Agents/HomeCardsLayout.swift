import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The server's home cards, over new work's composer in its middle, in
/// place of the kind's picture and note.
///
/// Collapsed (the default): a greeting over a stack, the first card's pill
/// in front with the cards behind it peeking out under it, narrower each.
/// The block stands centred between the bar and the composer, as new
/// work's own does (`NewWorkLayout`), and never over either: short of room
/// its margins close up to `minMargin`, then the greeting goes, then the
/// cards behind, and with no room for the pill alone, all of it.
///
///     bar ─────────────────────────
///                Hello again 👋            greeting
///             What can I help with?
///          ╭──────────────────────────╮
///          │ (icon) Title …           │    pill, 80 high
///          │        text …            │
///          ╰──────────────────────────╯
///           ╰────────────────────────╯     behind, 9 lower and 14 in each
///             ╰────────────────────╯
///     composer ────────────────────
///
/// Expanded: every card whole, a list from the bar's foot to the screen's,
/// running on under the composer, with the close button at its top right.
///
///     bar ─────────────────────────
///                                  (×)
///          ╭──────────────────────────╮
///          │ (icon) Title that wraps  │
///          │ Text that wraps          │
///          │ ( Action label         ) │
///          ╰──────────────────────────╯
///          ╭─ …
///     composer ────────────────────     the list scrolls on under it
public enum HomeCardsLayout {
    public enum Metrics {
        public static let side: CGFloat = 16
        public static let maxWidth: CGFloat = 560
        public static let radius: CGFloat = 28
        /// The least room kept over and under the collapsed block.
        public static let margin: CGFloat = 12
        /// Short of room, the least the greeting stands for.
        public static let minMargin: CGFloat = 4
        public static let greetingToStack: CGFloat = 24
        public static let pillHeight: CGFloat = 80
        public static let pillPadding: CGFloat = 16
        public static let pillIcon: CGFloat = 48
        public static let iconToText: CGFloat = 14
        public static let titleToText: CGFloat = 2
        /// The cards that show behind the pill, at most.
        public static let maxBehind = 2
        public static let behindDrop: CGFloat = 9
        public static let behindInset: CGFloat = 14
        public static let closeSize: CGFloat = 36
        public static let closeToCards: CGFloat = 8
        public static let cardPadding: CGFloat = 16
        public static let cardIcon: CGFloat = 40
        public static let cardIconToTitle: CGFloat = 12
        public static let cardTitleToText: CGFloat = 8
        public static let cardTextToButton: CGFloat = 16
        public static let buttonHeight: CGFloat = 44
        public static let cardGap: CGFloat = 12
    }

    /// The cards' column: centred in what the safe area's sides leave,
    /// `side` from each, at most `maxWidth`.
    static func column(width: CGFloat, sides: LayoutInsets) -> (x: CGFloat, width: CGFloat) {
        let band = sides.sides(of: CGSize(width: width, height: 0))
        let column = max(0, min(Metrics.maxWidth, band.width - 2 * Metrics.side))
        return (band.minX + (band.width - column) / 2, column)
    }

    /// The front card's pill, in its own bounds: the icon at the left,
    /// one line of title over one line of text, centred down it together.
    public struct Pill: Equatable, Sendable {
        public var icon: CGRect
        public var title: CGRect
        public var text: CGRect

        public init(width: CGFloat, titleHeight: CGFloat, textHeight: CGFloat, hasText: Bool = true) {
            typealias M = Metrics
            icon = CGRect(x: M.pillPadding, y: (M.pillHeight - M.pillIcon) / 2, width: M.pillIcon, height: M.pillIcon)
            let x = icon.maxX + M.iconToText
            let textWidth = max(0, width - x - M.pillPadding)
            let lines = titleHeight + (hasText ? M.titleToText + textHeight : 0)
            let y = (M.pillHeight - lines) / 2
            title = CGRect(x: x, y: y, width: textWidth, height: titleHeight)
            text = hasText ? CGRect(x: x, y: title.maxY + M.titleToText, width: textWidth, height: textHeight) : CGRect(x: x, y: title.maxY, width: textWidth, height: 0)
        }
    }

    public struct Collapsed: Equatable, Sendable {
        /// The block, in the screen.
        public var block: CGRect
        /// In the block; nil where there is no room for it.
        public var greeting: CGRect?
        /// The pill and the cards behind it, in the block: what takes the
        /// tap. Nil where not even the pill fits.
        public var stack: CGRect?
        /// In the stack.
        public var pill: CGRect
        /// In the stack, nearest first; each is drawn under the one before it.
        public var behind: [CGRect]
        public var inside: Pill
        /// There is room for the whole block, `margin` over and under it.
        public var fits: Bool
    }

    /// `top` is the bar's foot and `bottom` the composer's top, in the
    /// screen; `greeting` wraps at the column's width; `count` is how many
    /// cards there are (the first in front, at most `maxBehind` behind).
    public static func collapsed(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, bottom: CGFloat, greeting: Measurable,
                                 titleHeight: CGFloat, textHeight: CGFloat, hasText: Bool = true, count: Int) -> Collapsed {
        typealias M = Metrics
        let column = column(width: width, sides: sides)
        let greetingHeight = ceil(greeting.size(fitting: column.width).height)
        let greetingFrame = CGRect(x: 0, y: 0, width: column.width, height: greetingHeight)
        let pill = CGRect(x: 0, y: 0, width: column.width, height: M.pillHeight)
        let behindCount = min(M.maxBehind, max(0, count - 1))
        var behind = (0..<behindCount).map { index -> CGRect in
            let step = CGFloat(index + 1)
            return pill.insetBy(dx: M.behindInset * step, dy: 0).offsetBy(dx: 0, dy: M.behindDrop * step)
        }
        let room = max(0, bottom - top)
        func stackSize() -> CGSize { behind.reduce(pill) { $0.union($1) }.size }
        var stack: CGRect? = CGRect(origin: CGPoint(x: 0, y: greetingHeight + M.greetingToStack), size: stackSize())
        let whole = greetingHeight + M.greetingToStack + stackSize().height
        let greets = room >= whole + 2 * M.minMargin
        if !greets {
            if room < stackSize().height { behind = [] }
            stack = room >= stackSize().height ? CGRect(origin: .zero, size: stackSize()) : nil
        }
        let height = stack?.maxY ?? 0
        return Collapsed(
            block: CGRect(x: column.x, y: top + (room - height) / 2, width: column.width, height: height),
            greeting: greets ? greetingFrame : nil, stack: stack, pill: pill, behind: behind,
            inside: Pill(width: column.width, titleHeight: titleHeight, textHeight: textHeight, hasText: hasText),
            fits: room >= whole + 2 * M.margin
        )
    }

    /// One whole card, in its own bounds: the icon and the title beside it,
    /// the text under both, and the action's button across the foot.
    public struct Card: Equatable, Sendable {
        public var size: CGSize
        public var icon: CGRect
        public var title: CGRect
        public var text: CGRect
        public var button: CGRect

        public init(width: CGFloat, title: Measurable, text: Measurable?) {
            typealias M = Metrics
            let inner = max(0, width - 2 * M.cardPadding)
            icon = CGRect(x: M.cardPadding, y: M.cardPadding, width: M.cardIcon, height: M.cardIcon)
            let titleX = icon.maxX + M.cardIconToTitle
            let titleWidth = max(0, width - titleX - M.cardPadding)
            let titleHeight = ceil(title.size(fitting: titleWidth).height)
            // A one-line title sits centred on the icon; a longer one runs on
            // down from its top.
            let titleY = titleHeight < M.cardIcon ? M.cardPadding + (M.cardIcon - titleHeight) / 2 : M.cardPadding
            self.title = CGRect(x: titleX, y: titleY, width: titleWidth, height: titleHeight)
            var y = max(icon.maxY, self.title.maxY)
            if let text {
                let height = ceil(text.size(fitting: inner).height)
                y += M.cardTitleToText
                self.text = CGRect(x: M.cardPadding, y: y, width: inner, height: height)
                y += height
            } else {
                self.text = CGRect(x: M.cardPadding, y: y, width: inner, height: 0)
            }
            y += M.cardTextToButton
            button = CGRect(x: M.cardPadding, y: y, width: inner, height: M.buttonHeight)
            size = CGSize(width: width, height: button.maxY + M.cardPadding)
        }
    }

    public struct Expanded: Equatable, Sendable {
        /// The list, in the screen.
        public var list: CGRect
        /// The list's own top and bottom insets: its content starts under
        /// the bar and ends clear of the composer.
        public var insetTop: CGFloat
        public var insetBottom: CGFloat
        /// In the list's content.
        public var contentHeight: CGFloat
        public var close: CGRect
        public var cards: [CGRect]
        public var insides: [Card]
    }

    /// `top` is the bar's foot, `bottom` the composer's top and `height`
    /// the screen's; each card's title wraps beside its icon and its text
    /// (nil for none) across it.
    public static func expanded(width: CGFloat, height: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, bottom: CGFloat,
                                cards: [(title: Measurable, text: Measurable?)]) -> Expanded {
        typealias M = Metrics
        let column = column(width: width, sides: sides)
        let close = CGRect(x: column.x + column.width - M.closeSize, y: 0, width: M.closeSize, height: M.closeSize)
        var y = close.maxY + M.closeToCards
        var frames: [CGRect] = []
        var insides: [Card] = []
        for (index, card) in cards.enumerated() {
            if index > 0 { y += M.cardGap }
            let inside = Card(width: column.width, title: card.title, text: card.text)
            frames.append(CGRect(x: column.x, y: y, width: column.width, height: inside.size.height))
            insides.append(inside)
            y += inside.size.height
        }
        return Expanded(
            list: CGRect(x: 0, y: 0, width: width, height: height),
            insetTop: top, insetBottom: max(0, height - bottom) + M.margin,
            contentHeight: y, close: close, cards: frames, insides: insides
        )
    }
}
