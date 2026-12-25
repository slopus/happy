#if canImport(UIKit)
import HappyCore
import UIKit

// What the person visits, for the new sidebar (happy-cluster
// `docs/sidebar-layout.md`, `POST /v0/sidebar/entries/open`): every screen
// that shows something the sidebar can hold says so once, as it loads, so
// every way of opening it counts alike: its row, search, a message's link,
// a deep link, a notification, the Projects section. The server adds what
// stands nowhere in the sidebar and ignores what it keeps no item for.

/// What a screen shows, as the sidebar keys it.
enum SidebarVisit: Equatable {
    /// `task:<id>`, `channel:<id>`, `project:<id>`, `nav:plugins`, `artifact:<id>` …
    case item(String)
    /// A conversation: the bot, task or automaton home lists it as
    /// (`SyncEngine.visitedConversation`).
    case conversation(agentId: String)
}

extension UIViewController {
    /// The person opened `visit` on this screen; called from `viewDidLoad`.
    func sidebarVisited(_ visit: SidebarVisit?, session: Session?) {
        guard let visit, let engine = session?.engine else { return }
        switch visit {
        case .item(let key): Task { await engine.visited(key) }
        case .conversation(let agentId): Task { await engine.visitedConversation(agentId) }
        }
    }
}
#endif
