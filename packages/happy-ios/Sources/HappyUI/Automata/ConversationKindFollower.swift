#if canImport(UIKit)
import HappyCore
import UIKit

/// What a chat screen's conversation is (`ConversationKind`), as home knows
/// it now: decided at once where home or anything else says, else as the
/// automata are read. After `ConversationKind.patience` it shows without
/// being known; it is never taken for any agent's by waiting.
@MainActor
final class ConversationKindFollower {
    private(set) var kind: ConversationKind
    /// Hears `kind` change, the automaton itself included.
    var changed: (() -> Void)?
    private var watch: Watch?
    private var patience: Task<Void, Never>?
    private var evidence: ConversationEvidence
    private let session: Session
    private let agentId: String

    init(session: Session, agentId: String) {
        self.session = session
        self.agentId = agentId
        evidence = ConversationEvidence(automaton: session.namedAutomata[agentId])
        kind = .of(agentId, home: session.home, evidence: evidence)
        watch = session.watchHome { [weak self] home in
            guard let self else { return }
            take(.of(agentId, home: home, evidence: evidence))
        }
        guard kind == .undecided else { return }
        patience = Task { [weak self] in
            try? await Task.sleep(for: ConversationKind.patience)
            guard !Task.isCancelled else { return }
            self?.take(.unknown)
        }
    }

    /// The conversation as it is read: it may say what it is.
    func hear(_ chat: ChatSnapshot) {
        guard kind.isOpen || kind.isUnnamed, chat.loaded else { return }
        let before = evidence
        evidence.hear(chat)
        guard evidence != before else { return }
        take(.of(agentId, home: session.home, evidence: evidence))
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
