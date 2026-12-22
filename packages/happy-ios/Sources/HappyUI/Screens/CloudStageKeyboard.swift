#if canImport(UIKit)
import UIKit
import UltraView

/// A Cloud step's keyboard, put away by a finger as the chat's is
/// (`ChatUltraKeyboard`), through UltraView's own keyboard integration
/// (`KeyboardDismissalController`).
///
/// A finger dragging down over the step carries the keyboard once it
/// reaches it: the controller moves the keyboard, and the step lays itself
/// out at once around where it is, its actions riding it. Let go of, the
/// keyboard goes down or back up on the controller's motion, and the step
/// goes with it in the same time, on the same curve. While the keyboard is
/// up the step's scroll doesn't bounce: a finger pulling down on a step
/// scrolled to its top moves only the keyboard and what rides it, never
/// the whole step away from them. Where the controller can't drive the
/// keyboard (a floating, split or undocked one), the scroll keeps the
/// system's interactive dismissal.
///
/// It works only while the step shows: `activate()` once it is in its
/// window, `deactivate()` once it has gone.
@MainActor
final class CloudStageKeyboard: NSObject {
    /// The controller moved the keyboard.
    struct Change {
        /// The keyboard's top in the step's view; its bottom edge or below
        /// once it is down.
        var top: CGFloat
        /// A finger has it: the step follows at once.
        var dragging: Bool
        /// Its release or return, not started, for the step's layout to
        /// join; nil: at once.
        var motion: UIViewPropertyAnimator?
    }

    private weak var view: UIView?
    private weak var scroll: UIScrollView?
    private let changed: (Change) -> Void
    /// What rides on the keyboard's top (the onboarding chat's text bar),
    /// so a finger reaching the screen's foot with it dismisses.
    private let accessoryHeight: () -> CGFloat
    private var dismissal: KeyboardDismissalController?
    /// The controller sets the keyboard mode of an UltraView scroll, which
    /// a step's isn't: it sets this stand-in's, never in a window, and the
    /// step's scroll takes it from there (`refresh`).
    private let modeScroll = UltraScrollView(engineMode: .uiKit)
    /// A finger or a release owns the keyboard.
    var isDriving: Bool { dismissal?.isDriving ?? false }

    init(view: UIView, scroll: UIScrollView, accessoryHeight: @escaping () -> CGFloat = { 0 }, changed: @escaping (Change) -> Void) {
        self.view = view
        self.scroll = scroll
        self.accessoryHeight = accessoryHeight
        self.changed = changed
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(keyboardDidShow(_:)), name: UIResponder.keyboardDidShowNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardDidHide(_:)), name: UIResponder.keyboardDidHideNotification, object: nil)
    }

    /// The step is in its window: the controller starts.
    func activate() {
        guard dismissal == nil, let view else { return }
        dismissal = KeyboardDismissalController(
            scrollView: modeScroll, coordinateView: view,
            accessoryHeight: { [weak self] in Double(self?.accessoryHeight() ?? 0) },
            restingHeight: { [weak view] in Double(view?.safeAreaInsets.bottom ?? 0) },
            hasInput: { [weak view] in view.map(Self.holdsFirstResponder) ?? false },
            update: { [weak self] update in self?.driven(update) }
        )
        refresh()
    }

    /// The step has gone: the controller lets go of the keyboard and the
    /// window.
    func deactivate() {
        dismissal?.invalidate()
        dismissal = nil
        refresh()
    }

    /// A navigation away while a finger or a release has the keyboard: it
    /// goes at once.
    func dismissImmediately() {
        dismissal?.dismissImmediately()
    }

    /// After the step's layout: the controller finds the keyboard and the
    /// window again, and the scroll takes the mode it leaves.
    func refresh() {
        dismissal?.refresh()
        guard let scroll else { return }
        let drives = dismissal?.isAvailable ?? false
        // Not yet made, or gone: the system's own, as any scroll's.
        let mode = dismissal == nil ? UIScrollView.KeyboardDismissMode.interactive : modeScroll.keyboardDismissMode
        if scroll.keyboardDismissMode != mode { scroll.keyboardDismissMode = mode }
        if scroll.bounces == drives { scroll.bounces = !drives }
    }

    /// A keyboard notification, before the step's own handling: true when
    /// the controller takes it, as its motion already carries the step.
    func handle(_ notification: Notification) -> Bool {
        dismissal?.handle(notification) ?? false
    }

    @objc private func keyboardDidShow(_ notification: Notification) { refresh() }

    @objc private func keyboardDidHide(_ notification: Notification) {
        dismissal?.handle(notification)
        refresh()
    }

    /// The controller's update, applied before it returns, as its contract
    /// asks.
    private func driven(_ update: KeyboardDismissalUpdate) {
        guard let view else { return }
        let top = view.bounds.maxY - CGFloat(update.height)
        if update.phase == .tracking { return changed(Change(top: top, dragging: true, motion: nil)) }
        changed(Change(top: top, dragging: false, motion: Self.motion(update.transition)))
        refresh()
    }

    /// The keyboard's motion as UIKit plays it: its release's spring, its
    /// return's curve, or its own show's spring.
    private static func motion(_ transition: ListTransition) -> UIViewPropertyAnimator? {
        guard transition.duration > 0 else { return nil }
        let timing: UITimingCurveProvider = switch transition.curve {
        // UltraView's keyboard spring: critically damped, as the keyboard's own.
        case .keyboardSpring: UISpringTimingParameters(mass: 1, stiffness: 555.027, damping: 47.118, initialVelocity: .zero)
        case .bezier(let x1, let y1, let x2, let y2): UICubicTimingParameters(controlPoint1: CGPoint(x: x1, y: y1), controlPoint2: CGPoint(x: x2, y: y2))
        default: UICubicTimingParameters(animationCurve: .easeInOut)
        }
        let animator = UIViewPropertyAnimator(duration: transition.duration, timingParameters: timing)
        animator.isUserInteractionEnabled = true
        return animator
    }

    /// Whether the field the keyboard types in is on the step.
    private static func holdsFirstResponder(_ view: UIView) -> Bool {
        view.isFirstResponder || view.subviews.contains(where: holdsFirstResponder)
    }
}
#endif
