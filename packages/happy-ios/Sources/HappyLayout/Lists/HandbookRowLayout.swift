import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// One page in the Handbook's sections, a row of a hairline card
// (`CardRowLayout`'s column, padding and hairline):
//
//     |16| title ……………………………………………………………… |16|
//          description, up to two lines ……………………………
//          [ Always in context ] [ Security document ]

public enum HandbookRowMetrics {
    /// A badge's words, its padding, its height, the gap between two and above them.
    public static let badgeSize: CGFloat = 11
    public static let badgePadding: CGFloat = 7
    public static let badgeHeight: CGFloat = 20
    public static let badgeGap: CGFloat = 6
    public static let badgesTop: CGFloat = 6
    public static let descriptionLines = 2
}

public struct HandbookRowLayout: Equatable, Sendable {
    public var size: CGSize
    /// The row's part of its card.
    public var card: CGRect
    public var title: CGRect
    public var description: CGRect?
    /// Each badge's pill and its words, centred in it.
    public var badges: [CGRect]
    public var badgeTexts: [CGRect]
    public var separator: CGRect?

    /// `badges` are the badges' words' sizes; they follow one another under
    /// the text, onto another line where one doesn't fit.
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, place: CardPlace, title: Measurable,
                description: Measurable?, badges: [CGSize], hairline: CGFloat, scale: CGFloat = 1) {
        typealias M = CardListMetrics
        typealias H = HandbookRowMetrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let column = CardColumn(width: width, maxWidth: maxWidth)
        let left = column.x + M.inset
        let right = column.maxX - M.inset
        let titleSize = title.size(fitting: max(0, right - left))
        let descriptionSize = description?.size(fitting: max(0, right - left))
        // The badges, in lines as wide as the text.
        var pills: [CGRect] = []
        var x = left, line = 0
        for words in badges {
            let pillWidth = min(right - left, words.width + 2 * H.badgePadding)
            if x > left, x + pillWidth > right { x = left; line += 1 }
            pills.append(CGRect(x: x, y: CGFloat(line) * (H.badgeHeight + H.badgeGap), width: pillWidth, height: H.badgeHeight))
            x += pillWidth + H.badgeGap
        }
        let badgesHeight = pills.isEmpty ? 0 : CGFloat(line + 1) * H.badgeHeight + CGFloat(line) * H.badgeGap
        let textHeight = titleSize.height + (descriptionSize.map { M.lineGap + $0.height } ?? 0) + (pills.isEmpty ? 0 : H.badgesTop + badgesHeight)
        let height = max(M.plainRow, pixel(textHeight + 2 * M.padding))
        let top = pixel((height - textHeight) / 2)
        size = CGSize(width: max(0, width), height: height)
        card = CGRect(x: column.x, y: 0, width: column.width, height: height)
        self.title = CGRect(x: left, y: top, width: max(0, right - left), height: titleSize.height)
        var y = top + titleSize.height
        if let descriptionSize {
            self.description = CGRect(x: left, y: y + M.lineGap, width: max(0, right - left), height: descriptionSize.height)
            y += M.lineGap + descriptionSize.height
        } else {
            self.description = nil
        }
        let badgesTop = y + H.badgesTop
        self.badges = pills.map { $0.offsetBy(dx: 0, dy: badgesTop) }
        badgeTexts = zip(self.badges, badges).map { pill, words in
            CGRect(x: pill.minX + H.badgePadding, y: pixel(pill.midY - words.height / 2), width: max(0, pill.width - 2 * H.badgePadding), height: words.height)
        }
        separator = place.last ? nil : CGRect(x: left, y: height - hairline, width: max(0, column.maxX - left), height: hairline)
    }
}
