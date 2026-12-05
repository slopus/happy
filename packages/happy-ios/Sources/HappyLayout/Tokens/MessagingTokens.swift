import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Messaging's sizes: a channel's "New messages" divider and an
/// unread badge on home's rows. Its messages are the chat's (`MessageLayout`).
public enum MessagingMetrics {
    /// From the screen's (readable column's) edge to the divider's rule.
    public static let side: CGFloat = 16

    /// The "New messages" divider: its height, and the gap each side of its words.
    public static let dividerHeight: CGFloat = 32
    public static let dividerGap: CGFloat = 8
    public static let dividerSize: CGFloat = 12

    /// An unread count on a row: a capsule this tall, at least as wide,
    /// its figures this far from its ends.
    public static let badgeHeight: CGFloat = 20
    public static let badgePadding: CGFloat = 6
}

extension Palette {
    /// Another person's bubble in a channel, beside the person's own (`userBubble`).
    public static let otherBubble = ColorToken("#f2f2f7", "#1c1c1e")
    /// "New messages" and its rule.
    public static let newMessages = ColorToken("#ff3b30", "#ff453a")
    /// An unread count's capsule: grey, or the accent when it mentions the person.
    public static let badgeFill = ColorToken("#8e8e93", "#636366")
    public static let badgeMentionFill = ColorToken("#ff3b30", "#ff453a")
    public static let badgeText = ColorToken("#ffffff", "#ffffff")
}
