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
#endif
