import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The cover over home while a walk's step comes up: the gradient
/// edge to edge, and the bar where the walk's own is, under the status
/// bar and across the whole screen as a navigation controller's is (it
/// keeps its items off the safe area's sides itself), so its title (the
/// switcher, while the phone has another account) stands where the
/// steps' does.
public struct OnboardingCoverLayout: Equatable, Sendable {
    public var gradient: CGRect
    public var bar: CGRect

    /// `barHeight`: the navigation bar's measured height.
    public init(size: CGSize, safeArea: LayoutInsets, barHeight: CGFloat) {
        gradient = CGRect(origin: .zero, size: size)
        bar = CGRect(x: 0, y: safeArea.top, width: size.width, height: barHeight)
    }
}
