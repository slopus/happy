import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Happy Messaging's own frames. A channel's transcript is the chat's
// (`MessageLayout.user`, another person's with an `Author`); these are
// what it has besides: its day and unread pills, its service lines, and
// an unread count on home's rows.

/// A pill across a channel's transcript: a day ("Today", "December 3")
/// over its first message, or "Unread messages" over the first the reader
/// hadn't read. Its words in the middle of the column, on a pill.
public struct SeparatorPillLayout: Equatable, Sendable {
    public var size: CGSize
    public var pill: CGRect
    public var label: CGRect

    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, label: CGSize) {
        typealias M = MessagingMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down)
        let pillWidth = min(columnWidth, label.width.rounded(.up) + 2 * M.pillPadding)
        size = CGSize(width: max(0, width), height: M.separatorRow)
        pill = CGRect(x: left + ((columnWidth - pillWidth) / 2).rounded(.down), y: (M.separatorRow - M.pillHeight) / 2, width: pillWidth, height: M.pillHeight)
        self.label = CGRect(x: pill.minX + M.pillPadding, y: pill.minY + ((M.pillHeight - label.height) / 2).rounded(.down),
                            width: max(0, pillWidth - 2 * M.pillPadding), height: label.height)
    }

    /// Where the day pill held at the top goes: `rest` (8 under the
    /// header), unless the next day's pill, its top at `next`, has come up
    /// to it, when it is pushed up ahead of that one.
    public static func stickyY(rest: CGFloat, next: CGFloat?) -> CGFloat {
        typealias M = MessagingMetrics
        guard let next else { return rest }
        return min(rest, next - M.stickyGap - M.pillHeight)
    }
}

/// A message the server posted ("Ann Lee joined the server."): its words
/// centred in the column, `serviceInset` in from its sides, with
/// `serviceVertical` over and under them and no bubble.
public struct ServiceLineLayout: Equatable, Sendable {
    public var size: CGSize
    public var label: CGRect

    /// The width the words wrap at.
    public static func textWidth(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        max(0, min(max(0, width), max(0, maxWidth)) - 2 * MessagingMetrics.serviceInset)
    }

    /// `label`: the words measured at `textWidth`.
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, label: CGSize) {
        typealias M = MessagingMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down)
        let labelWidth = min(Self.textWidth(width: width, maxWidth: maxWidth), label.width.rounded(.up))
        size = CGSize(width: max(0, width), height: label.height + 2 * M.serviceVertical)
        self.label = CGRect(x: left + ((columnWidth - labelWidth) / 2).rounded(.down), y: M.serviceVertical, width: labelWidth, height: label.height)
    }
}

/// An unread count on a home row: a capsule at the right of `lane`, on its
/// middle, the figures centred in it.
public struct MessagingBadgeLayout: Equatable, Sendable {
    public var capsule: CGRect
    public var text: CGRect

    /// The lane a count of `text`'s size takes: as wide as its capsule.
    public static func width(text: CGSize) -> CGFloat {
        max(MessagingMetrics.badgeHeight, text.width + 2 * MessagingMetrics.badgePadding)
    }

    public init(text: CGSize, lane: CGRect, scale: CGFloat = 1) {
        typealias M = MessagingMetrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let width = Self.width(text: text)
        capsule = CGRect(x: lane.maxX - width, y: pixel(lane.midY - M.badgeHeight / 2), width: width, height: M.badgeHeight)
        self.text = CGRect(x: pixel(capsule.midX - text.width / 2), y: pixel(capsule.midY - text.height / 2), width: text.width, height: text.height)
    }
}
