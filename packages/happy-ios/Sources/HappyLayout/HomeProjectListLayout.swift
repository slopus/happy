import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The rows of the home list grouped by project (components/
/// ProjectHomeList.tsx), each laid out at its card's width
/// (`HomeCardLayout`). Every row shares two leading columns:
///
///     |16| avatar lane 28 |12| name ………………… |8| trailing |16|
///
/// The trailing column is a row of items 8 apart, flush right. The rows are
/// flat: what tells a project's checkouts apart is the avatar lane alone,
/// the project's avatar, a worktree's branch glyph, or nothing for a
/// checkout's further chats.
public enum ProjectListMetrics {
    public static let paddingX: CGFloat = 16
    public static let avatarSize: CGFloat = 28
    public static let avatarGap: CGFloat = 12
    public static let projectRowHeight: CGFloat = 52
    public static let worktreeRowHeight: CGFloat = 48
    public static let botRowHeight: CGFloat = 48
    /// The least room above and below a row's text. The heights above are
    /// the rows' at the designed text size and smaller; a larger size
    /// grows a row past them to keep this room, so no text runs past it.
    public static let textPaddingY: CGFloat = 12

    /// A row's height around text `textHeight` tall: its designed height,
    /// or taller where the text needs it.
    public static func rowHeight(_ designed: CGFloat, text textHeight: CGFloat) -> CGFloat {
        max(designed, textHeight + 2 * textPaddingY)
    }
    public static let trailingGap: CGFloat = 8
    public static let trailingMarginLeft: CGFloat = 8
    /// The `+` that creates a workspace.
    public static let addButton = CGSize(width: 28, height: 32)
    public static let dotSize: CGFloat = 7
    /// A bot's or an archived chat's corner dot.
    public static let chatDotSize: CGFloat = 10
    /// A worktree's branch glyph in the avatar lane.
    public static let branchIconSize: CGFloat = 18
    /// The toggle's chevron in the avatar lane.
    public static let chevronSize: CGFloat = 13
    public static let changesGap: CGFloat = 4

    /// Where every row's name starts.
    public static var nameX: CGFloat { paddingX + avatarSize + avatarGap }
}

/// Lays out the trailing items of a row, right to left from `right`, each
/// centred on `midY`; returns their frames in the order given and the
/// column's left edge.
func trailingFrames(_ sizes: [CGSize], right: CGFloat, midY: CGFloat, gap: CGFloat) -> (frames: [CGRect], minX: CGFloat) {
    var x = right
    var frames = [CGRect](repeating: .zero, count: sizes.count)
    for index in sizes.indices.reversed() {
        let size = sizes[index]
        x -= size.width
        frames[index] = CGRect(x: x, y: midY - size.height / 2, width: size.width, height: size.height)
        if index > 0 { x -= gap }
    }
    return (frames, x)
}

/// A project's row: avatar, name, then an activity dot, its line changes
/// and the `+`.
public struct ProjectCardLayout: Equatable, Sendable {
    public struct Input {
        public var width: CGFloat
        public var name: Measurable
        /// The blocked or unread dot.
        public var showsDot: Bool
        public var changes: Measurable?
        public var showsAdd: Bool

        public init(width: CGFloat, name: Measurable, showsDot: Bool, changes: Measurable?, showsAdd: Bool) {
            self.width = width
            self.name = name
            self.showsDot = showsDot
            self.changes = changes
            self.showsAdd = showsAdd
        }
    }

    public var size: CGSize
    public var avatar: CGRect
    public var name: CGRect
    public var dot: CGRect?
    public var changes: CGRect?
    public var add: CGRect?

    public init(_ input: Input) {
        typealias M = ProjectListMetrics
        let width = max(0, input.width)
        var sizes: [CGSize] = []
        if input.showsDot { sizes.append(CGSize(width: M.dotSize, height: M.dotSize)) }
        let changesSize = input.changes?.size(fitting: .greatestFiniteMagnitude)
        if let changesSize { sizes.append(changesSize) }
        if input.showsAdd { sizes.append(M.addButton) }
        // Where the trailing column starts doesn't depend on the height.
        let trailingMinX = trailingFrames(sizes, right: width - M.paddingX, midY: 0, gap: M.trailingGap).minX
        let nameRight = sizes.isEmpty ? width - M.paddingX : trailingMinX - M.trailingMarginLeft
        let nameWidth = max(0, nameRight - M.nameX)
        let nameHeight = input.name.height(fitting: nameWidth)

        let height = M.rowHeight(M.projectRowHeight, text: max(nameHeight, changesSize?.height ?? 0))
        let midY = height / 2
        size = CGSize(width: width, height: height)
        avatar = CGRect(x: M.paddingX, y: midY - M.avatarSize / 2, width: M.avatarSize, height: M.avatarSize)
        var frames = trailingFrames(sizes, right: width - M.paddingX, midY: midY, gap: M.trailingGap).frames[...]
        dot = input.showsDot ? frames.popFirst() : nil
        changes = changesSize != nil ? frames.popFirst() : nil
        add = input.showsAdd ? frames.popFirst() : nil
        name = CGRect(x: M.nameX, y: midY - nameHeight / 2, width: nameWidth, height: nameHeight)
    }
}

/// A row under a project's: a worktree (its branch glyph in the avatar
/// lane), a checkout's further chat (an empty lane), or the toggle that
/// ends a project's worktrees (its chevron in the lane). Every label starts
/// where the project's name does.
public struct WorktreeRowLayout: Equatable, Sendable {
    public struct Input {
        public var width: CGFloat
        /// The name, or the toggle's label.
        public var label: Measurable
        /// The glyph's box, centred in the avatar lane.
        public var icon: CGSize?
        public var showsDot: Bool
        public var changes: Measurable?

        public init(width: CGFloat, label: Measurable, icon: CGSize? = nil, showsDot: Bool, changes: Measurable?) {
            self.width = width
            self.label = label
            self.icon = icon
            self.showsDot = showsDot
            self.changes = changes
        }
    }

    public var size: CGSize
    public var icon: CGRect?
    public var label: CGRect
    public var dot: CGRect?
    public var changes: CGRect?

    public init(_ input: Input) {
        typealias M = ProjectListMetrics
        let width = max(0, input.width)
        var sizes: [CGSize] = []
        if input.showsDot { sizes.append(CGSize(width: M.dotSize, height: M.dotSize)) }
        let changesSize = input.changes?.size(fitting: .greatestFiniteMagnitude)
        if let changesSize { sizes.append(changesSize) }
        // An empty trailing column still takes its margin.
        let laneRight = trailingFrames(sizes, right: width - M.paddingX, midY: 0, gap: M.trailingGap).minX - M.trailingMarginLeft
        let lane = max(0, laneRight - M.nameX)
        let text = input.label.size(fitting: lane)

        let height = M.rowHeight(M.worktreeRowHeight, text: max(text.height, changesSize?.height ?? 0))
        let midY = height / 2
        size = CGSize(width: width, height: height)
        var frames = trailingFrames(sizes, right: width - M.paddingX, midY: midY, gap: M.trailingGap).frames[...]
        dot = input.showsDot ? frames.popFirst() : nil
        changes = changesSize != nil ? frames.popFirst() : nil
        icon = input.icon.map { CGRect(x: M.paddingX + (M.avatarSize - $0.width) / 2, y: midY - $0.height / 2, width: $0.width, height: $0.height) }
        label = CGRect(x: M.nameX, y: midY - text.height / 2, width: lane, height: text.height)
    }
}

/// A bot's standing chat, or a chat in the archive: avatar, name, and the
/// time or a status dot.
public struct ProjectChatRowLayout: Equatable, Sendable {
    public var size: CGSize
    public var avatar: CGRect
    public var name: CGRect
    /// The timestamp, or the dot's box when it shows one.
    public var corner: CGRect

    public init(width: CGFloat, name: Measurable, corner: Measurable) {
        typealias M = ProjectListMetrics
        let width = max(0, width)
        let cornerMax = max(0, width - M.nameX - M.paddingX - M.trailingMarginLeft)
        let cornerSize = corner.size(fitting: cornerMax)
        let cornerWidth = min(cornerSize.width, cornerMax)
        let cornerX = width - M.paddingX - cornerWidth
        let nameWidth = max(0, cornerX - M.trailingMarginLeft - M.nameX)
        let nameHeight = name.height(fitting: nameWidth)
        let height = M.rowHeight(M.botRowHeight, text: max(nameHeight, cornerSize.height))
        let midY = height / 2
        size = CGSize(width: width, height: height)
        avatar = CGRect(x: M.paddingX, y: midY - M.avatarSize / 2, width: M.avatarSize, height: M.avatarSize)
        self.corner = CGRect(x: cornerX, y: midY - cornerSize.height / 2, width: cornerWidth, height: cornerSize.height)
        self.name = CGRect(x: M.nameX, y: midY - nameHeight / 2, width: nameWidth, height: nameHeight)
    }
}

/// The computer heading its cards, as a section's title stands over its
/// card in the modern home: a desktop glyph and its name, in line with the
/// cards' avatars, `paddingBottom` above the first card.
public struct MachineHeaderLayout: Equatable, Sendable {
    public enum Metrics {
        /// The cards' side and the avatars' inset in them.
        public static let paddingX: CGFloat = HomeCardLayout.Metrics.side + ProjectListMetrics.paddingX
        public static let paddingTop: CGFloat = 20
        public static let paddingBottom: CGFloat = 8
        public static let gap: CGFloat = 6
    }

    public var size: CGSize
    public var icon: CGRect
    public var name: CGRect

    public init(width: CGFloat, icon: CGSize, name: Measurable) {
        typealias M = Metrics
        let width = max(0, width)
        let nameMax = max(0, width - 2 * M.paddingX - icon.width - M.gap)
        let fitted = name.size(fitting: nameMax)
        let text = CGSize(width: min(fitted.width, nameMax), height: fitted.height)
        let rowHeight = max(icon.height, text.height)
        let midY = M.paddingTop + rowHeight / 2
        self.icon = CGRect(x: M.paddingX, y: midY - icon.height / 2, width: icon.width, height: icon.height)
        self.name = CGRect(x: self.icon.maxX + M.gap, y: midY - text.height / 2, width: text.width, height: text.height)
        size = CGSize(width: width, height: M.paddingTop + rowHeight + M.paddingBottom)
    }
}

/// "≈ +12 -3": a checkout's line changes, 4 apart, on one centre line.
public struct GitChangesLayout: Equatable, Sendable {
    public var size: CGSize
    public var approximate: CGRect?
    public var added: CGRect?
    public var removed: CGRect?

    public init(approximate approximateSize: CGSize?, added addedSize: CGSize?, removed removedSize: CGSize?) {
        let parts = [approximateSize, addedSize, removedSize]
        let height = parts.compactMap { $0?.height }.max() ?? 0
        var x: CGFloat = 0
        var frames: [CGRect?] = []
        for part in parts {
            guard let part else {
                frames.append(nil)
                continue
            }
            if x > 0 { x += ProjectListMetrics.changesGap }
            frames.append(CGRect(x: x, y: (height - part.height) / 2, width: part.width, height: part.height))
            x += part.width
        }
        self.approximate = frames[0]
        added = frames[1]
        removed = frames[2]
        size = CGSize(width: x, height: height)
    }
}

/// HomeListHeader.tsx: the notices above the rows, stacked full width,
/// each its own group (the offline plaque first, then the update banner).
public struct HomeListHeaderLayout: Equatable, Sendable {
    public var size: CGSize
    public var banners: [CGRect]

    public init(width: CGFloat, banners: [Measurable]) {
        let width = max(0, width)
        var y: CGFloat = 0
        self.banners = banners.map { banner in
            let height = banner.height(fitting: width)
            defer { y += height }
            return CGRect(x: 0, y: y, width: width, height: height)
        }
        size = CGSize(width: width, height: y)
    }
}
