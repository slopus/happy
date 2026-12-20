import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Home's compose beside a vertical bar (an iPhone Duo, folded): a round
/// "+" of its own at the foot of the bar's column, under ☰, the call and
/// search, not an item up the bar, where UIKit moved it to the top after
/// a push and back.
///
///     | list …  | ☰  |
///     |         | ☎  |
///     |         | 🔍 |
///     |         |    |
///     |         | (+)|
///
/// The bar is the safe area's right; its circles keep 12 clear of the
/// screen's rounded edge, so the "+" is centred where they are, 48 wide
/// as they are, 16 off the foot or the safe area's foot where that is more.
public struct RailComposeLayout: Equatable, Sendable {
    public enum Metrics {
        /// The bar's circles' diameter.
        public static let size: CGFloat = 48
        /// What the bar's circles leave clear at the screen's right.
        public static let trailing: CGFloat = 12
        public static let bottom: CGFloat = 16
    }

    public var button: CGRect

    public init(size: CGSize, safeArea: LayoutInsets) {
        typealias M = Metrics
        let barLeft = size.width - safeArea.right
        let midX = barLeft + max(0, safeArea.right - M.trailing) / 2
        let y = size.height - max(safeArea.bottom, M.bottom) - M.size
        button = CGRect(x: midX - M.size / 2, y: y, width: M.size, height: M.size)
    }
}
