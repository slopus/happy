import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Home's compose beside a vertical bar (an iPhone Duo): a round "+" of
/// its own at the foot of the bar's column, under ☰, the call and search,
/// not an item up the bar, where UIKit moved it to the top after a push
/// and back.
///
///     | list …  | ☰  |          | ☰  |  list … |
///     |         | ☎  |          | ☎  |         |
///     |         | 🔍 |    or    | 🔍 |         |
///     |         |    |          |    |         |
///     |         | (+)|          | (+)|         |
///
/// The bar is the safe area's side it stands on (`side`: the right
/// upright, the left turned sideways); its circles keep 12 clear of the
/// screen's edge, so the "+" is centred where they are, 48 wide as they
/// are, 16 off the foot or the safe area's foot where that is more.
public struct RailComposeLayout: Equatable, Sendable {
    public enum Side: Sendable {
        case left
        case right
    }

    public enum Metrics {
        /// The bar's circles' diameter.
        public static let size: CGFloat = 48
        /// What the bar's circles leave clear at the screen's edge.
        public static let outer: CGFloat = 12
        public static let bottom: CGFloat = 16
    }

    public var button: CGRect

    public init(size: CGSize, safeArea: LayoutInsets, side: Side) {
        typealias M = Metrics
        let midX: CGFloat
        switch side {
        case .right:
            midX = size.width - safeArea.right + max(0, safeArea.right - M.outer) / 2
        case .left:
            midX = M.outer + max(0, safeArea.left - M.outer) / 2
        }
        let y = size.height - max(safeArea.bottom, M.bottom) - M.size
        button = CGRect(x: midX - M.size / 2, y: y, width: M.size, height: M.size)
    }
}
