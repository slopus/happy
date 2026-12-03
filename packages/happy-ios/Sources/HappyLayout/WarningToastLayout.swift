import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A warning toast (`WarningToastView`): what the person just did didn't
/// work and can be tried again, said over the top of the screen, under the
/// bar. It lies over the screen's content and moves none of it.
///
///     ┌──────────────────────────────────────┬─────┐
///     │ That code didn’t work.               │  ✕  │
///     └──────────────────────────────────────┴─────┘
///
/// 8 under the safe area's top (which includes the bar), 16 in from its
/// sides, at most 440 wide, centred. Its words start 16 in and 12 down and
/// wrap to as many lines as they need at the person's text size, so none
/// are cut off; the close button is a 44 square at the right, centred on a
/// one-line toast and at the top of a taller one.
public struct WarningToastLayout: Equatable, Sendable {
    public enum Metrics {
        public static let top: CGFloat = 8
        public static let side: CGFloat = 16
        public static let maxWidth: CGFloat = 440
        public static let paddingH: CGFloat = 16
        public static let paddingV: CGFloat = 12
        /// The close button's touch square, and the least height.
        public static let close: CGFloat = 44
        public static let closeGlyph: CGFloat = 16
        public static let radius: CGFloat = 16
        /// How far above its place it starts coming in, and ends going.
        public static let slide: CGFloat = 16
        public static let shadowOpacity: Float = 0.15
        public static let shadowRadius: CGFloat = 8
        public static let shadowOffsetY: CGFloat = 2
    }

    /// In the screen.
    public var frame: CGRect
    /// In the toast.
    public var label: CGRect
    /// In the toast: the touch square.
    public var close: CGRect

    /// `safeArea` includes the bar. `label` measures the words at a width.
    public init(size: CGSize, safeArea: LayoutInsets, label: Measurable) {
        typealias M = Metrics
        let band = safeArea.sides(of: size)
        let width = min(M.maxWidth, max(0, band.width - 2 * M.side))
        let words = label.size(fitting: max(0, width - M.paddingH - M.close))
        let height = max(M.close, ceil(words.height) + 2 * M.paddingV)
        frame = CGRect(x: band.minX + (band.width - width) / 2, y: safeArea.top + M.top, width: width, height: height)
        self.label = CGRect(x: M.paddingH, y: (height - ceil(words.height)) / 2, width: max(0, width - M.paddingH - M.close), height: ceil(words.height))
        close = CGRect(x: width - M.close, y: 0, width: M.close, height: M.close)
    }
}

extension Palette {
    /// A warning toast: the amber of the CLI version warning's pill, the
    /// same in both themes, under the light theme's ink, which is what
    /// reads on it.
    public static let warningToastFill = cliWarningFill
    public static let warningToastText = ColorToken("#14112E")
}

extension TextStyles {
    /// A warning toast's words: regular, a line of the screen's small
    /// text, grown with the person's text size.
    public static let warningToast = TextStyle(.regular, size: 15, lineHeight: 20, maxScale: 1.6)
}
