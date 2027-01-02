import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The feedback sheet: what it is for, the words, what goes along with
/// them, and Send with why it failed at its left, or the thank-you in
/// their place; under either, where to talk in public. It scrolls as one
/// above the keyboard.
public struct FeedbackLayout: Equatable, Sendable {
    public enum Metrics {
        public static let side: CGFloat = 20
        public static let maxWidth: CGFloat = 520
        public static let top: CGFloat = 8
        public static let bottom: CGFloat = 20
        public static let leadToField: CGFloat = 16
        public static let fieldRadius: CGFloat = 16
        public static let fieldPadding: CGFloat = 14
        public static let fieldLines: CGFloat = 5
        /// The field's share of the sheet above the keyboard, at most, so
        /// what is under it shows at the largest text sizes; `fieldLeast` always.
        public static let fieldShare: CGFloat = 0.6
        public static let fieldLeast: CGFloat = 96
        public static let fieldToNote: CGFloat = 12
        public static let noteToSend: CGFloat = 16
        public static let problemToSend: CGFloat = 16
        /// A problem with less room than this beside Send, at the text
        /// size's scale, stands over it.
        public static let problemLeast: CGFloat = 150
        public static let problemOverSend: CGFloat = 12
        public static let partGap: CGFloat = 20
        public static let linksTop: CGFloat = 8
        public static let linkHeight: CGFloat = 44
        public static let linkPadding: CGFloat = 10
        /// A link's mark, centred in this column, and its words after it.
        public static let linkMark: CGFloat = 32
        public static let scene: CGFloat = 96
        public static let sceneTop: CGFloat = 24
        public static let sceneToTitle: CGFloat = 16
        public static let titleToDetail: CGFloat = 4
        public static let detailToAnother: CGFloat = 20
    }

    /// Everything but `scroll` is in the scroll's content.
    public struct Form: Equatable, Sendable {
        public var lead: CGRect
        public var field: CGRect
        public var note: CGRect
        public var problem: CGRect?
        public var send: CGRect
    }

    public struct Thanks: Equatable, Sendable {
        public var scene: CGRect
        public var title: CGRect
        public var detail: CGRect
        public var another: CGRect
    }

    public var form: Form?
    public var thanks: Thanks?
    public var divider: CGRect
    public var links: [CGRect]
    public var contentHeight: CGFloat

    /// The column's left edge and width in a sheet `width` wide.
    static func column(width: CGFloat, safeArea: LayoutInsets) -> (x: CGFloat, width: CGFloat) {
        let room = max(0, width - safeArea.left - safeArea.right - 2 * Metrics.side)
        let column = min(room, Metrics.maxWidth)
        return (safeArea.left + Metrics.side + ((room - column) / 2).rounded(.down), column)
    }

    /// The form. `visible` is the sheet's height between its bar and the
    /// keyboard, `line` one line of the field's text, `scale` the text size's; `links` are the
    /// heights of their words at `linkWords`'s width.
    public init(width: CGFloat, safeArea: LayoutInsets, visible: CGFloat, scale: CGFloat = 1, lead: Measurable, line: CGFloat, note: Measurable,
                problem: Measurable?, send: Measurable, links: [Measurable]) {
        typealias M = Metrics
        let column = Self.column(width: width, safeArea: safeArea)
        func full(_ y: CGFloat, _ measured: Measurable) -> CGRect {
            CGRect(x: column.x, y: y, width: column.width, height: measured.height(fitting: column.width).rounded(.up))
        }
        let leadFrame = full(M.top, lead)
        let lines = (line * M.fieldLines + 2 * M.fieldPadding).rounded(.up)
        let field = CGRect(x: column.x, y: leadFrame.maxY + M.leadToField, width: column.width,
                           height: min(lines, max(M.fieldLeast, (visible * M.fieldShare).rounded(.down))))
        let noteFrame = full(field.maxY + M.fieldToNote, note)
        let size = send.size(fitting: column.width)
        let sendSize = CGSize(width: size.width.rounded(.up), height: size.height.rounded(.up))
        let beside = column.width - sendSize.width - M.problemToSend
        var top = noteFrame.maxY + M.noteToSend
        var problemFrame: CGRect?
        if let problem {
            if beside >= M.problemLeast * scale {
                // Send stays where it was; the words are centred on it
                // while they fit, and go down past it when they don't.
                let height = problem.height(fitting: beside).rounded(.up)
                problemFrame = CGRect(x: column.x, y: top + max(0, ((sendSize.height - height) / 2).rounded(.down)), width: beside, height: height)
            } else {
                let frame = full(top, problem)
                problemFrame = frame
                top = frame.maxY + M.problemOverSend
            }
        }
        let sendFrame = CGRect(x: column.x + column.width - sendSize.width, y: top, width: sendSize.width, height: sendSize.height)
        form = Form(lead: leadFrame, field: field, note: noteFrame, problem: problemFrame, send: sendFrame)
        thanks = nil
        (divider, self.links, contentHeight) = Self.foot(under: max(sendFrame.maxY, problemFrame?.maxY ?? 0), column: column, links: links)
    }

    /// The thank-you.
    public init(width: CGFloat, safeArea: LayoutInsets, title: Measurable, detail: Measurable, another: Measurable, links: [Measurable]) {
        typealias M = Metrics
        let column = Self.column(width: width, safeArea: safeArea)
        func full(_ y: CGFloat, _ measured: Measurable) -> CGRect {
            CGRect(x: column.x, y: y, width: column.width, height: measured.height(fitting: column.width).rounded(.up))
        }
        func centred(_ y: CGFloat, _ size: CGSize) -> CGRect {
            CGRect(x: column.x + ((column.width - size.width) / 2).rounded(.down), y: y, width: size.width.rounded(.up), height: size.height.rounded(.up))
        }
        let scene = centred(M.sceneTop, CGSize(width: M.scene, height: M.scene))
        let titleFrame = full(scene.maxY + M.sceneToTitle, title)
        let detailFrame = full(titleFrame.maxY + M.titleToDetail, detail)
        let anotherFrame = centred(detailFrame.maxY + M.detailToAnother, another.size(fitting: column.width))
        form = nil
        thanks = Thanks(scene: scene, title: titleFrame, detail: detailFrame, another: anotherFrame)
        (divider, self.links, contentHeight) = Self.foot(under: anotherFrame.maxY, column: column, links: links)
    }

    private static func foot(under y: CGFloat, column: (x: CGFloat, width: CGFloat), links: [Measurable]) -> (CGRect, [CGRect], CGFloat) {
        typealias M = Metrics
        let divider = CGRect(x: column.x, y: y + M.partGap, width: column.width, height: 1)
        var top = divider.maxY + M.linksTop
        let frames = links.map { words in
            let height = max(M.linkHeight, words.height(fitting: column.width - M.linkMark).rounded(.up) + 2 * M.linkPadding)
            defer { top += height }
            return CGRect(x: column.x, y: top, width: column.width, height: height)
        }
        return (divider, frames, top + M.bottom)
    }
}
