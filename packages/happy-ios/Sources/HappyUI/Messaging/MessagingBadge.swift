#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A channel's or DM's unread count on home's row: white figures on a
/// grey capsule, red when one of them mentions the person; "99+" past 99
/// (`MessagingRules.countText`). Laid out by `MessagingBadgeLayout`.
enum MessagingBadge {
    nonisolated static var font: UIFont { Fonts.ui(.semiBold, size: 12) }

    /// What a capsule says: the count, or "@" and the mentions.
    nonisolated static func words(_ badge: MessagingRules.Badge) -> String? {
        switch badge {
        case .count(let count, _): MessagingRules.countText(count)
        case .mentions(let count): "@" + MessagingRules.countText(count)
        case .none, .dot: nil
        }
    }

    nonisolated static func text(_ words: String) -> NSAttributedString {
        NSAttributedString(string: words, attributes: [.font: font, .foregroundColor: UIColor(Palette.badgeText)])
    }

    nonisolated static func textSize(_ words: String) -> CGSize {
        let size = text(words).size()
        return CGSize(width: size.width.rounded(.up), height: size.height.rounded(.up))
    }

    /// The lane a row's badge takes at its end; 0 for none.
    nonisolated static func laneWidth(_ badge: MessagingRules.Badge) -> CGFloat {
        guard let words = words(badge) else { return 0 }
        return MessagingBadgeLayout.width(text: textSize(words))
    }

    /// Draws `badge` in `lane`, in the current context.
    nonisolated static func draw(_ badge: MessagingRules.Badge, in lane: CGRect, scale: CGFloat) {
        guard let words = words(badge) else { return }
        let mentions = switch badge {
        case .count(_, let mentions): mentions
        default: true
        }
        let text = text(words)
        let layout = MessagingBadgeLayout(text: textSize(words), lane: lane, scale: scale)
        UIColor(mentions ? Palette.badgeMentionFill : Palette.badgeFill).setFill()
        UIBezierPath(roundedRect: layout.capsule, cornerRadius: layout.capsule.height / 2).fill()
        text.draw(in: layout.text)
    }

    /// What VoiceOver says of it.
    nonisolated static func spoken(_ badge: MessagingRules.Badge) -> String? {
        switch badge {
        case .none: nil
        case .dot: Strings.Messaging.markedUnread
        case .count(let count, let mentions): Strings.Messaging.unreadCount(count, mentions: mentions)
        case .mentions(let count): Strings.Messaging.mentionCount(count)
        }
    }
}

extension UIImage {
    /// A public channel's "#", in the app's face, as a template image the
    /// size of a glyph.
    static func hashGlyph(size: CGFloat) -> UIImage {
        let key = "\(size)" as NSString
        if let cached = hashGlyphs.object(forKey: key) { return cached }
        let text = NSAttributedString(string: "#", attributes: [.font: Fonts.ui(.semiBold, size: size), .foregroundColor: UIColor.black])
        let measured = text.size()
        let box = CGSize(width: size, height: size)
        let image = UIGraphicsImageRenderer(size: box).image { _ in
            text.draw(at: CGPoint(x: (box.width - measured.width) / 2, y: (box.height - measured.height) / 2))
        }.withRenderingMode(.alwaysTemplate)
        hashGlyphs.setObject(image, forKey: key)
        return image
    }

    /// A folder's emoji (§1.11) as its mark, in its own colours, centred
    /// on a `size`-point square.
    static func emoji(_ value: String, size: CGFloat) -> UIImage {
        let key = "\(size)|\(value)" as NSString
        if let cached = emojiMarks.object(forKey: key) { return cached }
        let text = NSAttributedString(string: value, attributes: [.font: UIFont.systemFont(ofSize: size * 0.82)])
        let measured = text.size()
        let box = CGSize(width: size, height: size)
        let image = UIGraphicsImageRenderer(size: box).image { _ in
            text.draw(at: CGPoint(x: (box.width - measured.width) / 2, y: (box.height - measured.height) / 2))
        }.withRenderingMode(.alwaysOriginal)
        emojiMarks.setObject(image, forKey: key)
        return image
    }
}

private nonisolated(unsafe) let hashGlyphs = NSCache<NSString, UIImage>()
private nonisolated(unsafe) let emojiMarks = NSCache<NSString, UIImage>()
#endif
