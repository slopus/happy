import Foundation

/// What a conversation opens as, decided from its agent alone, so every way
/// in (the Automations page, search, a share, a notification, a link, a chat
/// read ahead) opens the same screen.
public enum ConversationKind: Equatable, Sendable {
    /// An automaton's: its replies alone and its canvas.
    case automation(Automaton)
    /// Any other agent's: the whole transcript and its controls.
    case agent
    /// Not known yet: the automata are still being read, and nothing says
    /// what it is. Nothing of the conversation is shown meanwhile.
    case undecided
    /// Not known, and nothing more to wait for now: the automata could not
    /// be read (offline, slow). The transcript shows, without the controls
    /// an automation's chat has none of, until they are read.
    case unknown

    public var automaton: Automaton? {
        if case .automation(let automaton) = self { return automaton }
        return nil
    }

    /// An automation's whose name isn't known yet: its conversation says it.
    public var isUnnamed: Bool { automaton.map { $0.isHint && $0.name.isEmpty } ?? false }

    /// Neither an automation's nor any other agent's for certain.
    public var isOpen: Bool { self == .undecided || self == .unknown }

    /// What an open screen is once `next` is read after this: an
    /// automation's chat never turns into the whole transcript while it is
    /// open (its list may lose it, hidden from the person), and what was
    /// decided is never undecided again.
    public func followed(by next: ConversationKind) -> ConversationKind {
        switch (self, next) {
        // What only its transcript or its share told, over what the list did.
        case (.automation(let known), .automation(let hint)) where hint.isHint && !known.isHint: self
        case (_, .automation): next
        case (.undecided, _), (.unknown, .agent): next
        default: self
        }
    }

    /// How long a screen shows nothing of a conversation it can't tell yet.
    public static let patience: Duration = .seconds(2)

    public static func of(_ agentId: String, home: HomeSnapshot, evidence: ConversationEvidence = .init()) -> ConversationKind {
        if let automaton = home.automata[agentId] ?? home.automataArchived[agentId] { return .automation(automaton) }
        // What was shared with the person names the automaton it is.
        for share in home.shares where share.agentId == agentId {
            if case .automaton(let id) = share.item { return .automation(.hint(id: id, name: share.title, agentId: agentId)) }
        }
        let rows = (home.allRows + home.unjoinedTasks).filter { $0.agentId == agentId }
        if let row = rows.first(where: { $0.targetKind == "automaton" }) {
            return .automation(.hint(id: row.targetId ?? "", name: row.label, agentId: agentId))
        }
        if var named = evidence.automaton {
            // Opened by its ID alone (the inbox): its conversation says its name.
            if named.name.isEmpty { named.name = evidence.title ?? "" }
            return .automation(named)
        }
        // Any other row of its own on home says it is a bot's, a task's or a project's.
        if !rows.isEmpty { return .agent }
        if evidence.repliesAsAutomaton { return .automation(.hint(id: "", name: evidence.title ?? "", agentId: agentId)) }
        if evidence.isChild || evidence.wasOrdinary { return .agent }
        if home.automataSettled { return .agent }
        return home.automataMissed ? .unknown : .undecided
    }
}

/// What else than home says about a conversation, for one opened before the
/// automata are read, or without a connection.
public struct ConversationEvidence: Equatable, Sendable {
    /// What it was opened from named its automaton (the inbox, a search).
    public var automaton: Automaton?
    /// Its transcript holds calls only an automaton's own agent makes.
    public var repliesAsAutomaton = false
    /// Another agent made it; an automaton's own agent is nobody's.
    public var isChild = false
    /// It opened on this phone before, once the automata were read, as no automaton's.
    public var wasOrdinary = false
    /// The conversation's own title, which is its automaton's name.
    public var title: String?

    public init(automaton: Automaton? = nil, repliesAsAutomaton: Bool = false, isChild: Bool = false, wasOrdinary: Bool = false, title: String? = nil) {
        self.automaton = automaton; self.repliesAsAutomaton = repliesAsAutomaton; self.isChild = isChild; self.wasOrdinary = wasOrdinary; self.title = title
    }

    /// With what its conversation says as it is read.
    public mutating func hear(_ chat: ChatSnapshot) {
        if !repliesAsAutomaton { repliesAsAutomaton = AutomatonTranscript.isAutomatons(chat.items) }
        if chat.parentAgentId != nil { isChild = true }
        if chat.wasOrdinary { wasOrdinary = true }
        if let title = chat.title { self.title = title }
    }
}

extension Automaton {
    /// One known by less than its record, until the automata are read.
    public static func hint(id: String, name: String, agentId: String) -> Automaton {
        var hint = Automaton(id: id, name: name, agentId: agentId)
        hint.isHint = true
        return hint
    }
}
