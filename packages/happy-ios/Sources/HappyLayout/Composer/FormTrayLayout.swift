import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The forms waiting on the person, one at a time, in a tray on the
/// composer's card (GenUI Forms). With more than one, a quiet pager above
/// the card says which and moves between them:
///
///     "2 of 4"                                     [‹] [›]   28, only for 2 or more
///     4
///     ┌ the form's card ─────────────────────────────────┐
///     └──────────────────────────────────────────────────┘
///                                                            8 to the composer's card
///
/// The card scrolls inside `maxHeight`. Frames are in the tray's bounds;
/// the card's in the scroll area's content.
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
    }

    public var size: CGSize
    public var pager: CGRect?
    public var count: CGRect?
    public var previous: CGRect?
    public var next: CGRect?
    public var scroll: CGRect
    public var card: CGRect

    /// `card` is the shown form's height at `width`; `pages` how many wait.
    public init(width: CGFloat, card height: CGFloat, pages: Int, countWidth: CGFloat = 0, maxHeight: CGFloat) {
        typealias M = Metrics
        let width = max(0, width)
        guard pages > 0 else {
            size = .zero
            scroll = .zero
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
        card = CGRect(x: 0, y: 0, width: width, height: height)
        scroll = CGRect(x: 0, y: top, width: width, height: min(height, max(0, maxHeight - top)))
        size = CGSize(width: width, height: scroll.maxY)
    }
}

/// One form's card in the tray, calm and in the composer's own surface:
///
///     ┌───────────────────────────────────────────────── r 20 ┐
///     │ 14 [i] Top label · Critical…        Happy   1:42   14 │ one line
///     │  8 Title, every line                                  │
///     │  4 Body, every line                                   │ when it has one
///     │ 12 [secure field]                                     │ a secret's
///     │  8 Show changes                                       │ a handbook's
///     │ 12 the document: its fields, then its buttons         │
///     │  8 status: what it blocks, what time running out does │
///     └ 14 ───────────────────────────────────────────────────┘
///
/// Every size is measured by the view and given here; frames are in the
/// card's bounds.
public struct FormCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let radius: CGFloat = 20
        public static let padding: CGFloat = 14
        public static let glyph: CGFloat = 14
        public static let glyphGap: CGFloat = 5
        /// Between the trailing words of the top line.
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
        /// The quiet "Happy" or "Agent", and the countdown (nil: none).
        public var origin: CGSize
        public var countdown: CGSize?
        /// Measured at `textWidth`.
        public var title: CGFloat
        public var body: CGFloat?
        public var secure: Bool
        /// "Show changes", at its own size.
        public var link: CGSize?
        /// The document's height (or the buttons') at `textWidth`.
        public var document: CGFloat?
        public var status: CGFloat?

        public init(width: CGFloat, labelHeight: CGFloat, origin: CGSize, countdown: CGSize? = nil, title: CGFloat, body: CGFloat? = nil,
                    secure: Bool = false, link: CGSize? = nil, document: CGFloat? = nil, status: CGFloat? = nil) {
            self.width = width
            self.labelHeight = labelHeight
            self.origin = origin
            self.countdown = countdown
            self.title = title
            self.body = body
            self.secure = secure
            self.link = link
            self.document = document
            self.status = status
        }
    }

    public var size: CGSize
    public var glyph: CGRect
    public var label: CGRect
    public var origin: CGRect
    public var countdown: CGRect?
    public var title: CGRect
    public var body: CGRect?
    public var secure: CGRect?
    public var link: CGRect?
    public var document: CGRect?
    public var status: CGRect?

    /// Text and the document are this wide in a card `width` wide.
    public static func textWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding) }

    public init(_ input: Input) {
        typealias M = Metrics
        let width = max(0, input.width)
        let inner = Self.textWidth(width)
        let line = max(input.labelHeight, M.glyph)
        let mid = M.padding + line / 2
        let centred: (CGSize, CGFloat) -> CGRect = { size, maxX in
            CGRect(x: maxX - size.width, y: (mid - size.height / 2).rounded(), width: size.width, height: size.height)
        }
        var trailing = width - M.padding
        if let size = input.countdown {
            let frame = centred(size, trailing)
            countdown = frame
            trailing = frame.minX - M.trailingGap
        }
        origin = centred(input.origin, trailing)
        trailing = origin.minX - M.trailingGap
        glyph = CGRect(x: M.padding, y: mid - M.glyph / 2, width: M.glyph, height: M.glyph)
        let labelX = glyph.maxX + M.glyphGap
        label = CGRect(x: labelX, y: (mid - input.labelHeight / 2).rounded(), width: max(0, trailing - labelX), height: input.labelHeight)

        var y = M.padding + line + M.titleGap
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
        if let status = input.status {
            y += M.statusGap
            self.status = CGRect(x: M.padding, y: y, width: inner, height: status)
            y += status
        }
        size = CGSize(width: width, height: y + M.padding)
    }
}
