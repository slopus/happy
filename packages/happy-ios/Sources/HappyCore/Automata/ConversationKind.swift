import Foundation

/// What a conversation opens as, decided from its agent alone, so every way
/// in (the Automations page, search, a share, a notification, a link, a chat
/// read ahead) opens the same screen.
public enum ConversationKind: Equatable, Sendable {
    /// An automaton's: its replies alone and its canvas.
    case automation(Automaton)
    /// Any other agent's: the whole transcript and its controls.
    case agent
    /// Not known yet: the automata are still being read, and home knows no
    /// other row for it. Nothing of the conversation is shown meanwhile.
    case undecided

    public var automaton: Automaton? {
        if case .automation(let automaton) = self { return automaton }
        return nil
    }

    /// What an open screen is once `next` is read after this: an
    /// automation's chat never turns into the whole transcript while it is
    /// open (its list may lose it, hidden from the person), and what was
    /// decided is never undecided again.
    public func followed(by next: ConversationKind) -> ConversationKind {
        switch (self, next) {
        case (_, .automation): next
        case (.undecided, _): next
        default: self
        }
    }

    /// How long a screen stays undecided before it opens as any agent's, so
    /// a chat never waits on a list that doesn't come.
    public static let patience: Duration = .seconds(6)

    public static func of(_ agentId: String, home: HomeSnapshot) -> ConversationKind {
        if let automaton = home.automata[agentId] ?? home.automataArchived[agentId] { return .automation(automaton) }
        // A row of its own on home says it is a bot's, a task's or a
        // project's; an automaton shared with the person has one too, which
        // says only that its automaton is yet to be read.
        let rows = home.allRows + home.unjoinedTasks
        if rows.contains(where: { $0.agentId == agentId && $0.targetKind != "automaton" }) { return .agent }
        return home.automataSettled ? .agent : .undecided
    }
}
