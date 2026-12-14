import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An inert picture of Happy Desktop's welcome on Pair self hosted agent
/// and Setup desktop app, as wide as the steps' column: its window, with
/// a title bar (its three dots, "Happy desktop app on your computer"
/// centred), and under it the welcome's dark sky with the small Happy
/// mark, its Self Hosted | Cloud toggle (Self Hosted chosen), white Self
/// host on this computer, "or", and quiet Resume mobile onboarding with
/// the Happy Cloud mark. The toggle and the two buttons are one width,
/// about two thirds of the window's, so they never read as the phone's
/// own. An arrow cursor points at the button to click (`target`), its tip
/// on the button's right part, clear of its words:
///
///     ● ● ●   Happy desktop app on your computer      20 tall bar
///     10
///     H                                               16
///     8
///     [ Self Hosted | Cloud ]                         22
///     7
///     [ Self host on this computer ]   ↖              26
///     2  or  2
///     [ ☁ Resume mobile onboarding ]                  26
///     12
///
/// Words wider than their button (large text) shrink into it (`labelScale`).
/// `compact` (a short phone) leaves out the mark and its room.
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
        public static let skyTop: CGFloat = 10
        public static let mark: CGFloat = 16
        public static let markToToggle: CGFloat = 8
        public static let toggleHeight: CGFloat = 22
        public static let toggleInset: CGFloat = 2
        public static let toggleToButton: CGFloat = 7
        public static let buttonHeight: CGFloat = 26
        /// Between a button and "or", either side.
        public static let orGap: CGFloat = 2
        public static let bottom: CGFloat = 12
        /// The controls' width, of the window's.
        public static let controlShare: CGFloat = 0.68
        public static let icon: CGFloat = 13
        public static let iconGap: CGFloat = 4
        public static let labelPadding: CGFloat = 8
        /// The cursor's box, its tip at the top left; and how far its tip
        /// keeps from the words and from the button's end.
        public static let cursor = CGSize(width: 13, height: 19)
        public static let cursorClear: CGFloat = 8
    }

    /// Which button the cursor points at.
    public enum Target: Sendable { case selfHost, resume }

    /// A button and its words, these in the button's frame.
    public struct Button: Equatable, Sendable {
        public var frame: CGRect
        /// Zero without an icon (Self host on this computer).
        public var icon: CGRect
        public var label: CGRect
        /// Below 1 when the words shrink to fit.
        public var labelScale: CGFloat
    }

    public var size: CGSize
    public var bar: CGRect
    public var dots: [CGRect]
    public var caption: CGRect
    public var mark: CGRect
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
        let controlWidth = (width * M.controlShare).rounded()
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
        var y = M.bar + M.skyTop
        if compact {
            mark = .zero
        } else {
            mark = CGRect(x: ((width - M.mark) / 2).rounded(), y: y, width: M.mark, height: M.mark)
            y = mark.maxY + M.markToToggle
        }
        toggle = CGRect(x: controlX, y: y, width: controlWidth, height: M.toggleHeight)
        let half = (controlWidth - 2 * M.toggleInset) / 2
        thumb = CGRect(x: controlX + M.toggleInset, y: y + M.toggleInset, width: half, height: M.toggleHeight - 2 * M.toggleInset)
        self.toggleLabels = toggleLabels.prefix(2).enumerated().map { index, size in
            let w = min(size.width, half)
            let cx = controlX + M.toggleInset + half * (CGFloat(index) + 0.5)
            return CGRect(x: (cx - w / 2).rounded(), y: y + ((M.toggleHeight - size.height) / 2).rounded(), width: w, height: size.height)
        }
        y = toggle.maxY + M.toggleToButton
        func button(_ words: CGSize, icon hasIcon: Bool, at y: CGFloat) -> Button {
            let iconRoom = hasIcon ? M.icon + M.iconGap : 0
            let room = max(0, controlWidth - 2 * M.labelPadding - iconRoom)
            let scale = words.width > room && words.width > 0 ? room / words.width : 1
            let labelWidth = words.width * scale, labelHeight = words.height * scale
            let start = ((controlWidth - iconRoom - labelWidth) / 2).rounded()
            return Button(
                frame: CGRect(x: controlX, y: y, width: controlWidth, height: M.buttonHeight),
                icon: hasIcon ? CGRect(x: start, y: ((M.buttonHeight - M.icon) / 2).rounded(), width: M.icon, height: M.icon) : .zero,
                label: CGRect(x: start + iconRoom, y: (M.buttonHeight - labelHeight) / 2, width: labelWidth, height: labelHeight),
                labelScale: scale
            )
        }
        selfHost = button(selfHostSize, icon: false, at: y)
        or = CGRect(x: ((width - orSize.width) / 2).rounded(), y: selfHost.frame.maxY + M.orGap, width: orSize.width, height: orSize.height)
        resume = button(resumeSize, icon: true, at: or.maxY + M.orGap)
        size = CGSize(width: width, height: resume.frame.maxY + M.bottom)
        // On the button's right part: past its words, short of its end.
        let pointed = target == .selfHost ? selfHost : resume
        let wordsEnd = pointed.frame.minX + pointed.label.maxX + M.cursorClear
        let tipX = min(pointed.frame.maxX - M.cursorClear, max(wordsEnd, pointed.frame.minX + pointed.frame.width * 0.8)).rounded()
        cursor = CGRect(origin: CGPoint(x: tipX, y: (pointed.frame.midY - 2).rounded()), size: M.cursor)
    }
}
