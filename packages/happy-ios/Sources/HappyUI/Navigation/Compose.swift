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

@MainActor
enum ComposeNavigation {
    /// `chat` in place of `current`, which goes: the stack stays as deep,
    /// so Back still leads to what was under `current` (home). UIKit
    /// slides it in as a push, and its own swipe back works as on any
    /// screen. `keyboard` false brings it in with the keyboard down, as
    /// new work opens.
    static func replace(_ current: UIViewController, with chat: UIViewController, keyboard: Bool = true, traits: UITextInputTraits? = nil, keyboardUp: Bool = false) {
        guard let navigation = current.navigationController,
              let index = navigation.viewControllers.firstIndex(of: current) else { return }
        // A screen still coming or going: the last word goes to it.
        guard navigation.transitionCoordinator == nil else { return }
        var stack = Array(navigation.viewControllers.prefix(index))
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
