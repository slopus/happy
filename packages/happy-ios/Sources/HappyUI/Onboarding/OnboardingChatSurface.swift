#if canImport(UIKit)
import HappyLayout
import UIKit

/// The one surface of everything the agent says, shows or offers in the
/// onboarding chat, and of the field: its bubbles, the dots, the cards, the
/// options, the grounds the looks and pictures lie on. Round by itself
/// (`radius`), or as the view it fills is.
final class OnboardingChatSurface: UIVisualEffectView {
    init(radius: CGFloat? = nil) {
        super.init(effect: UIBlurEffect(style: .systemThinMaterial))
        isUserInteractionEnabled = false
        guard let radius else { return }
        clipsToBounds = true
        cornerConfiguration = .corners(radius: .fixed(Double(radius)))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

extension UICornerConfiguration {
    static func chatRun(above: Bool, below: Bool, mine: Bool = false) -> UICornerConfiguration {
        typealias M = OnboardingChatLayout.Metrics
        let round = UICornerRadius.fixed(Double(M.radius)), joined = UICornerRadius.fixed(Double(M.joinedRadius))
        let top = above ? joined : round, bottom = below ? joined : round
        return mine ? .corners(topLeftRadius: round, topRightRadius: top, bottomLeftRadius: round, bottomRightRadius: bottom)
            : .corners(topLeftRadius: top, topRightRadius: round, bottomLeftRadius: bottom, bottomRightRadius: round)
    }
}

extension UIView {
    /// The corners of a bubble or a card: the chat's radius, and the joined
    /// one on its sender's side where it meets the rest of its run. `mine`:
    /// the person's, whose side is the trailing one.
    func joinCorners(above: Bool, below: Bool, mine: Bool = false) {
        cornerConfiguration = .chatRun(above: above, below: below, mine: mine)
    }

    /// What a bubble or card arrives from: a little smaller, out of its sender's bottom corner.
    func shrinkToArrive(mine: Bool) {
        let scale = OnboardingChatLayout.Motion.arrivingScale
        let x = bounds.width * (1 - scale) / 2, y = bounds.height * (1 - scale) / 2
        transform = CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: mine ? x : -x, ty: y)
    }
}

/// The onboarding chat's motion (`OnboardingChatLayout.Motion`) in UIKit's words.
@MainActor
enum OnboardingChatMotion {
    typealias Motion = OnboardingChatLayout.Motion

    /// What moves or grows, on the chat's one curve.
    static func mover(_ duration: TimeInterval = Motion.move) -> UIViewPropertyAnimator {
        let animator = UIViewPropertyAnimator(duration: duration, controlPoint1: Motion.curve.0, controlPoint2: Motion.curve.1)
        animator.isUserInteractionEnabled = true
        return animator
    }

    /// A fade: what is offered coming in, anything leaving, a control's state.
    static func fade(_ duration: TimeInterval, delay: TimeInterval = 0, _ change: @escaping () -> Void, then done: (() -> Void)? = nil) {
        UIView.animate(withDuration: duration, delay: delay,
                       options: [.allowUserInteraction, .beginFromCurrentState, .curveEaseOut, .overrideInheritedDuration, .overrideInheritedCurve],
                       animations: change, completion: done.map { done in { _ in done() } })
    }

    /// A press, a tick, the looks' ring.
    static func change(_ change: @escaping () -> Void) { fade(Motion.change, change) }
}
#endif
