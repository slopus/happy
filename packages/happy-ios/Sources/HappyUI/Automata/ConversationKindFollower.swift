#if canImport(UIKit)
import HappyCore
import UIKit

/// What a chat screen's conversation is (`ConversationKind`), as home knows
/// it now: decided at once where home knows, else as the automata are read,
/// and after `ConversationKind.patience` any other agent's.
@MainActor
final class ConversationKindFollower {
    private(set) var kind: ConversationKind
    /// Hears `kind` change, the automaton itself included.
    var changed: (() -> Void)?
    private var watch: Watch?
    private var patience: Task<Void, Never>?

    init(session: Session, agentId: String) {
        kind = .of(agentId, home: session.home)
        watch = session.watchHome { [weak self] home in self?.take(.of(agentId, home: home)) }
        guard kind == .undecided else { return }
        patience = Task { [weak self] in
            try? await Task.sleep(for: ConversationKind.patience)
            guard !Task.isCancelled else { return }
            self?.take(.agent)
        }
    }

    // Not `isolated deinit` (see `Watch`).
    deinit { patience?.cancel() }

    private func take(_ next: ConversationKind) {
        let next = kind.followed(by: next)
        guard next != kind else { return }
        kind = next
        patience?.cancel()
        patience = nil
        changed?()
    }

    func stop() {
        watch?.invalidate()
        patience?.cancel()
    }
}

extension Automaton {
    /// Who signs its replies in its chat.
    var author: ChatAuthor { ChatAuthor(id: id, name: name, mark: AutomationListItems.face(self)) }
}
#endif
