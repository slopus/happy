import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A screen's right sidebar: a panel at its trailing edge, its content in
/// what is left, both in reach at once, the person's to share out between
/// them by dragging the line there. Where the screen is too narrow for
/// both, what it holds is a screen of its own over the content, as on a
/// phone.
public struct SidePanelLayout: Equatable, Sendable {
    public enum Metrics {
        /// The least the content keeps beside the panel.
        public static let content: CGFloat = 360
        /// The least the panel keeps. Both are Android's too.
        public static let panel: CGFloat = 340
        /// The least the two take side by side.
        public static let both = content + panel
        public static let hairline: CGFloat = 1
    }

    /// What of the screen isn't free: the system's own edges, and a
    /// foldable's hinge. All of it physical, left to right.
    public struct Room: Equatable, Sendable {
        public var size: CGSize
        /// The safe area's sides: an iPhone Duo's system bar stands up one of them.
        public var left: CGFloat
        public var right: CGFloat
        /// An upright hinge's reserved strip, the crease in its middle.
        /// Bent or flat, the line and what drags it keep out of it.
        public var hinge: ClosedRange<CGFloat>?
        /// Half open: neither side may run across the hinge.
        public var bent: Bool
        public var rightToLeft: Bool

        public init(size: CGSize, left: CGFloat = 0, right: CGFloat = 0, hinge: ClosedRange<CGFloat>? = nil, bent: Bool = false, rightToLeft: Bool = false) {
            self.size = size
            self.left = left
            self.right = right
            self.hinge = hinge
            self.bent = bent
            self.rightToLeft = rightToLeft
        }

        /// What both sides have between them.
        var usable: CGFloat { size.width - left - right }
        /// From the leading edge.
        var trailing: CGFloat { rightToLeft ? left : right }
        var leading: CGFloat { rightToLeft ? right : left }
        var fold: ClosedRange<CGFloat>? {
            guard let hinge, hinge.lowerBound > 0, hinge.upperBound < size.width else { return nil }
            return rightToLeft ? (size.width - hinge.upperBound) ... (size.width - hinge.lowerBound) : hinge
        }
    }

    /// The content's; the whole screen with the panel closed.
    public var content: CGRect
    /// The panel's; closed, just past the trailing edge, where it slides from.
    public var panel: CGRect
    /// The line between them, in the panel.
    public var hairline: CGRect
    /// The panel's width, but for the system's edge.
    public var width: CGFloat

    /// Until the person says otherwise: a third of the screen, held between
    /// a small phone's width and a large one's.
    public static func panelWidth(_ width: CGFloat) -> CGFloat {
        min(400, max(340, (width / 3).rounded()))
    }

    /// Whether a screen has room for both. Room alone decides, whichever way
    /// up the screen is held.
    public static func fits(_ room: Room, isRegularWidth: Bool) -> Bool {
        isRegularWidth && room.usable >= Metrics.both
    }

    /// How narrow and how wide the panel may be drawn.
    public static func widths(_ room: Room) -> ClosedRange<CGFloat> {
        let most = max(Metrics.panel, room.usable - Metrics.content)
        guard room.bent, let fold = room.fold else { return Metrics.panel ... most }
        let only = max(0, room.size.width - room.trailing - fold.upperBound)
        return only ... only
    }

    /// The panel's width where `wanted` was asked for, by the person or by
    /// nobody yet. Over a hinge, it goes to the hinge's nearer side; asked
    /// by nobody, it starts at the hinge, so bending the screen moves nothing.
    public static func width(_ wanted: CGFloat?, in room: Room) -> CGFloat {
        let allowed = widths(room)
        func held(_ width: CGFloat) -> CGFloat { min(allowed.upperBound, max(allowed.lowerBound, width)) }
        guard let fold = room.fold else { return held(wanted ?? panelWidth(room.usable)) }
        // The panel's width with its line at `edge`, from the leading edge.
        func beside(_ edge: CGFloat) -> CGFloat { room.size.width - room.trailing - edge }
        let after = beside(fold.upperBound), before = beside(fold.lowerBound)
        guard let wanted else { return held(after) }
        let width = held(wanted)
        guard width > after, width < before else { return width }
        let sides = [after, before].filter { allowed.contains($0) }
        return sides.min { abs($0 - width) < abs($1 - width) } ?? width
    }

    public init(_ room: Room, open: Bool, wanted: CGFloat? = nil, displayScale: CGFloat) {
        width = Self.width(wanted, in: room)
        let size = room.size
        let whole = width + room.trailing
        let edge = open ? size.width - whole : size.width
        // Half open, the hinge's strip is nobody's.
        let end = open && room.bent ? room.fold?.lowerBound ?? edge : edge
        content = CGRect(x: 0, y: 0, width: min(edge, end), height: size.height)
        panel = CGRect(x: edge, y: 0, width: whole, height: size.height)
        let line = Metrics.hairline / max(1, displayScale)
        hairline = CGRect(x: 0, y: 0, width: line, height: size.height)
        if room.rightToLeft {
            content.origin.x = size.width - content.maxX
            panel.origin.x = size.width - panel.maxX
            hairline.origin.x = whole - line
        }
    }

    /// The safe area's sides that are still the content's own: the panel
    /// has the one it stands at.
    public static func contentSides(left: CGFloat, right: CGFloat, open: Bool, rightToLeft: Bool) -> (left: CGFloat, right: CGFloat) {
        guard open else { return (left, right) }
        return rightToLeft ? (0, right) : (left, 0)
    }
}

/// What a finger takes hold of to move a line between two panels: 44 points
/// across a hairline.
public struct PanelDividerLayout: Equatable, Sendable {
    public enum Metrics {
        public static let touch: CGFloat = 44
        /// Tapped twice; narrower, so words beside the line are still selected.
        public static let tap: CGFloat = 24
        /// The line, while it is held or hovered.
        public static let held: CGFloat = 3
        /// What VoiceOver and the keyboard move it by.
        public static let step: CGFloat = 40
    }

    public var touch: CGRect
    public var tap: CGRect

    /// `line`: where it is. `after`: how much of the 44 may be to its right,
    /// where something else starts at the line. A hinge's strip is kept out of.
    public init(line: CGFloat, height: CGFloat, after: CGFloat = Metrics.touch / 2, hinge: ClosedRange<CGFloat>? = nil) {
        typealias M = Metrics
        var left = line - (M.touch - after)
        if let hinge {
            if line >= hinge.upperBound { left = max(left, hinge.upperBound) } else { left = min(left, hinge.lowerBound - M.touch) }
        }
        touch = CGRect(x: left, y: 0, width: M.touch, height: height)
        // Beside a hinge, all of it is on the free side.
        let tapLeft = min(max(line - M.tap / 2, left), left + M.touch - M.tap)
        tap = CGRect(x: tapLeft, y: 0, width: M.tap, height: height)
    }
}
