#if canImport(UIKit)
import UIKit

/// A screen that composes: home's bar opens an empty chat over itself, and
/// a chat asked to (it has no button for it: compose is home's alone) puts
/// an empty chat in its own place. The bar's button calls `compose()` and
/// nothing else; what it opens is the screen's business.
@MainActor
protocol ComposeHosting: UIViewController {
    func compose()
}

/// A screen on the way from compose to what it opens: the New Tab page and
/// its pickers. It stands under the next step, so Back comes back to it, and
/// leaves the stack once a real destination is reached: a channel, a place,
/// a thread whose first message is sent.
@MainActor
protocol ComposeStep: UIViewController {}

@MainActor
enum ComposeNavigation {
    /// `stack` without the steps of compose at its end.
    static func leaving(_ stack: [UIViewController]) -> [UIViewController] {
        var stack = stack
        while stack.last is any ComposeStep { stack.removeLast() }
        return stack
    }

    /// `screen`, opened over compose's steps, has become a destination: they
    /// go from under it, and nothing on screen moves. A push or a pop on its
    /// way is waited for, and one that leaves `screen` leaves the stack be.
    static func arrived(at screen: UIViewController) {
        guard let navigation = screen.navigationController, let index = navigation.viewControllers.firstIndex(of: screen) else { return }
        let under = Array(navigation.viewControllers[..<index])
        let kept = leaving(under)
        guard kept.count != under.count else { return }
        if let coordinator = navigation.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { _ in
                DispatchQueue.main.async { arrived(at: screen) }
            }
            return
        }
        navigation.setViewControllers(kept + navigation.viewControllers[index...], animated: false)
        // The screen shown is the same, so UIKit says nothing of it: a main
        // panel's root may have changed.
        if let top = navigation.topViewController { navigation.delegate?.navigationController?(navigation, didShow: top, animated: false) }
    }

    /// `chat` in place of `current`, which goes: the stack stays as deep,
    /// so Back still leads to what was under `current` (home), compose's
    /// steps gone with it (`ComposeStep`). UIKit
    /// slides it in as a push, and its own swipe back works as on any
    /// screen. `keyboard` false brings it in with the keyboard down, as
    /// new work opens.
    static func replace(_ current: UIViewController, with chat: UIViewController, keyboard: Bool = true, traits: UITextInputTraits? = nil, keyboardUp: Bool = false) {
        guard let navigation = current.navigationController,
              let index = navigation.viewControllers.firstIndex(of: current) else { return }
        // A screen still coming or going: the last word goes to it.
        guard navigation.transitionCoordinator == nil else { return }
        var stack = leaving(Array(navigation.viewControllers.prefix(index)))
        stack.append(chat)
        guard keyboard, chat is KeyboardPushed else {
            current.view.endEditing(true)
            return navigation.setViewControllers(stack, animated: true)
        }
        // The keyboard first, then the push in its frame (`KeyboardPush`);
        // a composer that has it hands it to the stand-in, so it stays up.
        KeyboardPush.push(chat, on: navigation, traits: traits, keyboardUp: keyboardUp) { $0.setViewControllers(stack, animated: true) }
    }
}
#endif
