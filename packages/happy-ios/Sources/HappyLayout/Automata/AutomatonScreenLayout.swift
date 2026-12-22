import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The automaton's own card on its canvas (`AutomataWire.base`, 12 by 16
/// units): its face and name, the status pill under the name, the title
/// and summary its agent last wrote, and the newest lines of its log that
/// fit under them, oldest dropped first. Frames are in the card's own
/// coordinates.
public struct AutomatonCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let padding: CGFloat = 16
        public static let avatar: CGFloat = 48
        public static let avatarGap: CGFloat = 12
        public static let nameGap: CGFloat = 4
        public static let headerGap: CGFloat = 16
        public static let summaryGap: CGFloat = 4
        public static let sectionGap: CGFloat = 14
        public static let headingGap: CGFloat = 8
        public static let lineGap: CGFloat = 6
        public static let radius: CGFloat = 20
    }

    public var size: CGSize
    public var avatar: CGRect
    public var name: CGRect
    public var pill: CGRect
    public var title: CGRect
    public var summary: CGRect
    /// The hairline over the log, and its heading; nil without a log.
    public var divider: CGRect?
    public var heading: CGRect?
    /// One per line given, oldest first; nil for a line that didn't fit.
    public var log: [CGRect?]

    public init(size: CGSize, name: Measurable, pill: CGSize, title: Measurable, summary: Measurable, heading: Measurable, log: [Measurable]) {
        typealias M = Metrics
        self.size = size
        let inner = max(0, size.width - 2 * M.padding)
        avatar = CGRect(x: M.padding, y: M.padding, width: M.avatar, height: M.avatar)
        let textX = avatar.maxX + M.avatarGap
        let textWidth = max(0, size.width - textX - M.padding)
        let nameSize = name.size(fitting: textWidth)
        let pillSize = CGSize(width: min(pill.width, textWidth), height: pill.height)
        // Name over pill, the pair centred on the face while it is the taller.
        let block = nameSize.height + M.nameGap + pillSize.height
        let top = M.padding + max(0, (M.avatar - block) / 2)
        self.name = CGRect(x: textX, y: top, width: textWidth, height: nameSize.height)
        self.pill = CGRect(x: textX, y: self.name.maxY + M.nameGap, width: pillSize.width, height: pillSize.height)
        var y = max(avatar.maxY, self.pill.maxY) + M.headerGap
        let titleHeight = title.height(fitting: inner)
        self.title = CGRect(x: M.padding, y: y, width: inner, height: titleHeight)
        y = self.title.maxY + (titleHeight > 0 ? M.summaryGap : 0)
        self.summary = CGRect(x: M.padding, y: y, width: inner, height: summary.height(fitting: inner))
        y = self.summary.maxY + M.sectionGap
        guard !log.isEmpty else {
            divider = nil
            self.heading = nil
            self.log = []
            return
        }
        divider = CGRect(x: M.padding, y: y, width: inner, height: 1)
        y += 1 + M.sectionGap
        let headingFrame = CGRect(x: M.padding, y: y, width: inner, height: heading.height(fitting: inner))
        self.heading = headingFrame
        y = headingFrame.maxY + M.headingGap
        // The newest lines that fit, kept in their order.
        let floor = size.height - M.padding
        let heights = log.map { $0.height(fitting: inner) }
        var kept = 0
        var used: CGFloat = 0
        for height in heights.reversed() {
            let next = used + (kept > 0 ? M.lineGap : 0) + height
            guard y + next <= floor else { break }
            used = next
            kept += 1
        }
        var frames: [CGRect?] = Array(repeating: nil, count: log.count)
        for index in (log.count - kept)..<log.count {
            frames[index] = CGRect(x: M.padding, y: y, width: inner, height: heights[index])
            y += heights[index] + M.lineGap
        }
        self.log = frames
    }
}

/// A widget on the canvas: its title as a caption over its body, a dot
/// when it waits on a person, and its content in the body. Frames are in
/// the widget's own coordinates; the widget itself is at its grid frame.
public struct AutomatonWidgetLayout: Equatable, Sendable {
    public enum Metrics {
        /// The caption row: one grid unit.
        public static let header: CGFloat = 24
        public static let captionInset: CGFloat = 4
        public static let badge: CGFloat = 8
        public static let accessoryGap: CGFloat = 8
        public static let radius: CGFloat = 16
        /// Room around a body's content that has no card of its own.
        public static let padding: CGFloat = 12
    }

    public var size: CGSize
    public var caption: CGRect?
    /// The caption row's trailing piece, such as an activity's pill.
    public var accessory: CGRect?
    public var badge: CGRect?
    public var body: CGRect
    public var content: CGRect

    /// `padding`: room around the content inside the body (`Metrics.padding`,
    /// or none where the content draws its own card).
    public init(size: CGSize, caption: Measurable?, accessory: CGSize? = nil, needsInput: Bool, padding: CGFloat) {
        typealias M = Metrics
        self.size = size
        let badgeRoom = needsInput ? M.badge + M.accessoryGap : 0
        if caption != nil || accessory != nil {
            let accessoryWidth = accessory.map { min($0.width, max(0, size.width - 2 * M.captionInset - badgeRoom)) } ?? 0
            let accessoryFrame = accessory.map { CGRect(x: size.width - M.captionInset - badgeRoom - accessoryWidth, y: (M.header - $0.height) / 2,
                                                        width: accessoryWidth, height: $0.height) }
            self.accessory = accessoryFrame
            let captionWidth = max(0, size.width - 2 * M.captionInset - badgeRoom - (accessoryFrame.map { $0.width + M.accessoryGap } ?? 0))
            self.caption = caption.map { text in
                let height = text.height(fitting: captionWidth)
                return CGRect(x: M.captionInset, y: (M.header - height) / 2, width: captionWidth, height: height)
            }
            badge = needsInput ? CGRect(x: size.width - M.captionInset - M.badge, y: (M.header - M.badge) / 2, width: M.badge, height: M.badge) : nil
            body = CGRect(x: 0, y: M.header, width: size.width, height: max(0, size.height - M.header))
        } else {
            self.caption = nil
            self.accessory = nil
            body = CGRect(origin: .zero, size: size)
            badge = needsInput ? CGRect(x: size.width - M.padding - M.badge, y: M.padding, width: M.badge, height: M.badge) : nil
        }
        content = body.insetBy(dx: min(padding, body.width / 2), dy: min(padding, body.height / 2))
    }
}

/// The canvas screen around the canvas: the recentre button over its
/// bottom corner, and the room a fit or a glide keeps clear of the bar.
public enum AutomatonCanvasChrome {
    public enum Metrics {
        public static let button: CGFloat = 44
        public static let margin: CGFloat = 16
        /// An arrow's label pill: its text's room inside it.
        public static let labelPaddingH: CGFloat = 6
        public static let labelPaddingV: CGFloat = 2
    }

    /// Recentre, at the screen's bottom trailing corner inside the safe area.
    public static func recenter(size: CGSize, safeArea: LayoutInsets) -> CGRect {
        typealias M = Metrics
        return CGRect(x: size.width - safeArea.right - M.margin - M.button, y: size.height - safeArea.bottom - M.margin - M.button,
                      width: M.button, height: M.button)
    }

    /// What a fit or a focus keeps clear: the bar and the safe area, and the
    /// recentre button's row at the foot.
    public static func viewport(safeArea: LayoutInsets) -> LayoutInsets {
        LayoutInsets(top: safeArea.top, left: safeArea.left, bottom: safeArea.bottom + Metrics.button, right: safeArea.right)
    }

    /// An arrow's label pill centred on its route's middle, and its text
    /// inside, in canvas points.
    public static func label(middle: CGPoint, text: CGSize) -> (pill: CGRect, text: CGRect) {
        typealias M = Metrics
        let pill = CGRect(x: middle.x - text.width / 2 - M.labelPaddingH, y: middle.y - text.height / 2 - M.labelPaddingV,
                          width: text.width + 2 * M.labelPaddingH, height: text.height + 2 * M.labelPaddingV)
        return (pill, pill.insetBy(dx: M.labelPaddingH, dy: M.labelPaddingV))
    }
}

/// The one transform on the layer holding every widget: a layer whose
/// bounds start at `origin` (canvas points), anchored at its top-left and
/// placed at the screen's origin, shows canvas point `p` at `camera.screen(p)`.
public struct CanvasLayerTransform: Equatable, Sendable {
    public var scale: CGFloat
    public var tx: CGFloat
    public var ty: CGFloat

    public init(camera: CanvasCamera, origin: CGPoint) {
        scale = camera.scale
        tx = camera.offset.x + camera.scale * origin.x
        ty = camera.offset.y + camera.scale * origin.y
    }
}

extension CanvasCamera {
    /// A glide's camera `t` of the way (0…1, eased) from `from` to `to`:
    /// the scale moves evenly in ratio, and the canvas point under
    /// `centre` (a screen point) moves in a line, so a zoom and a pan read
    /// as one move.
    public static func blend(from: CanvasCamera, to: CanvasCamera, t: CGFloat, centre: CGPoint) -> CanvasCamera {
        let t = min(max(t, 0), 1)
        let scale = from.scale * pow(to.scale / from.scale, t)
        let a = from.canvas(centre), b = to.canvas(centre)
        let point = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
        return CanvasCamera(scale: scale, offset: CGPoint(x: centre.x - point.x * scale, y: centre.y - point.y * scale))
    }

    /// A glide's easing: fast out, settling in.
    public static func ease(_ t: CGFloat) -> CGFloat {
        let t = min(max(t, 0), 1)
        return 1 - pow(1 - t, 3)
    }
}

/// An automaton's reply in its chat, signed: its face and name over the
/// first reply of a run, in the agent column, the words under them.
public struct AutomatonReplySignature: Equatable, Sendable {
    public enum Metrics {
        public static let face: CGFloat = 24
        public static let nameGap: CGFloat = 8
        /// Between the signature and the words.
        public static let gap: CGFloat = 6
    }

    public var face: CGRect
    public var name: CGRect
    /// Where the reply's own runs start (`MessageLayout.agent`'s `top`).
    public var top: CGFloat

    public init(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, name: Measurable) {
        typealias M = Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let left = column.x + MessageLayout.Metrics.marginH
        let y = MessageLayout.Metrics.marginV
        face = CGRect(x: left, y: y, width: M.face, height: M.face)
        let nameX = face.maxX + M.nameGap
        let nameWidth = max(0, column.x + column.width - MessageLayout.Metrics.marginH - nameX)
        let height = name.height(fitting: nameWidth)
        self.name = CGRect(x: nameX, y: y + (M.face - height) / 2, width: nameWidth, height: height)
        top = face.maxY + M.gap
    }
}

extension AutomatonWidgetLayout {
    /// A file widget's card, `height` tall, across the content's middle.
    public static func fileCard(in content: CGRect, height: CGFloat) -> CGRect {
        let height = min(height, content.height)
        return CGRect(x: content.minX, y: content.minY + (content.height - height) / 2, width: content.width, height: height)
    }
}

/// A status pill: its glyph, when it has one, then its words, in a capsule.
public struct AutomatonPillLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 22
        public static let paddingH: CGFloat = 8
        public static let icon: CGFloat = 12
        public static let gap: CGFloat = 4
    }

    public var size: CGSize
    public var icon: CGRect?
    public var label: CGRect

    public init(label: CGSize, icon: Bool) {
        typealias M = Metrics
        let iconRoom = icon ? M.icon + M.gap : 0
        size = CGSize(width: M.paddingH * 2 + iconRoom + label.width, height: M.height)
        self.icon = icon ? CGRect(x: M.paddingH, y: (M.height - M.icon) / 2, width: M.icon, height: M.icon) : nil
        self.label = CGRect(x: M.paddingH + iconRoom, y: (M.height - label.height) / 2, width: label.width, height: label.height)
    }
}

/// The canvas's dotted grid on screen: the first dot at or before the
/// screen's top-left, the step between dots, and how many cover it.
public struct CanvasGridDots: Equatable, Sendable {
    public var first: CGPoint
    public var step: CGFloat
    public var columns: Int
    public var rows: Int

    public init(camera: CanvasCamera, size: CGSize) {
        let pitch = AutomatonCanvasLayout.gridPitch(scale: camera.scale)
        let visible = camera.visible(size)
        first = camera.screen(CGPoint(x: (visible.minX / pitch).rounded(.down) * pitch, y: (visible.minY / pitch).rounded(.down) * pitch))
        step = pitch * camera.scale
        columns = step > 0 ? Int(((size.width - first.x) / step).rounded(.up)) + 1 : 0
        rows = step > 0 ? Int(((size.height - first.y) / step).rounded(.up)) + 1 : 0
    }
}
