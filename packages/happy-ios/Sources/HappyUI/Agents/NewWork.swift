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

/// New work's screen, as home's compose opens it: the empty conversation,
/// named "New", with what it will be (Task or Bot, and a name) in its
/// middle (`NewWorkPanel`) or the New Tab page's cards. It opens with the
/// keyboard down, its cards in full view (Steve); the keyboard comes up
/// with it only for an ask typed in for the person to finish, or after
/// the first pick when it opens on the "+" sheet. Nothing is made until
/// its first message, which makes the task or bot in place (`NewTask`).
@MainActor
enum NewWork {
    /// `prefill` is an ask typed in for the person, unsent (`ChatPrefill`);
    /// `saying`, words said into home's microphone, sent as it opens.
    /// Words kept from when it was last open are read first, so its first
    /// frame has them and nothing on it moves for them.
    static func chat(_ session: Session, task: NewTask, library: Bool = false, prefill: ChatPrefill? = nil, saying: String? = nil) async -> ChatViewController {
        let chat = ChatViewController(session: session, agentId: task.agentId, title: Strings.untitled, spaceId: nil, intro: nil, newTask: task, prefill: prefill, saying: saying)
        chat.focusesOnOpen = !library && saying == nil && prefill != nil
        chat.focusesAfterPick = library
        chat.openingDraft = await session.drafts.draft(task.agentId)
        return chat
    }
}
#endif
