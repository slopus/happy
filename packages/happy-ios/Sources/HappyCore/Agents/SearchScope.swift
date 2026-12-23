import Foundation

/// One kind of thing search narrows to, as desktop's ⌘K palette's tabs
/// (happy-desktop `CommandPaletteScope`): everything, or only channels,
/// people, agents or artifacts. Search opens on everything each time; a
/// narrowed scope lists only its kind, the computer is asked only for its
/// result types where it can be (`searchV2`), and what it adds of other
/// kinds is left out on the phone. Projects, Spaces, Surfaces and vaults'
/// files are found only under everything.
extension Search {
    public enum Scope: String, CaseIterable, Equatable, Sendable {
        case everything
        case channels
        case people
        case agents
        case artifacts

        /// What its tab, and the heading over what it lists, say.
        public var label: String {
            switch self {
            case .everything: L.search_scopeEverything
            case .channels: L.search_scopeChannels
            case .people: L.search_scopePeople
            case .agents: L.search_scopeAgents
            case .artifacts: L.search_scopeArtifacts
            }
        }

        /// The result types a `searchV2` search names under it (desktop's
        /// `SCOPE_TYPES`), so the whole answer goes to its kind; nil for
        /// everything, asked as it always was. A `message` is a chat's or
        /// a channel's, and only its own are kept (`admits`).
        public var types: [String]? {
            switch self {
            case .everything: nil
            case .channels: ["channel", "message"]
            case .people: ["user"]
            case .agents: ["agent", "task", "bot", "automaton", "message"]
            case .artifacts: ["artifact", "document", "todo", "calendar_event"]
            }
        }

        /// Whether the computer's `result` is of its kind (desktop's
        /// `hitScope`): a message with no agent is a channel's, one with
        /// an agent a chat's.
        public func admits(_ result: Result) -> Bool {
            switch self {
            case .everything: true
            case .channels: result.type == "channel" || (result.type == "message" && result.agentId == nil)
            case .people: result.type == "user"
            case .agents: ["agent", "task", "bot", "automaton"].contains(result.type) || (result.type == "message" && result.agentId != nil)
            case .artifacts: ["artifact", "document", "todo", "calendar_event"].contains(result.type)
            }
        }

        /// Whether something the phone found is of its kind (desktop's
        /// `rowScope`, by what it opens): a conversation, a task, a bot or
        /// an automaton is an agent; a channel or a DM a channel; an
        /// artifact an artifact; a teammate a person. A Space, a Surface
        /// or a project's folder is only everything's.
        public func admits(_ found: Found) -> Bool {
            self == .everything || Self.of(found) == self
        }

        static func of(_ found: Found) -> Scope? {
            switch found {
            case .row(let row):
                if row.kind == .session { return .agents }
                switch row.targetKind {
                case MessagingRows.channelKind: return .channels
                case "task", "bot", "agent", "automaton": return row.agentId == nil ? nil : .agents
                default: return nil
                }
            case .automaton: return .agents
            case .artifact: return .artifacts
            case .person: return .people
            case .surface, .space: return nil
            }
        }
    }

    /// How many things a narrowed scope lists of its own, before what the
    /// computer adds: desktop's `SCOPE_LIMIT`.
    public static let scopeLimit = 50
}
