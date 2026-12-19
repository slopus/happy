import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A web link's preview inside a person's bubble, under their words, as
/// Telegram draws one: a block faintly in the bubble's ink with a bar down
/// its leading edge, not a card of its own; desktop's
/// `linkPreviewCardLayout` sizes what is in it: the site's name, the page's title
/// (two lines at most) and a few words of it (three), and its picture
/// across the card under them, or a small square of it beside them when it
/// is small or square. A link straight to a picture is the picture alone; a
/// recording's page is its poster with a play badge. Every box follows
/// from the preview and the width alone, so the row is as tall from the
/// card's first frame as it stays: nothing moves when its picture lands.
public struct LinkPreviewCardLayout: Equatable, Sendable {
    public enum Style: Equatable, Sendable {
        /// A picture link: the picture is the card.
        case image
        /// The words, then the picture across the card.
        case large
        /// The words beside a small square picture.
        case compact
        /// A page with no picture.
        case text
    }

    /// What the card is drawn from, measured. The site's name is one line,
    /// `siteHeight` tall.
    public struct Content {
        public var kind: Kind
        /// The picture's pixel size.
        public var image: CGSize?
        /// Each already cut to its most lines.
        public var title: Measurable?
        public var description: Measurable?

        public enum Kind: Equatable, Sendable { case page, image, video }

        public init(kind: Kind, image: CGSize?, title: Measurable?, description: Measurable?) {
            self.kind = kind
            self.image = image
            self.title = title
            self.description = description
        }
    }

    public static let radius: CGFloat = 4
    /// The room between the words and it, and between it and the time under it.
    public static let above: CGFloat = 10
    public static let below: CGFloat = 6
    /// The bar down its leading edge, and the room after it.
    public static let bar: CGFloat = 3
    public static let barGap: CGFloat = 8
    public static let padding: CGFloat = 8
    public static let imageRadius: CGFloat = 4
    public static let imageGap: CGFloat = 8
    public static let imageMaxHeight: CGFloat = 320
    public static let imageMinWidth: CGFloat = 64
    public static let thumb: CGFloat = 64
    public static let thumbGap: CGFloat = 12
    public static let textGap: CGFloat = 2
    public static let siteHeight: CGFloat = 18
    public static let play: CGFloat = 44
    /// A page's picture spans the card when it is at least this wide and
    /// this much wider than tall.
    public static let largeMinWidth: CGFloat = 400
    public static let largeMinAspect: CGFloat = 1.2

    public var style: Style
    /// The card, its origin where it was placed.
    public var frame: CGRect
    /// The bar down its leading edge; none on a picture link.
    public var bar: CGRect?
    public var site: CGRect?
    public var title: CGRect?
    public var description: CGRect?
    public var image: CGRect?
    /// A recording's badge over its poster.
    public var play: CGRect?

    /// The card for `content`, at most `width` wide, from `origin`; a picture
    /// link's no wider than its picture.
    public init(content: Content, width: CGFloat, origin: CGPoint = .zero) {
        typealias C = LinkPreviewCardLayout
        let width = max(0, width.rounded(.down))
        if content.kind == .image, let picture = content.image, picture.width > 0, picture.height > 0 {
            var w = min(width, max(C.imageMinWidth, picture.width.rounded()))
            var h = (w * picture.height / picture.width).rounded()
            if h > C.imageMaxHeight {
                h = C.imageMaxHeight
                w = min(width, max(C.imageMinWidth, (C.imageMaxHeight * picture.width / picture.height).rounded()))
            }
            let frame = CGRect(x: origin.x, y: origin.y, width: w, height: h)
            self.init(style: .image, frame: frame, image: frame)
            return
        }
        let inner = max(0, width - C.bar - C.barGap - C.padding)
        let picture = content.image.flatMap { $0.width > 0 && $0.height > 0 ? $0 : nil }
        let large = picture.map { content.kind == .video || ($0.width >= C.largeMinWidth && $0.width / $0.height >= C.largeMinAspect) } ?? false
        let compact = picture != nil && !large
        let measure = compact ? max(0, inner - C.thumb - C.thumbGap) : inner
        let x = origin.x + C.bar + C.barGap
        var y = origin.y + C.padding
        let site = CGRect(x: x, y: y, width: measure, height: C.siteHeight)
        y = site.maxY
        var title: CGRect?
        if let words = content.title {
            let size = words.size(fitting: measure)
            if size.height > 0 {
                title = CGRect(x: x, y: y + C.textGap, width: measure, height: size.height.rounded(.up))
                y = title!.maxY
            }
        }
        var description: CGRect?
        if let words = content.description {
            let size = words.size(fitting: measure)
            if size.height > 0 {
                description = CGRect(x: x, y: y + C.textGap, width: measure, height: size.height.rounded(.up))
                y = description!.maxY
            }
        }
        let text = y - origin.y - C.padding
        if large, let picture {
            let height = min(C.imageMaxHeight, (inner * picture.height / picture.width).rounded())
            let image = CGRect(x: x, y: y + C.imageGap, width: inner, height: height)
            let play = content.kind == .video
                ? CGRect(x: image.midX - C.play / 2, y: image.midY - C.play / 2, width: C.play, height: C.play) : nil
            let frame = CGRect(x: origin.x, y: origin.y, width: width, height: image.maxY + C.padding - origin.y)
            self.init(style: .large, frame: frame, bar: Self.bar(frame), site: site, title: title, description: description, image: image, play: play)
            return
        }
        let height = 2 * C.padding + (compact ? max(text, C.thumb) : text)
        let image = compact ? CGRect(x: origin.x + width - C.padding - C.thumb, y: origin.y + C.padding, width: C.thumb, height: C.thumb) : nil
        let frame = CGRect(x: origin.x, y: origin.y, width: width, height: height)
        self.init(style: compact ? .compact : .text, frame: frame, bar: Self.bar(frame), site: site, title: title, description: description, image: image)
    }

    private static func bar(_ frame: CGRect) -> CGRect {
        CGRect(x: frame.minX, y: frame.minY, width: bar, height: frame.height)
    }

    init(style: Style, frame: CGRect, bar: CGRect? = nil, site: CGRect? = nil, title: CGRect? = nil, description: CGRect? = nil, image: CGRect? = nil, play: CGRect? = nil) {
        self.style = style
        self.frame = frame
        self.bar = bar
        self.site = site
        self.title = title
        self.description = description
        self.image = image
        self.play = play
    }

    /// The same card moved by `dx`, `dy`.
    public func offsetBy(dx: CGFloat, dy: CGFloat) -> LinkPreviewCardLayout {
        LinkPreviewCardLayout(style: style, frame: frame.offsetBy(dx: dx, dy: dy), bar: bar?.offsetBy(dx: dx, dy: dy), site: site?.offsetBy(dx: dx, dy: dy),
                              title: title?.offsetBy(dx: dx, dy: dy), description: description?.offsetBy(dx: dx, dy: dy),
                              image: image?.offsetBy(dx: dx, dy: dy), play: play?.offsetBy(dx: dx, dy: dy))
    }
}
