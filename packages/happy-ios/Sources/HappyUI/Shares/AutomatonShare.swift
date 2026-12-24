#if canImport(UIKit)
import HappyCore
import UIKit

/// What a conversation does when it is an automaton's (`HomeSnapshot.automata`):
/// its header offers Share… and Share Link…, and while it is on screen the
/// viewers stream names the automaton beside its conversation, which also
/// tells the server it was seen. One home doesn't know of is asked for once
/// (`SyncEngine.refreshAutomata`), as it may be one.
@MainActor
final class AutomatonShare {
    private let session: Session
    private let agentId: String
    private(set) var automaton: Automaton?
    private var watch: Watch?
    private var viewing: Task<Void, Never>?
    private var onScreen = false
    /// The header's button as last made, kept while the automaton is the same.
    private var item: UIBarButtonItem??
    /// Hears `automaton` change, so the header shows Share or doesn't.
    var changed: (() -> Void)?

    init(session: Session, agentId: String) {
        self.session = session
        self.agentId = agentId
        watch = session.watchHome { [weak self] home in self?.take(home) }
        let home = session.home
        if home.loaded, home.automata[agentId] == nil, !home.allRows.contains(where: { $0.agentId == agentId }) {
            Task { [engine = session.engine] in await engine.refreshAutomata() }
        }
    }

    // Not `isolated deinit` (see `Watch`).
    deinit { viewing?.cancel() }

    private func take(_ home: HomeSnapshot) {
        let next = home.automata[agentId]
        guard next != automaton else { return }
        let was = automaton?.id
        automaton = next
        item = nil
        if was != next?.id { viewing?.cancel(); viewing = nil }
        follow()
        changed?()
    }

    /// The conversation came on screen.
    func appeared() {
        onScreen = true
        follow()
    }

    /// It went off screen: the automaton is no longer looked at.
    func disappeared() {
        onScreen = false
        follow()
    }

    private func follow() {
        guard onScreen, let id = automaton?.id else {
            viewing?.cancel()
            viewing = nil
            return
        }
        guard viewing == nil else { return }
        Task { [engine = session.engine] in await engine.markShareSeen(.automaton(id)) }
        let store = session.engine.viewers
        // The conversation's own slot draws who is here; this only says the
        // automaton is looked at for as long as it iterates.
        viewing = Task {
            for await _ in await store.view(.automaton(id)) {}
        }
    }

    /// The header's button, with Share… where the person may share it and
    /// its link; nil when it is no automaton or offers neither.
    func barItem(from host: UIViewController) -> UIBarButtonItem? {
        if let item { return item }
        let made = makeItem(from: host)
        item = .some(made)
        return made
    }

    private func makeItem(from host: UIViewController) -> UIBarButtonItem? {
        guard let automaton else { return nil }
        let actions = ShareActions.actions(.automaton(automaton.id), title: automaton.name, canShare: automaton.canShare, agentId: agentId, session: session, from: host)
        guard let first = actions.first else { return nil }
        // Share's sheet at a tap, or a menu with People with Access… too.
        let item = actions.count == 1 ? UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), primaryAction: first)
            : UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: UIMenu(children: actions))
        item.accessibilityLabel = Strings.Shares.title
        item.accessibilityIdentifier = "automaton-share"
        return item
    }
}
#endif
