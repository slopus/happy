import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A small, inert picture of Happy Desktop's welcome on Pair self hosted agent and Setup desktop app:
/// the button to click there, so the person knows it on sight. A dark
/// window card with its three dots and "Happy Desktop" at the top, then,
/// for Local, Desktop's Local | Cloud toggle with Local chosen and its
/// white Self host on this computer; for Happy Cloud, Resume mobile
/// onboarding with the Happy Cloud mark before its words:
///
///     ● ● ●      Happy Desktop
///     8
///     [  Local  |  Cloud  ]         Local only, 24 tall
///     6
///     [ Self host on this computer ]  28 tall
///     12
///
/// The card is `width` wide at most 280; the toggle and button 89% of it,
/// centred. A label wider than the button shrinks into it (`labelScale`).
public struct DesktopPreviewLayout: Equatable, Sendable {
    public enum Metrics {
        public static let maxWidth: CGFloat = 280
        public static let radius: CGFloat = 12
        public static let top: CGFloat = 8
        public static let bottom: CGFloat = 12
        public static let side: CGFloat = 10
        /// The window's dots: each this wide, this far apart.
        public static let dot: CGFloat = 6
        public static let dotGap: CGFloat = 4
        public static let captionToControls: CGFloat = 8
        public static let toggleHeight: CGFloat = 24
        public static let toggleInset: CGFloat = 2
        public static let toggleToButton: CGFloat = 6
        public static let buttonHeight: CGFloat = 28
        public static let controlShare: CGFloat = 0.89
        public static let icon: CGFloat = 14
        public static let iconGap: CGFloat = 4
        public static let labelPadding: CGFloat = 8
    }

    public var size: CGSize
    public var dots: [CGRect]
    public var caption: CGRect
    /// Zero without a toggle (Happy Cloud's).
    public var toggle: CGRect
    public var thumb: CGRect
    public var toggleLabels: [CGRect]
    public var button: CGRect
    /// Zero without an icon (Self host on this computer).
    public var icon: CGRect
    /// The button's words, centred with the icon, in the button's frame.
    public var label: CGRect
    /// Below 1 when the words shrink to fit.
    public var labelScale: CGFloat

    /// `caption`, `toggleLabels` (Local, Cloud) and `label` are the words'
    /// own sizes; `toggleLabels` empty for no toggle.
    public init(width available: CGFloat, caption captionSize: CGSize, toggleLabels: [CGSize], label labelSize: CGSize, icon hasIcon: Bool) {
        typealias M = Metrics
        let width = min(M.maxWidth, max(0, available)).rounded(.down)
        let controlWidth = (width * M.controlShare).rounded()
        let controlX = ((width - controlWidth) / 2).rounded()
        let rowHeight = max(M.dot, captionSize.height)
        var x = M.side
        dots = (0..<3).map { _ in
            defer { x += M.dot + M.dotGap }
            return CGRect(x: x, y: M.top + (rowHeight - M.dot) / 2, width: M.dot, height: M.dot)
        }
        let dotsEnd = M.side + 3 * M.dot + 2 * M.dotGap
        let captionWidth = min(captionSize.width, max(0, width - 2 * (dotsEnd + M.dotGap)))
        caption = CGRect(x: ((width - captionWidth) / 2).rounded(), y: M.top + (rowHeight - captionSize.height) / 2, width: captionWidth, height: captionSize.height)
        var y = M.top + rowHeight + M.captionToControls
        if toggleLabels.count == 2 {
            toggle = CGRect(x: controlX, y: y, width: controlWidth, height: M.toggleHeight)
            let half = (controlWidth - 2 * M.toggleInset) / 2
            thumb = CGRect(x: controlX + M.toggleInset, y: y + M.toggleInset, width: half, height: M.toggleHeight - 2 * M.toggleInset)
            self.toggleLabels = toggleLabels.enumerated().map { index, size in
                let w = min(size.width, half)
                let cx = controlX + M.toggleInset + half * (CGFloat(index) + 0.5)
                return CGRect(x: (cx - w / 2).rounded(), y: y + ((M.toggleHeight - size.height) / 2).rounded(), width: w, height: size.height)
            }
            y = toggle.maxY + M.toggleToButton
        } else {
            toggle = .zero
            thumb = .zero
            self.toggleLabels = []
        }
        button = CGRect(x: controlX, y: y, width: controlWidth, height: M.buttonHeight)
        let iconRoom = hasIcon ? M.icon + M.iconGap : 0
        let room = max(0, controlWidth - 2 * M.labelPadding - iconRoom)
        labelScale = labelSize.width > room && labelSize.width > 0 ? room / labelSize.width : 1
        let labelWidth = labelSize.width * labelScale
        let labelHeight = labelSize.height * labelScale
        let start = ((controlWidth - iconRoom - labelWidth) / 2).rounded()
        icon = hasIcon ? CGRect(x: start, y: ((M.buttonHeight - M.icon) / 2).rounded(), width: M.icon, height: M.icon) : .zero
        label = CGRect(x: start + iconRoom, y: (M.buttonHeight - labelHeight) / 2, width: labelWidth, height: labelHeight)
        size = CGSize(width: width, height: button.maxY + M.bottom)
    }
}
