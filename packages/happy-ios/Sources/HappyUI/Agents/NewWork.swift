#if canImport(UIKit)
import HappyCore
import UIKit

/// A screen that brings its own push (as it comes in) and pop (as it goes)
/// with the screen under it; nil leaves UIKit's slide. The stack's delegate
/// asks it.
@MainActor
protocol NavigationTransitionProviding: AnyObject {
    func navigationTransition(_ operation: UINavigationController.Operation, other: UIViewController) -> UIViewControllerAnimatedTransitioning?
}

/// New work's screen, as the New Tab page's Thread opens it, and whatever
/// already says it is a thread: the empty conversation, named "New", with
/// what it will be (Task or Bot, and a name) in its middle (`NewWorkPanel`)
/// or the server's home cards. The keyboard comes up with it for a thread
/// to be typed (`keyboard`), unless home cards show, which it would cover,
/// and for an ask typed in for the person to finish; opened on the "+"
/// sheet, after the first pick. Nothing is made until its first message,
/// which makes the task or bot in place (`NewTask`).
@MainActor
enum NewWork {
    /// `prefill` is an ask typed in for the person, unsent (`ChatPrefill`);
    /// `saying`, words said into home's microphone, sent as it opens.
    /// Words kept from when it was last open are read first, so its first
    /// frame has them and nothing on it moves for them.
    static func chat(_ session: Session, task: NewTask, library: Bool = false, prefill: ChatPrefill? = nil, saying: String? = nil, keyboard: Bool = false) async -> ChatViewController {
        let chat = ChatViewController(session: session, agentId: task.agentId, title: Strings.untitled, spaceId: nil, intro: nil, newTask: task, prefill: prefill, saying: saying)
        let types = keyboard && (task.choice.isPrivate || session.homeCards.cards.isEmpty)
        chat.focusesOnOpen = !library && saying == nil && (prefill != nil || types)
        chat.focusesAfterPick = library
        chat.openingDraft = await session.drafts.draft(task.agentId)
        return chat
    }

    /// `chat` over the stack's top screen: with the keyboard, both in one
    /// motion (`KeyboardPush`), where it opens with one.
    static func push(_ chat: ChatViewController, on navigation: UINavigationController) {
        guard chat.focusesOnOpen else { return navigation.pushViewController(chat, animated: true) }
        KeyboardPush.push(chat, on: navigation, traits: chat.card.textView)
    }
}
#endif
