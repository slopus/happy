import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Happy Messaging's own frames. A channel's transcript is the chat's
// (`MessageLayout.user`, another person's with an `Author`); these are
// what it has besides: a photo opened whole, "New messages" across the
// transcript, and an unread count on home's rows.

/// A photo opened whole: the picture filling the screen, and its spinner
/// or failure in the middle.
public struct MessagePhotoViewerLayout: Equatable, Sendable {
    public var image: CGRect
    public var spinner: CGRect
    public var failure: CGRect

    public init(viewport: CGSize, spinner: CGSize, label: CGSize) {
        func centered(_ size: CGSize) -> CGRect {
            let width = max(0, min(viewport.width, size.width))
            let height = max(0, min(viewport.height, size.height))
            return CGRect(x: (viewport.width - width) / 2, y: (viewport.height - height) / 2, width: width, height: height)
        }
        image = CGRect(origin: .zero, size: viewport)
        self.spinner = centered(spinner)
        failure = centered(label)
    }
}

/// "New messages" across the transcript, at the first message the person
/// hadn't read: its words in the middle of a rule from side to side.
public struct NewMessagesDividerLayout: Equatable, Sendable {
    public var size: CGSize
    public var label: CGRect
    public var leftRule: CGRect
    public var rightRule: CGRect

    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, label: CGSize, hairline: CGFloat) {
        typealias M = MessagingMetrics
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down) + M.side
        let right = left + max(0, columnWidth - 2 * M.side)
        let height = M.dividerHeight
        let labelWidth = min(label.width, max(0, right - left))
        let x = left + ((right - left - labelWidth) / 2).rounded(.down)
        size = CGSize(width: max(0, width), height: height)
        self.label = CGRect(x: x, y: ((height - label.height) / 2).rounded(.down), width: labelWidth, height: label.height)
        let midY = (height / 2).rounded(.down)
        leftRule = CGRect(x: left, y: midY, width: max(0, x - M.dividerGap - left), height: hairline)
        rightRule = CGRect(x: x + labelWidth + M.dividerGap, y: midY, width: max(0, right - (x + labelWidth + M.dividerGap)), height: hairline)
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
