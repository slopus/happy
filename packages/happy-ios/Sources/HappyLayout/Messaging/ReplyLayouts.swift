import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The quote of the message a channel's message answers, inside its bubble
/// over its words: a bar at its start, the original's picture small beside
/// it where it has one, who wrote it over its words, each on one line.
///
///     ┌───────────────────────────┐
///     │| ▣ Olga Petrova           │  3 over and under
///     │| ▣ Is the build out yet?  │
///     └───────────────────────────┘
///
/// Without an author (the original isn't held) it is its words alone.
public struct ReplyQuoteLayout: Equatable, Sendable {
    public struct Content {
        public var author: Measurable?
        public var words: Measurable
        public var showsThumbnail: Bool

        public init(author: Measurable?, words: Measurable, showsThumbnail: Bool = false) {
            self.author = author
            self.words = words
            self.showsThumbnail = showsThumbnail
        }
    }

    public var box: CGRect
    public var bar: CGRect
    /// A square as tall as the lines beside it.
    public var thumbnail: CGRect?
    public var author: CGRect?
    public var words: CGRect

    /// The quote at `origin`, `width` wide.
    public init(_ content: Content, origin: CGPoint, width: CGFloat) {
        typealias M = MessagingMetrics
        let width = max(0, width)
        // One line each, so their heights don't follow the width.
        let lines = (content.author?.height(fitting: width) ?? 0) + content.words.height(fitting: width)
        box = CGRect(x: origin.x, y: origin.y, width: width, height: lines + 2 * M.quoteVertical)
        bar = CGRect(x: box.minX, y: box.minY, width: M.quoteBar, height: box.height)
        var x = bar.maxX + M.quoteInset
        if content.showsThumbnail {
            let square = CGRect(x: x, y: box.minY + M.quoteVertical, width: lines, height: lines)
            thumbnail = square
            x = square.maxX + M.quoteThumbnailGap
        } else {
            thumbnail = nil
        }
        let room = max(0, box.maxX - M.quoteTrailing - x)
        var y = box.minY + M.quoteVertical
        if let author = content.author?.size(fitting: room) {
            self.author = CGRect(x: x, y: y, width: author.width, height: author.height)
            y += author.height
        } else {
            author = nil
        }
        let size = content.words.size(fitting: room)
        words = CGRect(x: x, y: y, width: size.width, height: size.height)
    }

    /// As wide as its widest line needs, no wider than `available`.
    public static func width(_ content: Content, available: CGFloat) -> CGFloat {
        let laid = ReplyQuoteLayout(content, origin: .zero, width: available)
        return min(available, (max(laid.author?.maxX ?? 0, laid.words.maxX) + MessagingMetrics.quoteTrailing).rounded(.up))
    }

    public func offsetBy(dx: CGFloat, dy: CGFloat) -> ReplyQuoteLayout {
        var moved = self
        moved.box = box.offsetBy(dx: dx, dy: dy)
        moved.bar = bar.offsetBy(dx: dx, dy: dy)
        moved.thumbnail = thumbnail?.offsetBy(dx: dx, dy: dy)
        moved.author = author?.offsetBy(dx: dx, dy: dy)
        moved.words = words.offsetBy(dx: dx, dy: dy)
        return moved
    }
}

/// What leads a channel's message inside its bubble, under its author's
/// name where the bubble has one: the line saying where a forwarded
/// message came from, and the quote of the message it answers.
public struct MessageLead {
    public var forwarded: Measurable?
    public var quote: ReplyQuoteLayout.Content?

    /// Nil with neither, so a message without them is laid out as ever.
    public init?(forwarded: Measurable?, quote: ReplyQuoteLayout.Content?) {
        guard forwarded != nil || quote != nil else { return nil }
        self.forwarded = forwarded
        self.quote = quote
    }

    /// The name and the lead at the top of a bubble, from the bubble's top
    /// and its padding's left.
    struct Head {
        var name: CGRect?
        var forwarded: CGRect?
        var quote: ReplyQuoteLayout?
        /// Where the last of them ends, and where what follows starts.
        var foot: CGFloat
        var next: CGFloat

        /// `width`: what the bubble's inside gives them; `padTop` the room
        /// over what a bubble with none of them starts with.
        init(name: Measurable?, lead: MessageLead?, width: CGFloat, padTop: CGFloat, nameTop: CGFloat, nameGap: CGFloat) {
            typealias M = MessagingMetrics
            foot = padTop
            next = padTop
            var y = nameTop
            if let size = name?.size(fitting: width) {
                self.name = CGRect(x: 0, y: y, width: size.width, height: size.height)
                y += size.height
            }
            if let size = lead?.forwarded?.size(fitting: width) {
                forwarded = CGRect(x: 0, y: y, width: size.width, height: size.height)
                y += size.height
            }
            if y > nameTop {
                foot = y
                next = y + nameGap
            }
            if let content = lead?.quote {
                let quote = ReplyQuoteLayout(content, origin: CGPoint(x: 0, y: y > nameTop ? next : padTop + M.quoteVertical), width: width)
                self.quote = quote
                foot = quote.box.maxY
                next = foot + M.quoteGap
            }
        }

        /// How wide they are at `available`, the widest of them.
        static func width(name: Measurable?, lead: MessageLead?, available: CGFloat) -> CGFloat {
            max(name?.size(fitting: available).width ?? 0, lead?.forwarded?.size(fitting: available).width ?? 0,
                lead?.quote.map { ReplyQuoteLayout.width($0, available: available) } ?? 0)
        }

        mutating func offset(dx: CGFloat, dy: CGFloat) {
            name = name?.offsetBy(dx: dx, dy: dy)
            forwarded = forwarded?.offsetBy(dx: dx, dy: dy)
            quote = quote?.offsetBy(dx: dx, dy: dy)
        }
    }
}

/// The composer's bar while the person answers a message: over the
/// composer's card and exactly as wide, a bar at its start, the message's
/// picture small where it has one, "Replying to Olga" over one line of the
/// message, and a close button at its end.
///
///     ( | ▣ Replying to Olga            ✕ )   48, taller at a larger text size
///     ( | ▣ Is the build out yet?         )
///       6 to the composer's card
public struct ComposerReplyLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 48
        public static let radius: CGFloat = 20
        /// Between the bar and the composer's card.
        public static let gap: CGFloat = 6
        public static let padding: CGFloat = 16
        public static let vertical: CGFloat = 6
        public static let accentWidth: CGFloat = 3
        public static let accentGap: CGFloat = 9
        public static let thumbnailGap: CGFloat = 8
        public static let close: CGFloat = 44
        public static let closeInset: CGFloat = 4
    }

    public var size: CGSize
    public var accent: CGRect
    public var thumbnail: CGRect?
    public var title: CGRect
    public var words: CGRect
    public var close: CGRect

    /// What the bar takes over the card: itself and the gap under it.
    public var room: CGFloat { size.height + Metrics.gap }

    public init(width: CGFloat, title: Measurable, words: Measurable, showsThumbnail: Bool) {
        typealias M = Metrics
        let width = max(0, width)
        let heights = (title.height(fitting: width), words.height(fitting: width))
        let lines = heights.0 + heights.1
        let height = max(M.height, (lines + 2 * M.vertical).rounded(.up))
        size = CGSize(width: width, height: height)
        let top = ((height - lines) / 2).rounded(.down)
        accent = CGRect(x: M.padding, y: top, width: M.accentWidth, height: lines)
        close = CGRect(x: width - M.closeInset - M.close, y: (height - M.close) / 2, width: M.close, height: M.close)
        var x = accent.maxX + M.accentGap
        if showsThumbnail {
            let square = CGRect(x: x, y: top, width: lines, height: lines)
            thumbnail = square
            x = square.maxX + M.thumbnailGap
        } else {
            thumbnail = nil
        }
        let room = max(0, close.minX - x)
        self.title = CGRect(x: x, y: top, width: room, height: heights.0)
        self.words = CGRect(x: x, y: top + heights.0, width: room, height: heights.1)
    }

    /// Where the bar and the card under it go in `both`, what the screen
    /// gave the two of them.
    public static func split(_ both: CGRect, room: CGFloat) -> (bar: CGRect, card: CGRect) {
        let room = min(max(0, room), both.height)
        return (CGRect(x: both.minX, y: both.minY, width: both.width, height: max(0, room - Metrics.gap)),
                CGRect(x: both.minX, y: both.minY + room, width: both.width, height: both.height - room))
    }
}

/// Swipe back and the chat pager both use physical directions, also in RTL.
public struct ReplyDrag {
    public enum Direction { case pending, reply, yield }
    public static func direction(dx: CGFloat, dy: CGFloat) -> Direction {
        if max(abs(dx), abs(dy)) <= 2 { return .pending }
        return -dx > 2 * abs(dy) ? .reply : .yield
    }

    public let threshold: CGFloat
    public private(set) var distance: CGFloat = 0
    public private(set) var ticked = false
    public var progress: CGFloat { min(1, distance / threshold) }
    public init(own: Bool) { threshold = own ? 60 : 45 }

    /// Return true only on the first crossing, even if the finger backs up.
    public mutating func update(left: CGFloat) -> Bool {
        let excess = max(0, left - threshold)
        distance = min(180, max(0, min(threshold, left)) + excess * 0.35)
        guard left >= threshold, !ticked else { return false }
        ticked = true
        return true
    }

    public func answers(cancelled: Bool, sameMessage: Bool) -> Bool {
        !cancelled && sameMessage && distance >= threshold
    }
}
