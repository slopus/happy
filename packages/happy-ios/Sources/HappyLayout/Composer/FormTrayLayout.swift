import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The forms waiting on the person, one at a time, in a tray on the
/// composer's card (GenUI Forms), exactly as wide as the composer and on
/// its edges. With more than one, a quiet pager above the card says which
/// and moves between them:
///
///     "2 of 4"                                     [‹] [›]   28, only for 2 or more
///     4
///     ┌ the form's card (`FormCardLayout`) ──────────────┐
///     └──────────────────────────────────────────────────┘
///                                                            8 to the composer's card
///
/// The whole tray stays inside `maxHeight`: the card is given what the
/// pager leaves (`cardMaxHeight`) and scrolls inside it, its buttons
/// pinned. Frames are in the tray's bounds.
public struct FormTrayLayout: Equatable, Sendable {
    public enum Metrics {
        public static let pagerHeight: CGFloat = 28
        public static let pagerGap: CGFloat = 4
        /// An arrow's square, and the room between the two.
        public static let arrow: CGFloat = 28
        public static let arrowGap: CGFloat = 4
        /// Where the count starts, in from the card's edge.
        public static let countInset: CGFloat = 6
        /// Between the tray's foot and the composer's card.
        public static let gap: CGFloat = 8
        /// The most of the chat (from under the bar to the composer's top,
        /// so less with the keyboard up) the tray takes.
        public static let share: CGFloat = 0.58
    }

    public var size: CGSize
    public var pager: CGRect?
    public var count: CGRect?
    public var previous: CGRect?
    public var next: CGRect?
    public var card: CGRect

    /// The tray's cap in a chat `room` tall, between the bar's foot and the
    /// composer's top.
    public static func maxHeight(room: CGFloat) -> CGFloat {
        max(0, (room * Metrics.share).rounded(.down))
    }

    /// What the card may take of `maxHeight` with `pages` waiting.
    public static func cardMaxHeight(_ maxHeight: CGFloat, pages: Int) -> CGFloat {
        max(0, maxHeight - (pages > 1 ? Metrics.pagerHeight + Metrics.pagerGap : 0))
    }

    /// `card` is the shown form's height at `width`, already inside
    /// `cardMaxHeight`; `pages` how many wait.
    public init(width: CGFloat, card height: CGFloat, pages: Int, countWidth: CGFloat = 0) {
        typealias M = Metrics
        let width = max(0, width)
        guard pages > 0 else {
            size = .zero
            card = .zero
            return
        }
        var top: CGFloat = 0
        if pages > 1 {
            let pager = CGRect(x: 0, y: 0, width: width, height: M.pagerHeight)
            self.pager = pager
            next = CGRect(x: width - M.arrow, y: 0, width: M.arrow, height: M.arrow)
            previous = CGRect(x: width - 2 * M.arrow - M.arrowGap, y: 0, width: M.arrow, height: M.arrow)
            count = CGRect(x: M.countInset, y: 0, width: min(ceil(countWidth), max(0, width - 2 * M.arrow - M.arrowGap - M.countInset)), height: M.pagerHeight)
            top = M.pagerHeight + M.pagerGap
        }
        card = CGRect(x: 0, y: top, width: width, height: max(0, height))
        size = CGSize(width: width, height: card.maxY)
    }
}

/// One form's card in the tray, calm, in the composer's own surface and
/// with its corners (the view takes the composer's radius). Its top line
/// and its buttons stay put; what is between scrolls once the card would
/// be taller than `maxHeight`:
///
///     ┌───────────────────────────────────────────────────────┐
///     │ 18 [shield] Top label · Critical…              1:42 18 │ one line; the shield only Happy's security prompt's
///     │ ┌ scrolls ──────────────────────────────────────────┐ │
///     │ │  8 Title, every line                              │ │
///     │ │  4 Body, every line                               │ │ when it has one
///     │ │ 12 [secure field]                                 │ │ a secret's
///     │ │  8 Show changes                                   │ │ a handbook's
///     │ │ 12 the document's words and fields                │ │
///     │ └───────────────────────────────────────────────────┘ │
///     │  8 status: what it blocks, what time running out does  │
///     │ 12 the buttons                                         │
///     └ 14 ────────────────────────────────────────────────────┘
///
/// Text starts where the composer's does (`AgentInputInsets`). Every size
/// is measured by the view and given here; the scrolling frames are in the
/// scroll area's content, the rest in the card's bounds.
public struct FormCardLayout: Equatable, Sendable {
    public enum Metrics {
        /// In from the sides: where the composer's text starts.
        public static let padding: CGFloat = AgentInputInsets.mobile.textInset
        public static let paddingVertical: CGFloat = 14
        public static let glyph: CGFloat = 14
        public static let glyphGap: CGFloat = 5
        /// Between the label and the countdown.
        public static let trailingGap: CGFloat = 8
        public static let titleGap: CGFloat = 8
        public static let bodyGap: CGFloat = 4
        public static let blockGap: CGFloat = 12
        public static let linkGap: CGFloat = 8
        public static let secureHeight: CGFloat = 44
        public static let statusGap: CGFloat = 8
    }

    public struct Input: Equatable, Sendable {
        public var width: CGFloat
        public var labelHeight: CGFloat
        /// The shield before the label: Happy's own security prompt only.
        public var glyph: Bool
        /// The countdown (nil: none).
        public var countdown: CGSize?
        /// Measured at `textWidth`.
        public var title: CGFloat
        public var body: CGFloat?
        public var secure: Bool
        /// "Show changes", at its own size.
        public var link: CGSize?
        /// The document's words and fields at `textWidth`.
        public var document: CGFloat?
        public var status: CGFloat?
        /// The buttons at `textWidth`.
        public var actions: CGFloat?
        public var maxHeight: CGFloat

        public init(width: CGFloat, labelHeight: CGFloat, glyph: Bool = false, countdown: CGSize? = nil, title: CGFloat, body: CGFloat? = nil,
                    secure: Bool = false, link: CGSize? = nil, document: CGFloat? = nil, status: CGFloat? = nil, actions: CGFloat? = nil,
                    maxHeight: CGFloat = .greatestFiniteMagnitude) {
            self.width = width
            self.labelHeight = labelHeight
            self.glyph = glyph
            self.countdown = countdown
            self.title = title
            self.body = body
            self.secure = secure
            self.link = link
            self.document = document
            self.status = status
            self.actions = actions
            self.maxHeight = maxHeight
        }
    }

    public var size: CGSize
    public var glyph: CGRect?
    public var label: CGRect
    public var countdown: CGRect?
    /// The scrolling part, and its content's size.
    public var scroll: CGRect
    public var content: CGSize
    public var title: CGRect
    public var body: CGRect?
    public var secure: CGRect?
    public var link: CGRect?
    public var document: CGRect?
    public var status: CGRect?
    public var actions: CGRect?

    /// Whether the content is taller than the room it has.
    public var scrolls: Bool { content.height > scroll.height + 0.5 }

    /// Text and the document are this wide in a card `width` wide.
    public static func textWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding) }

    public init(_ input: Input) {
        typealias M = Metrics
        let width = max(0, input.width)
        let inner = Self.textWidth(width)
        let line = max(input.labelHeight, M.glyph)
        let mid = M.paddingVertical + line / 2
        var trailing = width - M.padding
        if let size = input.countdown {
            let frame = CGRect(x: trailing - size.width, y: (mid - size.height / 2).rounded(), width: size.width, height: size.height)
            countdown = frame
            trailing = frame.minX - M.trailingGap
        }
        var labelX = M.padding
        if input.glyph {
            let glyph = CGRect(x: M.padding, y: mid - M.glyph / 2, width: M.glyph, height: M.glyph)
            self.glyph = glyph
            labelX = glyph.maxX + M.glyphGap
        }
        label = CGRect(x: labelX, y: (mid - input.labelHeight / 2).rounded(), width: max(0, trailing - labelX), height: input.labelHeight)

        // The scrolling part, in its own content.
        var y = M.titleGap
        title = CGRect(x: M.padding, y: y, width: inner, height: input.title)
        y = title.maxY
        if let body = input.body {
            y += M.bodyGap
            self.body = CGRect(x: M.padding, y: y, width: inner, height: body)
            y += body
        }
        if input.secure {
            y += M.blockGap
            secure = CGRect(x: M.padding, y: y, width: inner, height: M.secureHeight)
            y += M.secureHeight
        }
        if let size = input.link {
            y += M.linkGap
            link = CGRect(x: M.padding, y: y, width: min(size.width, inner), height: size.height)
            y += size.height
        }
        if let document = input.document {
            y += M.blockGap
            self.document = CGRect(x: M.padding, y: y, width: inner, height: document)
            y += document
        }
        content = CGSize(width: width, height: y)

        // The pinned foot, measured from the scroll's end.
        var foot: CGFloat = 0
        if let status = input.status { foot += M.statusGap + status }
        if let actions = input.actions { foot += M.blockGap + actions }
        foot += M.paddingVertical
        let top = M.paddingVertical + line
        let room = max(0, input.maxHeight - top - foot)
        scroll = CGRect(x: 0, y: top, width: width, height: min(content.height, room))
        y = scroll.maxY
        if let status = input.status {
            y += M.statusGap
            self.status = CGRect(x: M.padding, y: y, width: inner, height: status)
            y += status
        }
        if let actions = input.actions {
            y += M.blockGap
            self.actions = CGRect(x: M.padding, y: y, width: inner, height: actions)
            y += actions
        }
        size = CGSize(width: width, height: y + M.paddingVertical)
    }
}
