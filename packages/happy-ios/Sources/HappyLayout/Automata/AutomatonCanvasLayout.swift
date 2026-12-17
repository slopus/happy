import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An automaton's canvas (happy-cluster API.md, "Canvas"; desktop's
/// `canvasArrowGeometry.ts`): widgets on a grid of 24-point units around the
/// automaton's own card, arrows between grid points on their borders, and
/// the camera that pans and zooms over it all. Canvas points are the grid at
/// 100%; the screen is `camera.screen(_:)` of them, applied as one transform
/// on the layer that holds every widget, so a pan or a pinch moves no
/// widget's own frame and lays nothing out again.
public enum AutomatonCanvasLayout {
    /// One grid unit at 100%: the dotted grid's pitch.
    public static let unit: CGFloat = 24
    /// The automaton's own card, `base`: the canvas's origin, 12 by 16 units.
    public static let base = CanvasGridRect(x: 0, y: 0, w: 12, h: 16)
    /// How far the camera may zoom out and in.
    public static let minScale: CGFloat = 0.1
    public static let maxScale: CGFloat = 2
    /// Fitting everything never zooms in past 100%.
    public static let fitMaxScale: CGFloat = 1
    /// Room kept around what a fit or a focus shows, in screen points.
    public static let fitPadding: CGFloat = 24
    /// How far an elbow runs straight out of a side before it turns.
    static let elbowStub: CGFloat = 24

    /// A box on the grid, in canvas points.
    public static func frame(_ rect: CanvasGridRect) -> CGRect {
        CGRect(x: CGFloat(rect.x) * unit, y: CGFloat(rect.y) * unit, width: CGFloat(rect.w) * unit, height: CGFloat(rect.h) * unit)
    }

    /// Everything on the canvas, the card included, in canvas points.
    public static func bounds(_ rects: [CanvasGridRect]) -> CGRect {
        rects.reduce(frame(base)) { $0.union(frame($1)) }
    }

    /// Where an anchor stands, in canvas points: `index` units along its
    /// side from the widget's top-left corner, on its edge.
    public static func anchor(_ rect: CanvasGridRect, side: CanvasSide, index: Int) -> CGPoint {
        let x = CGFloat(rect.x), y = CGFloat(rect.y), w = CGFloat(rect.w), h = CGFloat(rect.h), i = CGFloat(index)
        switch side {
        case .top: return CGPoint(x: (x + i) * unit, y: y * unit)
        case .bottom: return CGPoint(x: (x + i) * unit, y: (y + h) * unit)
        case .left: return CGPoint(x: x * unit, y: (y + i) * unit)
        case .right: return CGPoint(x: (x + w) * unit, y: (y + i) * unit)
        }
    }

    /// An arrow's route between two anchors, by its shape: straight, an
    /// orthogonal elbow leaving and arriving square to their sides, or a
    /// cubic curve whose handles reach out along them.
    public static func route(_ shape: CanvasArrowShape, from: CGPoint, fromSide: CanvasSide, to: CGPoint, toSide: CanvasSide) -> CanvasArrowRoute {
        switch shape {
        case .straight:
            return CanvasArrowRoute(start: from, segments: [.line(to)], middle: CGPoint(x: (from.x + to.x) / 2, y: (from.y + to.y) / 2),
                                    startDirection: direction(from: to, to: from), endDirection: direction(from: from, to: to))
        case .curved:
            let distance = hypot(to.x - from.x, to.y - from.y)
            let reach = min(max(distance * 0.4, unit), unit * 8)
            let out = fromSide.normal, into = toSide.normal
            let c1 = CGPoint(x: from.x + out.x * reach, y: from.y + out.y * reach)
            let c2 = CGPoint(x: to.x + into.x * reach, y: to.y + into.y * reach)
            // A cubic's point at t = ½.
            let middle = CGPoint(x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8, y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8)
            return CanvasArrowRoute(start: from, segments: [.curve(c1, c2, to)], middle: middle,
                                    startDirection: CGPoint(x: -out.x, y: -out.y), endDirection: CGPoint(x: -into.x, y: -into.y))
        case .elbow:
            let points = elbowPoints(from: from, fromSide: fromSide, to: to, toSide: toSide)
            return CanvasArrowRoute(start: from, segments: points.dropFirst().map { .line($0) }, middle: polylineMiddle(points),
                                    startDirection: CGPoint(x: -fromSide.normal.x, y: -fromSide.normal.y),
                                    endDirection: CGPoint(x: -toSide.normal.x, y: -toSide.normal.y))
        }
    }

    /// Desktop's elbow: always the same six points, so a route that moves
    /// glides rather than jumps.
    static func elbowPoints(from: CGPoint, fromSide: CanvasSide, to: CGPoint, toSide: CanvasSide) -> [CGPoint] {
        let out = fromSide.normal, into = toSide.normal
        let a = CGPoint(x: from.x + out.x * elbowStub, y: from.y + out.y * elbowStub)
        let b = CGPoint(x: to.x + into.x * elbowStub, y: to.y + into.y * elbowStub)
        let horizontalOut = out.x != 0, horizontalIn = into.x != 0
        let corners: [CGPoint]
        if horizontalOut && horizontalIn {
            let mx = (a.x + b.x) / 2
            corners = [CGPoint(x: mx, y: a.y), CGPoint(x: mx, y: b.y)]
        } else if !horizontalOut && !horizontalIn {
            let my = (a.y + b.y) / 2
            corners = [CGPoint(x: a.x, y: my), CGPoint(x: b.x, y: my)]
        } else if horizontalOut {
            corners = [CGPoint(x: b.x, y: a.y), CGPoint(x: b.x, y: a.y)]
        } else {
            corners = [CGPoint(x: a.x, y: b.y), CGPoint(x: a.x, y: b.y)]
        }
        return [from, a] + corners + [b, to]
    }

    /// The point halfway along a polyline, by length.
    static func polylineMiddle(_ points: [CGPoint]) -> CGPoint {
        guard let last = points.last else { return .zero }
        let lengths = zip(points, points.dropFirst()).map { hypot($1.x - $0.x, $1.y - $0.y) }
        var rest = lengths.reduce(0, +) / 2
        for (index, length) in lengths.enumerated() {
            if rest <= length, length > 0 {
                let from = points[index], to = points[index + 1], t = rest / length
                return CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t)
            }
            rest -= length
        }
        return last
    }

    static func direction(from: CGPoint, to: CGPoint) -> CGPoint {
        let length = hypot(to.x - from.x, to.y - from.y)
        guard length > 0 else { return CGPoint(x: 1, y: 0) }
        return CGPoint(x: (to.x - from.x) / length, y: (to.y - from.y) / length)
    }

    /// An arrowhead's three corners: its tip on the anchor, pointing along
    /// `direction`, sized by the line's width.
    public static func head(tip: CGPoint, direction: CGPoint, width: Int) -> [CGPoint] {
        let length = 6 + CGFloat(width) * 2, half = 3 + CGFloat(width)
        let back = CGPoint(x: tip.x - direction.x * length, y: tip.y - direction.y * length)
        let side = CGPoint(x: -direction.y * half, y: direction.x * half)
        return [tip, CGPoint(x: back.x + side.x, y: back.y + side.y), CGPoint(x: back.x - side.x, y: back.y - side.y)]
    }

    /// A line style's dashes, in canvas points: none for solid.
    public static func dashes(_ line: CanvasArrowLine, width: Int) -> [CGFloat] {
        let w = CGFloat(width)
        switch line {
        case .solid: return []
        case .dashed: return [w * 4, w * 3]
        case .dotted: return [0.01, w * 2.5]
        }
    }

    /// The grid's pitch on screen: a unit, doubled while its dots would
    /// crowd closer than 12 points.
    public static func gridPitch(scale: CGFloat) -> CGFloat {
        var pitch = unit
        while pitch * scale < 12 { pitch *= 2 }
        return pitch
    }
}

/// A box in grid units.
public struct CanvasGridRect: Equatable, Hashable, Sendable {
    public var x: Int
    public var y: Int
    public var w: Int
    public var h: Int

    public init(x: Int, y: Int, w: Int, h: Int) {
        self.x = x; self.y = y; self.w = w; self.h = h
    }
}

public enum CanvasSide: String, Sendable, CaseIterable {
    case top, right, bottom, left

    /// The outward direction an arrow leaves or arrives along.
    public var normal: CGPoint {
        switch self {
        case .top: CGPoint(x: 0, y: -1)
        case .right: CGPoint(x: 1, y: 0)
        case .bottom: CGPoint(x: 0, y: 1)
        case .left: CGPoint(x: -1, y: 0)
        }
    }
}

public enum CanvasArrowShape: String, Sendable {
    case straight, elbow, curved
}

public enum CanvasArrowLine: String, Sendable {
    case solid, dashed, dotted
}

/// An arrow's route in canvas points: where it starts, its segments, the
/// point its label sits on, and the way it points at each end (for heads).
public struct CanvasArrowRoute: Equatable, Sendable {
    public enum Segment: Equatable, Sendable {
        case line(CGPoint)
        case curve(CGPoint, CGPoint, CGPoint)
    }

    public var start: CGPoint
    public var segments: [Segment]
    public var middle: CGPoint
    /// The way a head at the start points: back out of the route.
    public var startDirection: CGPoint
    /// The way a head at the end points: into its anchor.
    public var endDirection: CGPoint

    public var end: CGPoint {
        switch segments.last {
        case .line(let point): point
        case .curve(_, _, let point): point
        case nil: start
        }
    }
}

/// Where the canvas is seen from: a point `p` on the canvas is at
/// `p * scale + offset` on screen.
public struct CanvasCamera: Equatable, Sendable {
    public var scale: CGFloat
    public var offset: CGPoint

    public init(scale: CGFloat = 1, offset: CGPoint = .zero) {
        self.scale = scale
        self.offset = offset
    }

    public func screen(_ point: CGPoint) -> CGPoint {
        CGPoint(x: point.x * scale + offset.x, y: point.y * scale + offset.y)
    }

    public func screen(_ rect: CGRect) -> CGRect {
        CGRect(origin: screen(rect.origin), size: CGSize(width: rect.width * scale, height: rect.height * scale))
    }

    public func canvas(_ point: CGPoint) -> CGPoint {
        CGPoint(x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale)
    }

    /// The part of the canvas a viewport of `size` sees, in canvas points.
    public func visible(_ size: CGSize) -> CGRect {
        let origin = canvas(.zero)
        return CGRect(x: origin.x, y: origin.y, width: size.width / scale, height: size.height / scale)
    }

    /// Moved by a pan's translation, in screen points.
    public func panned(by translation: CGPoint) -> CanvasCamera {
        CanvasCamera(scale: scale, offset: CGPoint(x: offset.x + translation.x, y: offset.y + translation.y))
    }

    /// Zoomed by `factor` about a screen point, which stays where it is;
    /// the scale kept within the canvas's limits.
    public func zoomed(by factor: CGFloat, around anchor: CGPoint) -> CanvasCamera {
        let next = min(max(scale * factor, AutomatonCanvasLayout.minScale), AutomatonCanvasLayout.maxScale)
        let point = canvas(anchor)
        return CanvasCamera(scale: next, offset: CGPoint(x: anchor.x - point.x * next, y: anchor.y - point.y * next))
    }

    /// The camera that shows `rect` (canvas points) whole and centred in a
    /// viewport of `size` less `insets`, with `fitPadding` around it, at no
    /// more than `maxScale`.
    public static func showing(_ rect: CGRect, in size: CGSize, insets: LayoutInsets = LayoutInsets(), maxScale: CGFloat = AutomatonCanvasLayout.fitMaxScale) -> CanvasCamera {
        let padding = AutomatonCanvasLayout.fitPadding
        let room = CGSize(width: max(1, size.width - insets.left - insets.right - padding * 2),
                          height: max(1, size.height - insets.top - insets.bottom - padding * 2))
        let fit = min(room.width / max(1, rect.width), room.height / max(1, rect.height))
        let scale = min(max(fit, AutomatonCanvasLayout.minScale), maxScale)
        let centre = CGPoint(x: insets.left + (size.width - insets.left - insets.right) / 2,
                             y: insets.top + (size.height - insets.top - insets.bottom) / 2)
        return CanvasCamera(scale: scale, offset: CGPoint(x: centre.x - rect.midX * scale, y: centre.y - rect.midY * scale))
    }

    /// The camera a double tap fits everything with.
    public static func fitting(_ rects: [CanvasGridRect], in size: CGSize, insets: LayoutInsets = LayoutInsets()) -> CanvasCamera {
        showing(AutomatonCanvasLayout.bounds(rects), in: size, insets: insets)
    }

    /// The camera that centres one widget (or the card) at 100% where it
    /// fits, else as large as it fits: recentring, and gliding to a form.
    public static func focusing(_ rect: CanvasGridRect, in size: CGSize, insets: LayoutInsets = LayoutInsets()) -> CanvasCamera {
        showing(AutomatonCanvasLayout.frame(rect), in: size, insets: insets)
    }
}
