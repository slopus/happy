import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A screen's right sidebar: a panel at its trailing edge, its content in
/// what is left, both in reach at once. Where the screen is too narrow for
/// both, what it holds is a screen of its own over the content, as on a phone.
public struct SidePanelLayout: Equatable, Sendable {
    public enum Metrics {
        /// The least the content keeps beside the panel.
        public static let content: CGFloat = 400
        public static let hairline: CGFloat = 1
    }

    /// The content's; the whole screen with the panel closed.
    public var content: CGRect
    /// The panel's; closed, just past the trailing edge, where it slides from.
    public var panel: CGRect
    /// The line between them, in the panel.
    public var hairline: CGRect

    /// A third of the screen, held between a small phone's width and a large one's.
    public static func panelWidth(_ width: CGFloat) -> CGFloat {
        min(400, max(340, (width / 3).rounded()))
    }

    /// Whether a screen `width` wide has room for both.
    public static func fits(width: CGFloat, isRegularWidth: Bool) -> Bool {
        isRegularWidth && width - panelWidth(width) >= Metrics.content
    }

    public init(size: CGSize, open: Bool, displayScale: CGFloat) {
        let width = Self.panelWidth(size.width)
        let edge = open ? size.width - width : size.width
        content = CGRect(x: 0, y: 0, width: edge, height: size.height)
        panel = CGRect(x: edge, y: 0, width: width, height: size.height)
        hairline = CGRect(x: 0, y: 0, width: Metrics.hairline / max(1, displayScale), height: size.height)
    }
}
