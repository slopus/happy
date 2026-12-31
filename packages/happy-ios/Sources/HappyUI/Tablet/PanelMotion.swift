#if canImport(UIKit)
import UIKit

/// How panels change places: one curve for every width that changes by
/// itself, and a dissolve where a screen goes from one stack to another,
/// which nothing slides between.
@MainActor
enum PanelMotion {
    static let duration: TimeInterval = 0.3

    /// `changes`, laid out as they are made, eased where `view` is on
    /// screen; at once under Reduce Motion.
    static func animate(in view: UIView?, _ changes: @escaping () -> Void, done: @escaping () -> Void = {}) {
        guard view?.window != nil, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            done()
            return
        }
        UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState, .allowUserInteraction], animations: changes) { _ in done() }
    }

    /// What `view` shows dissolves into what it is changed to before this
    /// turn of the run loop ends. Nothing is put over it: touches, the
    /// keyboard and what is typed go on.
    static func fade(_ view: UIView?) {
        guard let view, view.window != nil else { return }
        let fade = CATransition()
        fade.type = .fade
        fade.duration = duration
        fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        view.layer.add(fade, forKey: kCATransition)
    }
}
#endif
