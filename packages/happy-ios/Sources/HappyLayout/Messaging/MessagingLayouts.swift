import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Happy Messaging's transcript, as desktop draws a channel: messages down
// the readable column, each group under its author's face and name, the
// person's own messages on a quiet tint.
//
//     |16| face |10| Name |6| 10:42 ………………………… |16|
//                    text ……………………………………………………
//                    text that continues the group ……
//                    Sending… / Not sent. Tap to retry

/// One message of a transcript, in its slot's coordinates (the slot is the
/// list's width and the row's height).
public struct MessageRowLayout: Equatable, Sendable {
    public var size: CGSize
    /// A group's first message: its author's face and name, and the time.
    public var avatar: CGRect?
    public var name: CGRect?
    public var time: CGRect?
    public var text: CGRect
    public var attachments: [CGRect] = []
    /// The line under the text: on its way, or not sent.
    public var status: CGRect?
    /// The person's own message's tint, under its content.
    public var own: CGRect?

    /// `header`, for a group's first message, is the author's name and the
    /// time beside it (the time is never cut; the name takes what is left).
    /// A message that continues a group has its text where the first's is.
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, header: (name: Measurable, time: CGSize)?, text: Measurable,
                attachments content: [MessageAttachmentLayout.Kind] = [], status: Measurable? = nil, own: Bool, scale: CGFloat = 1) {
        typealias M = MessagingMetrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let columnWidth = min(max(0, width), max(0, maxWidth))
        let left = ((max(0, width) - columnWidth) / 2).rounded(.down) + M.side
        let right = left + max(0, columnWidth - 2 * M.side)
        let textX = left + M.avatar + M.avatarGap
        let textWidth = max(0, right - textX)
        var y = header == nil ? M.continuedTop : M.groupTop
        let top = y
        if let header {
            let nameSize = header.name.size(fitting: max(0, textWidth - header.time.width - M.timeGap))
            let line = max(nameSize.height, header.time.height)
            avatar = CGRect(x: left, y: y, width: M.avatar, height: M.avatar)
            name = CGRect(x: textX, y: y + pixel((line - nameSize.height) / 2), width: nameSize.width, height: nameSize.height)
            time = CGRect(x: textX + nameSize.width + M.timeGap, y: y + pixel((line - header.time.height) / 2), width: header.time.width, height: header.time.height)
            y += line + M.headerGap
        }
        let textSize = text.size(fitting: textWidth)
        self.text = CGRect(x: textX, y: y, width: textWidth, height: textSize.height)
        y += textSize.height
        if !content.isEmpty {
            let grid = MessageAttachmentLayout(width: textWidth, items: content)
            let start = y + (textSize.height > 0 ? MessagingMetrics.attachmentGap : 0)
            attachments = grid.frames.map { $0.offsetBy(dx: textX, dy: start) }
            y = start + grid.height
        }
        if let status {
            let statusSize = status.size(fitting: textWidth)
            self.status = CGRect(x: textX, y: y + M.statusGap, width: textWidth, height: statusSize.height)
            y += M.statusGap + statusSize.height
        }
        // A first message is never shorter than its face.
        if let avatar { y = max(y, avatar.maxY) }
        let height = pixel(y + M.bottom)
        size = CGSize(width: max(0, width), height: height)
        self.own = own ? CGRect(x: textX - M.ownInsetX, y: top - (header == nil ? 0 : M.ownInsetY), width: textWidth + 2 * M.ownInsetX,
                                height: y - top + (header == nil ? 0 : M.ownInsetY) + M.bottom) : nil
    }
}

/// Images share a two-column gallery in pairs. Each row follows the
/// images' aspect ratios; the two tiles crop to the same row height.
/// Videos and document cards always take their own row.
public struct MessageAttachmentLayout: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        case photo(aspect: CGFloat)
        case video(aspect: CGFloat)
        case document
        case upload
    }

    public var frames: [CGRect] = []
    public var height: CGFloat = 0

    public init(width: CGFloat, items: [Kind]) {
        let gap = MessagingMetrics.attachmentGap
        let width = max(0, min(420, width))
        func imageHeight(_ aspect: CGFloat, width: CGFloat, cap: CGFloat) -> CGFloat {
            min(cap, max(0, width) / min(3.5, max(0.35, aspect.isFinite ? aspect : 1)))
        }
        var i = 0
        while i < items.count {
            if i > 0 { height += gap }
            let step: CGFloat
            switch items[i] {
            case .photo(let first) where i + 1 < items.count:
                if case .photo(let second) = items[i + 1], width > gap {
                    let half = ((width - gap) / 2).rounded(.down)
                    step = min(imageHeight(first, width: half, cap: 210), imageHeight(second, width: width - half - gap, cap: 210))
                    frames.append(CGRect(x: 0, y: height, width: half, height: step))
                    frames.append(CGRect(x: half + gap, y: height, width: width - half - gap, height: step))
                    height += step
                    i += 2
                    continue
                }
                step = imageHeight(first, width: width, cap: 320)
            case .photo(let aspect): step = imageHeight(aspect, width: width, cap: 320)
            case .video(let aspect): step = imageHeight(aspect, width: width, cap: 252)
            case .document: step = 62
            case .upload: step = 46
            }
            frames.append(CGRect(x: 0, y: height, width: width, height: step))
            height += step
            i += 1
        }
    }
}

public struct MessageUploadTileLayout: Equatable, Sendable {
    public var label: CGRect
    public var track: CGRect
    public var fill: CGRect

    public init(frame: CGRect, progress: Double) {
        label = CGRect(x: frame.minX + 10, y: frame.minY + 5, width: max(0, frame.width - 20), height: 21)
        track = CGRect(x: label.minX, y: frame.maxY - 12, width: label.width, height: 4)
        fill = CGRect(x: track.minX, y: track.minY, width: track.width * min(1, max(0, progress)), height: track.height)
    }
}

public struct MessageMediaTileLayout: Equatable, Sendable {
    public var play: CGRect
    public var duration: CGRect

    public init(size: CGSize, badge: CGSize) {
        play = CGRect(x: 0, y: 0, width: size.width, height: size.height)
        let width = max(0, min(size.width - 12, badge.width + 12))
        let height = max(0, min(size.height - 12, badge.height + 6))
        duration = CGRect(x: size.width - width - 6, y: size.height - height - 6, width: width, height: height)
    }
}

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

/// The channel screen: the transcript runs the whole screen under the bar,
/// the composer card over its foot, riding the keyboard; the transcript's
/// bottom inset clears the card.
public struct ChannelScreenLayout: Equatable, Sendable {
    public var list: CGRect
    public var listInsets: LayoutInsets
    public var composer: CGRect

    /// `keyboardTop` is where the keyboard starts in the screen, nil while
    /// it is down; `composerHeight` the card's height at the width given it.
    public init(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat?, composerHeight: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude) {
        typealias M = MessagingMetrics
        let width = max(0, size.width)
        let column = min(width - safeArea.left - safeArea.right, maxWidth)
        let x = safeArea.left + ((width - safeArea.left - safeArea.right - column) / 2).rounded(.down) + M.composerSide
        let floor = min(size.height - safeArea.bottom, keyboardTop ?? .greatestFiniteMagnitude)
        let bottom = floor - M.composerBottom
        composer = CGRect(x: x, y: bottom - composerHeight, width: max(0, column - 2 * M.composerSide), height: composerHeight)
        list = CGRect(origin: .zero, size: CGSize(width: width, height: max(0, size.height)))
        listInsets = LayoutInsets(top: safeArea.top, left: 0, bottom: max(0, size.height - composer.minY) + M.composerGap, right: 0)
    }
}
