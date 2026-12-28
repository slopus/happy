import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// How the picture of what a finger carries over the new sidebar stands:
/// one card that becomes a whole row, a short one, a small icon or a large
/// avatar without a cut between them. Its mark travels from one form's place
/// to the next, and what else each form shows comes and goes with it.
public struct SidebarCarryPose: Equatable, Sendable {
    public var center: CGPoint
    public var size: CGSize
    public var radius: CGFloat
    /// The mark's middle from the card's top-left, and its side.
    public var mark: CGPoint
    public var markSide: CGFloat
    /// How much shows of the picture taken when it was lifted, of a row's
    /// title, and of an avatar's name (0 to 1). The mark shows as the first goes.
    public var whole: CGFloat
    public var title: CGFloat
    public var name: CGFloat

    public init(center: CGPoint, size: CGSize, radius: CGFloat, mark: CGPoint, markSide: CGFloat = Metrics.mark, whole: CGFloat = 0, title: CGFloat = 0, name: CGFloat = 0) {
        self.center = center
        self.size = size
        self.radius = radius
        self.mark = mark
        self.markSide = markSide
        self.whole = whole
        self.title = title
        self.name = name
    }

    public var frame: CGRect { CGRect(x: center.x - size.width / 2, y: center.y - size.height / 2, width: size.width, height: size.height) }

    /// How much each is drawn with. The mark is there whole as soon as the
    /// lifted picture starts to go, and so are the words both have, so
    /// nothing pales between them; a title and a name are never both there.
    public var markShown: CGFloat { whole > 0.999 ? 0 : 1 }
    public var titleShown: CGFloat {
        func held(_ value: CGFloat) -> CGFloat { min(1, max(0, value)) }
        let under = held(whole * 10)
        return (held(title * 6) * under + held(title * 2 - 1) * (1 - under)) * held(1 - name * 2)
    }
    public var nameShown: CGFloat { min(1, max(0, name * 2 - 1)) }

    /// The name's line, in the card: under the mark, as an avatars tile's.
    public var nameFrame: CGRect {
        typealias A = SidebarTilesLayout.Avatar
        return CGRect(x: A.side, y: mark.y + A.picture / 2 + A.nameGap, width: max(0, size.width - 2 * A.side), height: A.nameLine)
    }

    private func with(_ other: SidebarCarryPose, _ blend: (CGFloat, CGFloat) -> CGFloat) -> SidebarCarryPose {
        SidebarCarryPose(center: CGPoint(x: blend(center.x, other.center.x), y: blend(center.y, other.center.y)),
                         size: CGSize(width: blend(size.width, other.size.width), height: blend(size.height, other.size.height)),
                         radius: blend(radius, other.radius), mark: CGPoint(x: blend(mark.x, other.mark.x), y: blend(mark.y, other.mark.y)),
                         markSide: blend(markSide, other.markSide), whole: blend(whole, other.whole), title: blend(title, other.title), name: blend(name, other.name))
    }

    static func + (left: SidebarCarryPose, right: SidebarCarryPose) -> SidebarCarryPose { left.with(right, +) }
    static func - (left: SidebarCarryPose, right: SidebarCarryPose) -> SidebarCarryPose { left.with(right, -) }
    static func * (left: SidebarCarryPose, by: CGFloat) -> SidebarCarryPose { left.with(left) { value, _ in value * by } }

    // MARK: Forms

    /// What was lifted, and where the finger took it.
    public struct Lifted: Equatable, Sendable {
        public var box: CGRect
        /// The finger from the box's top-left.
        public var grab: CGPoint
        public var radius: CGFloat
        /// The mark's middle in the box.
        public var mark: CGPoint
        /// How wide the short row is that shows its whole title.
        public var chip: CGFloat
        /// It has no title of its own to shorten (a split's two halves):
        /// the short row is its picture, cut.
        public var cut: Bool

        public init(box: CGRect, grab: CGPoint, radius: CGFloat, mark: CGPoint, chip: CGFloat, cut: Bool = false) {
            self.box = box
            self.grab = grab
            self.radius = radius
            self.mark = mark
            self.chip = chip
            self.cut = cut
        }
    }

    /// A short row's height and widest, and the room the picture keeps to
    /// the view's sides and to the forms offered beside it.
    public static let chipHeight = Metrics.rowHeight
    public static let chipWidest: CGFloat = 240
    public static let margin: CGFloat = 8
    /// A large avatar's card in the hand.
    public static let avatarSide = SidebarTilesLayout.Grid.avatars.tileHeight

    /// The picture's middle, up and down, with the finger at `finger`: what
    /// it aims with, wherever the picture itself is held.
    public static func middle(_ lifted: Lifted, finger: CGFloat) -> CGFloat { finger - lifted.grab.y + lifted.box.height / 2 }

    /// The picture as `shape` under `finger`, in a view `width` wide; on a
    /// form of `offered` (in the view), it stands in the form's place.
    public static func held(_ lifted: Lifted, shape: SidebarLandingLayout.Shape, finger: CGPoint, offered: SidebarLandingLayout.Offered? = nil, width: CGFloat) -> SidebarCarryPose {
        let y = middle(lifted, finger: finger.y)
        if let offered, let over = offered.over {
            let form = offered.forms[over]
            return tile(center: CGPoint(x: form.frame.midX, y: form.frame.midY), size: form.frame.size, avatar: form.shape == .avatar)
        }
        // Under the finger where it was taken, as far across.
        func center(_ wide: CGFloat, lowest: CGFloat = margin, highest: CGFloat) -> CGPoint {
            let x = finger.x - lifted.grab.x / max(1, lifted.box.width) * wide
            return CGPoint(x: max(lowest, min(x, highest - wide)) + wide / 2, y: y)
        }
        switch shape {
        case .whole:
            let x = SidebarCarryLayout.sideways(box: lifted.box, grab: lifted.grab.x, finger: finger.x, width: width)
            return SidebarCarryPose(center: CGPoint(x: x + lifted.box.width / 2, y: y), size: lifted.box.size, radius: lifted.radius, mark: lifted.mark, whole: 1)
        case .chip:
            let right = offered.map { $0.frame.minX - margin } ?? width - margin
            let wide = min(lifted.chip, chipWidest, max(0, right - margin))
            return row(center: center(wide, highest: right), size: CGSize(width: wide, height: chipHeight), cut: lifted.cut ? lifted.mark : nil)
        case .icon:
            let side = SidebarTilesLayout.tileHeight
            return tile(center: center(side, highest: width - margin), size: CGSize(width: side, height: side), avatar: false)
        case .avatar:
            return tile(center: center(avatarSide, highest: width - margin), size: CGSize(width: avatarSide, height: avatarSide), avatar: true)
        }
    }

    /// A row's card, its mark where a top-level row's stands. `cut`: its
    /// lifted picture shows instead of a title, with this mark.
    public static func row(center: CGPoint, size: CGSize, mark: CGPoint? = nil, cut: CGPoint? = nil) -> SidebarCarryPose {
        SidebarCarryPose(center: center, size: size, radius: GroupedSidebarMetrics.cornerRadius(height: size.height),
                         mark: cut ?? mark ?? CGPoint(x: GroupedSidebarMetrics.endCenter, y: size.height / 2), whole: cut == nil ? 0 : 1, title: cut == nil ? 1 : 0)
    }

    /// A tile's card: a small mark in its middle, or a large one, over its
    /// name where the card is tall enough for one.
    public static func tile(center: CGPoint, size: CGSize, avatar: Bool) -> SidebarCarryPose {
        typealias A = SidebarTilesLayout.Avatar
        let named = avatar && size.height >= avatarSide
        return SidebarCarryPose(center: center, size: size, radius: avatar && named ? A.radius : SidebarTilesLayout.radius,
                                mark: CGPoint(x: size.width / 2, y: named ? A.top + A.picture / 2 : size.height / 2), markSide: avatar ? A.picture : SidebarTilesLayout.mark, name: named ? 1 : 0)
    }
}

/// The picture in motion: it follows the finger exactly, and glides from
/// one form to the next while it does, whatever the finger does meanwhile.
/// What it still has to go closes as a spring without a bounce, which starts
/// and ends softly and keeps its speed when it is sent elsewhere on the way.
public struct SidebarCarryMotion: Equatable, Sendable {
    public private(set) var pose: SidebarCarryPose
    private var lag: SidebarCarryPose?
    private var speed: SidebarCarryPose?
    /// The spring's rate: it is nearly there after about 0.2 s.
    public static let rate: CGFloat = 28

    public init(_ pose: SidebarCarryPose) { self.pose = pose }

    /// The picture as it stands now.
    public var shown: SidebarCarryPose { lag.map { pose + $0 } ?? pose }
    public var gliding: Bool { lag != nil }

    /// It belongs at `next`: there at once, or gliding from where it stands.
    public mutating func go(_ next: SidebarCarryPose, gliding: Bool) {
        if gliding { lag = shown - next }
        pose = next
    }

    /// `elapsed` seconds on.
    public mutating func step(_ elapsed: CGFloat) {
        guard let held = lag else { return }
        let time = max(0, elapsed), rate = Self.rate, fades = exp(-rate * time)
        let still = held * 0
        let push = (speed ?? still) + held * rate
        let left = (held + push * time) * fades
        let next = ((speed ?? still) - push * (rate * time)) * fades
        func far(_ pose: SidebarCarryPose) -> CGFloat {
            max(abs(pose.center.x), abs(pose.center.y), abs(pose.size.width), abs(pose.size.height), abs(pose.whole) * 20, abs(pose.title) * 20, abs(pose.name) * 20)
        }
        // Under a third of a pixel: nobody sees it end.
        let there = far(left) < 0.1 && far(next) < 5
        lag = there ? nil : left
        speed = there ? nil : next
    }
}
