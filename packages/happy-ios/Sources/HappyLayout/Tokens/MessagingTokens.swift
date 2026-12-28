import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Messaging's sizes: a channel's day and "Unread messages" pills
/// and an unread badge on home's rows. Its messages are the chat's
/// (`MessageLayout`).
public enum MessagingMetrics {
    /// A pill between a channel's days, or over the first message the
    /// reader hadn't read, as desktop's: a 48 row, the pill 24 tall in its
    /// middle, its 12-point words 10 from its ends. Its row and a message's
    /// half of the gap between runs make 16 either side of the pill.
    public static let separatorRow: CGFloat = 48
    public static let pillHeight: CGFloat = 24
    public static let pillPadding: CGFloat = 10
    public static let pillTextSize: CGFloat = 12
    /// A service line's words ("Ann Lee joined the server."): italic 13,
    /// at least 24 in from the column's sides, 8 over and under them, so
    /// with a message's half of the gap between runs 12 apart from a bubble.
    public static let serviceTextSize: CGFloat = 13
    public static let serviceInset: CGFloat = 24
    public static let serviceVertical: CGFloat = 8
    /// The day pill held at the top while its day scrolls: this far under
    /// the header, and pushed up by the next day's when it comes this close.
    public static let stickyTop: CGFloat = 8
    public static let stickyGap: CGFloat = 8

    /// An unread count on a row: a capsule this tall, at least as wide,
    /// its figures this far from its ends.
    public static let badgeHeight: CGFloat = 20
    public static let badgePadding: CGFloat = 6

    /// The quote of what a message answers (`ReplyQuoteLayout`): lines of
    /// 13 behind a 2-wide bar, 8 after it, 3 over and under them, 6 over
    /// what follows, its picture 8 before them. In Happy's message
    /// (`AgentReplyLayout`) the time is on a line of its own, 4 under the rest.
    public static let quoteBar: CGFloat = 2
    public static let quoteInset: CGFloat = 8
    public static let quoteVertical: CGFloat = 3
    public static let quoteGap: CGFloat = 6
    public static let quoteTextSize: CGFloat = 13
    public static let quoteThumbnailGap: CGFloat = 8
    public static let quoteThumbnailRadius: CGFloat = 4
    public static let quoteTrailing: CGFloat = 8
    public static let quoteRadius: CGFloat = 4
    public static let agentTimeGap: CGFloat = 4
}

extension ChatTextStyles {
    /// Another person's name inside their bubble in a channel.
    public static let personName = ChatTextStyle(.figtree(.semibold), size: 13, lineHeight: 18)
    /// "for Olga" after Happy's name on its message.
    public static let agentOwner = ChatTextStyle(.figtree(.regular), size: 13, lineHeight: 18)
    /// The words of the message quoted, and where a forwarded one came from.
    public static let replyQuote = ChatTextStyle(.figtree(.regular), size: 13, lineHeight: 18)
}

extension Palette {
    /// A channel's or DM's transcript has a wallpaper, since everything on
    /// it is a bubble: line doodles (`channelDoodle`) on a ground of its
    /// own, the values desktop and Android use. The header's and the
    /// composer's edges fade into the ground. An agent's conversation
    /// keeps the page's plain `surface`.
    public static let channelGround = ColorToken("#eef0f3", "#181818", role: .channelBackground)
    public static let channelDoodle = ColorToken("#dce0e8", "#272727")
    /// The wallpaper's tile is this many points square.
    public static let channelTile: CGFloat = 320
    /// Another person's bubble there: neutral, white in light and grey in dark.
    public static let otherBubble = ColorToken("#ffffff", "#2c2c2e", role: .incomingMessageBackground)
    /// An agent's there, the same unless a theme tells them apart.
    public static let agentBubble = ColorToken("#ffffff", "#2c2c2e", role: .agentMessageBackground)
    /// A table's header and lines on a card of its own, a bubble's ground.
    public static let tableHead = ColorToken("#f8f8f8", "#363639", role: .surfaceHigh)
    public static let tableLine = ColorToken("#eaeaea", "#434347", role: .divider)
    /// The agent's work in its chat (`QuietBubbleLayout`: tool calls, a
    /// fold control, thinking): sunk into the wallpaper, flat and outlined
    /// where its words' bubble is raised off it, in a quieter ink.
    public static let quietBubble = ColorToken("#e6eaf0", "#1f1f21", role: .surfaceHigh)
    public static let quietBubbleEdge = ColorToken("#d3d9e2", "#343437", role: .divider)
    public static let quietBubbleInk = ColorToken("#666b75", "#a1a1a8", role: .textSecondary)
    /// The reader's own bubble in a channel or DM, filled so it reads
    /// apart from everyone else's grey: the blue desktop and Android fill
    /// theirs with, the same in light and dark, its words white on it and
    /// its time and marks white at three quarters. A theme recolours the
    /// bubble and its words together.
    public static let ownBubble = ColorToken("#006ee6", role: .userMessageBackground)
    public static let ownBubbleInk = ColorToken("#ffffff", role: .userMessageText)
    public static let ownBubbleQuiet = ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.75), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.75), role: .userMessageText, opacity: 0.75)
    /// A web link's card inside a bubble (`LinkPreviewCardLayout`): the
    /// bubble's ink faintly over it, as desktop mixes its text colour in.
    public static let ownLinkCard = ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.16), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.16), role: .userMessageText, opacity: 0.16)
    public static let otherLinkCard = ColorToken(light: RGBA(red: 0.0, green: 0.43, blue: 0.9, alpha: 0.08), dark: RGBA(red: 0.24, green: 0.53, blue: 0.97, alpha: 0.14))
    /// Its bar and site's name in another person's bubble; in the reader's
    /// own, the bubble's white.
    public static let linkCardAccent = ColorToken("#006ee6", "#3e88f7", over: .incomingBubble)
    /// A person's name in their bubble, by `MessagingRules.nameHue`: the
    /// same person the same colour on desktop, Android and here, so these
    /// are the shared palette in its order, the light shades for the light
    /// bubble and the dark for the dark one.
    public static let personNames: [ColorToken] = [
        ColorToken("#B93A32", "#FF8A80", over: .incomingBubble),
        ColorToken("#9C530F", "#FFB067", over: .incomingBubble),
        ColorToken("#7A4FC0", "#B79CFF", over: .incomingBubble),
        ColorToken("#26763A", "#7BD88F", over: .incomingBubble),
        ColorToken("#17748A", "#5FD4E3", over: .incomingBubble),
        ColorToken("#2768B3", "#7DBBFF", over: .incomingBubble),
        ColorToken("#B03C78", "#FF8FCB", over: .incomingBubble),
    ]

    /// The colour of the name of the person whose hue is `hue`.
    public static func personName(hue: Int) -> ColorToken {
        personNames[((hue % personNames.count) + personNames.count) % personNames.count]
    }

    /// A day's or "Unread messages"' pill on the wallpaper: white at 80% in
    /// light, black at 40% in dark; a day's words the text's colour, and
    /// Unread's blue.
    public static let separatorPill = ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.8), dark: RGBA(red: 0, green: 0, blue: 0, alpha: 0.4))
    public static let separatorText = ColorToken("#3c3c43", "#ffffff")
    public static let unreadText = ColorToken("#006ee6", "#6cb4ff", role: .textLink)
    /// A reaction's chip under a message with no bubble: the day pill's fill with a
    /// hairline, or, among the reader's own, Unread's blue wash and edge
    /// with its count in that blue.
    public static let reactionChip = separatorPill
    public static let reactionChipEdge = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.08), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.12))
    public static let reactionChipMine = ColorToken(light: RGBA(red: 0, green: 0.43, blue: 0.9, alpha: 0.14), dark: RGBA(red: 0.42, green: 0.71, blue: 1, alpha: 0.22))
    public static let reactionText = separatorText
    public static let reactionTextMine = unreadText
    /// A reaction's chip inside a bubble (`BubbleReactionsLayout`), no edge.
    /// On another person's or an agent's: the accent faintly, its count the
    /// accent (a shade deeper in light, so it reads on its wash at 4.5:1);
    /// the reader's own in the colours of the reader's bubble, a pair in
    /// any theme. On the reader's bubble: its words' white faintly under a
    /// white count, and the reader's own the bubble inside out.
    public static let bubbleReaction = ColorToken(light: RGBA(red: 0, green: 0.43, blue: 0.9, alpha: 0.12), dark: RGBA(red: 0.42, green: 0.71, blue: 1, alpha: 0.14), role: .textLink, opacity: 0.12)
    public static let bubbleReactionText = ColorToken("#0062cc", "#6cb4ff", role: .textLink)
    public static let bubbleReactionMine = ownBubble
    public static let bubbleReactionMineText = ownBubbleInk
    public static let ownBubbleReaction = ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.18), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.18), role: .userMessageText, opacity: 0.18)
    public static let ownBubbleReactionText = ownBubbleInk
    public static let ownBubbleReactionMine = ownBubbleInk
    public static let ownBubbleReactionMineText = ownBubble
    /// A bubble's depth on the wallpaper, a point under it: a soft 8%
    /// shadow in light, a hard 35% edge in dark.
    /// Happy's name on its message, and its quote's bar.
    public static let agentName = ColorToken("#7c3aed", "#b794f6", over: .agentBubble)
    public static let replyQuoteFill = ColorToken(light: RGBA(red: 0.49, green: 0.23, blue: 0.93, alpha: 0.08), dark: RGBA(red: 0.72, green: 0.58, blue: 0.96, alpha: 0.14))
    public static let bubbleDepth = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.08), dark: RGBA(red: 0, green: 0, blue: 0, alpha: 0.35))
    /// An unread count's capsule: grey, or the accent when it mentions the person.
    public static let badgeFill = ColorToken("#8e8e93", "#636366")
    public static let badgeMentionFill = ColorToken("#ff3b30", "#ff453a")
    public static let badgeText = ColorToken("#ffffff", "#ffffff")

    /// Happy Calls: a call's glyph on its tone's wash (going on green,
    /// missed or declined red, ended grey), the Recording badge's red dot
    /// and word on a red wash, and the hang-up's red.
    public static let callLive = ColorToken("#1f9d55", "#4ade80")
    public static let callLiveWash = ColorToken(light: RGBA(red: 0.12, green: 0.62, blue: 0.33, alpha: 0.14), dark: RGBA(red: 0.29, green: 0.87, blue: 0.5, alpha: 0.18))
    public static let callFailed = ColorToken("#d92d20", "#ff6b5f")
    public static let callFailedWash = ColorToken(light: RGBA(red: 0.85, green: 0.18, blue: 0.13, alpha: 0.12), dark: RGBA(red: 1, green: 0.42, blue: 0.37, alpha: 0.18))
    public static let callEnded = ColorToken("#6b7280", "#a1a1aa")
    public static let callEndedWash = ColorToken(light: RGBA(red: 0.42, green: 0.45, blue: 0.5, alpha: 0.12), dark: RGBA(red: 0.63, green: 0.63, blue: 0.67, alpha: 0.18))
    public static let callRecording = ColorToken("#d92d20", "#ff6b5f")
    public static let callRecordingWash = ColorToken(light: RGBA(red: 0.85, green: 0.18, blue: 0.13, alpha: 0.1), dark: RGBA(red: 1, green: 0.42, blue: 0.37, alpha: 0.16))
    public static let callHangUp = ColorToken("#ff3b30", "#ff453a")
    public static let callCard = ColorToken("#ffffff", "#2c2c2e", role: .surface)
    public static let callHairline = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.08), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.1))
}
