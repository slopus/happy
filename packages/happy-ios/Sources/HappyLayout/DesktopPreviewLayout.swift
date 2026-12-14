import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An inert picture of Happy Desktop in the phone's guides (Pair self
/// hosted agent; Continue on your computer), as wide as the steps'
/// column: its window, a title bar with its three coloured dots and
/// "Happy desktop app on your computer", and under it what Desktop shows
/// where the person clicks. Self hosted: the welcome's Self Hosted |
/// Cloud toggle (Beta on Cloud) and Self host on this computer under it;
/// the same with Cloud chosen (`selected` 1) and Setup Happy Cloud.
/// Happy Cloud's next: Continue mobile onboarding alone, with more sky.
/// Every control is one width, hugging the widest words with `padding`
/// either side, so none reads as the phone's own; an arrow cursor's tip
/// is inside the action, clear of its words:
///
///     ● ● ●   Happy desktop app on your computer      20 tall bar
///     18 (10 compact)
///     [ Self Hosted | Cloud ]                         22
///     8
///     [ Self host on this computer ]  ↖               26
///     18 (10 compact)
///
///     ● ● ●   Happy desktop app on your computer
///     32 (12 compact)
///     [ Continue mobile onboarding ]  ↖               26
///     32 (12 compact)
///
/// Words wider than the window allows (large text) shrink into their
/// control (`labelScale`).
public struct DesktopPreviewLayout: Equatable, Sendable {
    public enum Metrics {
        public static let maxWidth: CGFloat = StartLayout.Metrics.columnMaxWidth
        public static let radius: CGFloat = 12
        public static let bar: CGFloat = 20
        public static let side: CGFloat = 10
        public static let dot: CGFloat = 7
        public static let dotGap: CGFloat = 5
        public static let sky: CGFloat = 18
        public static let compactSky: CGFloat = 10
        /// Around an action alone (Happy Cloud's).
        public static let openSky: CGFloat = 32
        public static let compactOpenSky: CGFloat = 12
        public static let toggleHeight: CGFloat = 22
        public static let toggleInset: CGFloat = 2
        public static let toggleToAction: CGFloat = 8
        public static let actionHeight: CGFloat = 26
        public static let padding: CGFloat = 20
        /// A tag's end this far in from its half's (Desktop's Beta).
        public static let tagInset: CGFloat = 8
        public static let cursor = CGSize(width: 13, height: 19)
        public static let cursorClear: CGFloat = 6
    }

    /// A control and its words, these in the control's frame.
    public struct Control: Equatable, Sendable {
        public var frame: CGRect
        public var label: CGRect
        public var labelScale: CGFloat
    }

    public var size: CGSize
    public var bar: CGRect
    public var dots: [CGRect]
    public var caption: CGRect
    /// The welcome's toggle (zero for the sign-in), its thumb, its two
    /// halves' words and Cloud's tag.
    public var toggle: CGRect
    public var thumb: CGRect
    public var toggleLabels: [CGRect]
    public var tag: CGRect
    /// What the person clicks.
    public var action: Control
    /// The cursor's box; its tip is its origin.
    public var cursor: CGRect

    /// The words' own sizes: `toggleLabels` (Self Hosted, Cloud) and `tag`
    /// for the welcome, none for the sign-in, and `action` either way;
    /// `selected`, the toggle's chosen half.
    public init(width available: CGFloat, caption captionSize: CGSize, toggleLabels: [CGSize] = [], tag tagSize: CGSize = .zero, selected: Int = 0,
                action actionSize: CGSize, compact: Bool = false) {
        typealias M = Metrics
        let width = min(M.maxWidth, max(0, available)).rounded(.down)
        let sky = toggleLabels.isEmpty ? (compact ? M.compactOpenSky : M.openSky) : (compact ? M.compactSky : M.sky)
        // A toggle's two halves, each as wide as its wider words with room.
        let half: CGFloat = toggleLabels.map(\.width).max() ?? 0
        let halves: CGFloat = half > 0 ? 2 * half + 2 * M.padding + 2 * M.toggleInset : 0
        let widest: CGFloat = max(actionSize.width, halves - 2 * M.padding)
        let controlWidth = min(width - 2 * M.side, (widest + 2 * M.padding).rounded(.up))
        let controlX = ((width - controlWidth) / 2).rounded()
        func control(_ words: CGSize, y: CGFloat, height: CGFloat) -> Control {
            let room = max(0, controlWidth - 2 * M.padding)
            let scale = words.width > room && words.width > 0 ? room / words.width : 1
            let w = words.width * scale, h = words.height * scale
            return Control(frame: CGRect(x: controlX, y: y, width: controlWidth, height: height),
                           label: CGRect(x: ((controlWidth - w) / 2).rounded(), y: (height - h) / 2, width: w, height: h), labelScale: scale)
        }

        bar = CGRect(x: 0, y: 0, width: width, height: M.bar)
        var x = M.side
        dots = (0..<3).map { _ in
            defer { x += M.dot + M.dotGap }
            return CGRect(x: x, y: (M.bar - M.dot) / 2, width: M.dot, height: M.dot)
        }
        let dotsEnd = M.side + 3 * M.dot + 2 * M.dotGap
        let captionWidth = min(captionSize.width, max(0, width - 2 * (dotsEnd + M.dotGap)))
        caption = CGRect(x: ((width - captionWidth) / 2).rounded(), y: ((M.bar - captionSize.height) / 2).rounded(), width: captionWidth, height: captionSize.height)
        var y = M.bar + sky

        if toggleLabels.count == 2 {
            toggle = CGRect(x: controlX, y: y, width: controlWidth, height: M.toggleHeight)
            let half = (controlWidth - 2 * M.toggleInset) / 2
            thumb = CGRect(x: controlX + M.toggleInset + half * CGFloat(min(max(selected, 0), 1)), y: y + M.toggleInset, width: half, height: M.toggleHeight - 2 * M.toggleInset)
            self.toggleLabels = toggleLabels.enumerated().map { index, size in
                let w = min(size.width, half)
                let cx = controlX + M.toggleInset + half * (CGFloat(index) + 0.5)
                return CGRect(x: (cx - w / 2).rounded(), y: y + ((M.toggleHeight - size.height) / 2).rounded(), width: w, height: size.height)
            }
            tag = tagSize.width > 0
                ? CGRect(x: (controlX + controlWidth - M.toggleInset - M.tagInset - tagSize.width).rounded(), y: (y - tagSize.height / 2).rounded(),
                         width: tagSize.width, height: tagSize.height)
                : .zero
            y = toggle.maxY + M.toggleToAction
        } else {
            toggle = .zero
            thumb = .zero
            self.toggleLabels = []
            tag = .zero
        }

        action = control(actionSize, y: y, height: M.actionHeight)
        size = CGSize(width: width, height: action.frame.maxY + sky)
        let tipX = min(action.frame.maxX - M.cursorClear, action.frame.minX + action.label.maxX + M.cursorClear).rounded()
        cursor = CGRect(origin: CGPoint(x: tipX, y: (action.frame.midY - 2).rounded()), size: M.cursor)
    }
}
