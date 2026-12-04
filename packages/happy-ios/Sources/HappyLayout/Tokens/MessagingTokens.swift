import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Messaging's sizes: a transcript's rows (`MessageRowLayout`), its
/// "New messages" divider, an unread badge on home's rows and the channel
/// screen's composer (`ChannelScreenLayout`).
public enum MessagingMetrics {
    public static let attachmentGap: CGFloat = 6
    /// From the screen's (readable column's) edge to a row's content.
    public static let side: CGFloat = 16
    public static let avatar: CGFloat = 36
    public static let avatarRadius: CGFloat = 10
    public static let avatarGap: CGFloat = 10
    /// Above a group's first row, and above a row that continues one.
    public static let groupTop: CGFloat = 12
    public static let continuedTop: CGFloat = 2
    public static let bottom: CGFloat = 2
    /// Between the name's line and the text.
    public static let headerGap: CGFloat = 2
    /// Between the name and the time after it.
    public static let timeGap: CGFloat = 6
    /// Between the text and the line under it (sending, failed).
    public static let statusGap: CGFloat = 2
    /// How far the person's own messages' tint reaches past their content.
    public static let ownInsetX: CGFloat = 8
    public static let ownInsetY: CGFloat = 4
    public static let ownRadius: CGFloat = 12
    public static let nameSize: CGFloat = 15
    public static let timeSize: CGFloat = 12
    public static let textSize: CGFloat = 16
    public static let statusSize: CGFloat = 12

    /// The "New messages" divider: its height, and the gap each side of its words.
    public static let dividerHeight: CGFloat = 32
    public static let dividerGap: CGFloat = 8
    public static let dividerSize: CGFloat = 12

    /// An unread count on a row: a capsule this tall, at least as wide,
    /// its figures this far from its ends.
    public static let badgeHeight: CGFloat = 20
    public static let badgePadding: CGFloat = 6

    /// The composer card's margins from the screen's sides and from the
    /// keyboard or the safe area's foot.
    public static let composerSide: CGFloat = 8
    public static let composerBottom: CGFloat = 8
    /// Between the transcript's last row and the composer.
    public static let composerGap: CGFloat = 8
}

extension Palette {
    /// The person's own messages' tint.
    public static let messageOwn = ColorToken(light: RGBA(red: 0, green: 0.478, blue: 1, alpha: 0.08), dark: RGBA(red: 0.039, green: 0.518, blue: 1, alpha: 0.16))
    /// A mention of someone else, and of the reader, which is stronger.
    public static let mentionInk = ColorToken("#007aff", "#0a84ff")
    public static let mentionFill = ColorToken(light: RGBA(red: 0, green: 0.478, blue: 1, alpha: 0.10), dark: RGBA(red: 0.039, green: 0.518, blue: 1, alpha: 0.18))
    public static let mentionMeInk = ColorToken("#a05a00", "#ffd60a")
    public static let mentionMeFill = ColorToken(light: RGBA(red: 1, green: 0.8, blue: 0, alpha: 0.32), dark: RGBA(red: 1, green: 0.84, blue: 0.04, alpha: 0.22))
    /// "New messages" and its rule.
    public static let newMessages = ColorToken("#ff3b30", "#ff453a")
    /// An unread count's capsule: grey, or the accent when it mentions the person.
    public static let badgeFill = ColorToken("#8e8e93", "#636366")
    public static let badgeMentionFill = ColorToken("#ff3b30", "#ff453a")
    public static let badgeText = ColorToken("#ffffff", "#ffffff")
}
