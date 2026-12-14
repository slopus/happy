import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An inert picture of Happy Desktop's welcome on Pair self hosted agent
/// and Setup desktop app, as wide as the steps' column: its window, with
/// a title bar (its three dots, "Happy desktop app on your computer"
/// centred), and under it the welcome's dark sky with its Self Hosted |
/// Cloud toggle (Self Hosted chosen), white Self host on this computer,
/// "or", and quiet Resume mobile onboarding. The toggle and the two
/// buttons are one width, hugging the widest words with `padding` either
/// side, so they never read as the phone's own. An arrow cursor points at
/// the button to click (`target`), its tip inside the button, clear of
/// its words:
///
///     ● ● ●   Happy desktop app on your computer      20 tall bar
///     18 (12 compact)
///     [ Self Hosted | Cloud ]                         22
///     8
///     [ Self host on this computer ]  ↖               26
///     2  or  2
///     [ Resume mobile onboarding ]                    26
///     18 (12 compact)
///
/// Words wider than the window allows (large text) shrink into their
/// button (`labelScale`). `compact` (a short phone) has less sky.
public struct DesktopPreviewLayout: Equatable, Sendable {
    public enum Metrics {
        /// The widest the window grows: the steps' column at its widest.
        public static let maxWidth: CGFloat = StartLayout.Metrics.columnMaxWidth
        public static let radius: CGFloat = 12
        public static let bar: CGFloat = 20
        public static let side: CGFloat = 10
        /// The window's dots: each this wide, this far apart.
        public static let dot: CGFloat = 6
        public static let dotGap: CGFloat = 4
        /// Above the toggle and under the last button.
        public static let sky: CGFloat = 18
        public static let compactSky: CGFloat = 12
        public static let toggleHeight: CGFloat = 22
        public static let toggleInset: CGFloat = 2
        public static let toggleToButton: CGFloat = 8
        public static let buttonHeight: CGFloat = 26
        /// Between a button and "or", either side.
        public static let orGap: CGFloat = 2
        /// Either side of the widest words, in the controls.
        public static let padding: CGFloat = 20
        /// The cursor's box, its tip at the top left; and how far its tip
        /// keeps from the words and from the button's end.
        public static let cursor = CGSize(width: 13, height: 19)
        public static let cursorClear: CGFloat = 6
    }

    /// Which button the cursor points at.
    public enum Target: Sendable { case selfHost, resume }

    /// A button and its words, these in the button's frame.
    public struct Button: Equatable, Sendable {
        public var frame: CGRect
        public var label: CGRect
        /// Below 1 when the words shrink to fit.
        public var labelScale: CGFloat
    }

    public var size: CGSize
    public var bar: CGRect
    public var dots: [CGRect]
    public var caption: CGRect
    public var toggle: CGRect
    public var thumb: CGRect
    public var toggleLabels: [CGRect]
    public var selfHost: Button
    public var or: CGRect
    public var resume: Button
    /// The cursor's box; its tip is its origin.
    public var cursor: CGRect

    /// `caption`, `toggleLabels` (Self Hosted, Cloud), `selfHost`, `or`
    /// and `resume` are the words' own sizes.
    public init(width available: CGFloat, caption captionSize: CGSize, toggleLabels: [CGSize], selfHost selfHostSize: CGSize, or orSize: CGSize,
                resume resumeSize: CGSize, target: Target, compact: Bool = false) {
        typealias M = Metrics
        let width = min(M.maxWidth, max(0, available)).rounded(.down)
        let sky = compact ? M.compactSky : M.sky
        // The widest words, a toggle half's included, with room either side.
        let half = (toggleLabels.map(\.width).max() ?? 0) + M.padding
        let widest = max(selfHostSize.width, resumeSize.width, 2 * half - 2 * M.padding + 2 * M.toggleInset)
        let controlWidth = min(width - 2 * M.side, (widest + 2 * M.padding).rounded(.up))
        let controlX = ((width - controlWidth) / 2).rounded()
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
        toggle = CGRect(x: controlX, y: y, width: controlWidth, height: M.toggleHeight)
        let thumbWidth = (controlWidth - 2 * M.toggleInset) / 2
        thumb = CGRect(x: controlX + M.toggleInset, y: y + M.toggleInset, width: thumbWidth, height: M.toggleHeight - 2 * M.toggleInset)
        self.toggleLabels = toggleLabels.prefix(2).enumerated().map { index, size in
            let w = min(size.width, thumbWidth)
            let cx = controlX + M.toggleInset + thumbWidth * (CGFloat(index) + 0.5)
            return CGRect(x: (cx - w / 2).rounded(), y: y + ((M.toggleHeight - size.height) / 2).rounded(), width: w, height: size.height)
        }
        y = toggle.maxY + M.toggleToButton
        func button(_ words: CGSize, at y: CGFloat) -> Button {
            let room = max(0, controlWidth - 2 * M.padding)
            let scale = words.width > room && words.width > 0 ? room / words.width : 1
            let labelWidth = words.width * scale, labelHeight = words.height * scale
            return Button(
                frame: CGRect(x: controlX, y: y, width: controlWidth, height: M.buttonHeight),
                label: CGRect(x: ((controlWidth - labelWidth) / 2).rounded(), y: (M.buttonHeight - labelHeight) / 2, width: labelWidth, height: labelHeight),
                labelScale: scale
            )
        }
        selfHost = button(selfHostSize, at: y)
        or = CGRect(x: ((width - orSize.width) / 2).rounded(), y: selfHost.frame.maxY + M.orGap, width: orSize.width, height: orSize.height)
        resume = button(resumeSize, at: or.maxY + M.orGap)
        size = CGSize(width: width, height: resume.frame.maxY + sky)
        // Inside the button's right end: past its words, short of its end.
        let pointed = target == .selfHost ? selfHost : resume
        let tipX = min(pointed.frame.maxX - M.cursorClear, pointed.frame.minX + pointed.label.maxX + M.cursorClear).rounded()
        cursor = CGRect(origin: CGPoint(x: tipX, y: (pointed.frame.midY - 2).rounded()), size: M.cursor)
    }
}
