import Foundation
import HappyWire

/// What search looks for: everything, or one kind of thing, as desktop's
/// palette narrows it (happy-desktop `commandPaletteStore.ts`,
/// `searchStore.ts` `SCOPE_TYPES` and `commandPaletteResults.ts`
/// `scopedSections`).
extension Search {
    /// In the order they are offered.
    public enum Scope: String, CaseIterable, Sendable {
        case everything, channels, people, agents, artifacts

        public var label: String {
            switch self {
            case .everything: L.native_search_scopeEverything
            case .channels: L.native_search_scopeChannels
            case .people: L.native_search_scopePeople
            case .agents: L.native_search_scopeAgents
            case .artifacts: L.native_search_scopeArtifacts
            }
        }

        /// What a server with `searchV2` is asked for, so all of its answer
        /// goes to what is looked for; nil for every type. A `message` is a
        /// conversation's or a channel's: each scope keeps its own
        /// (`scope(_:)`).
        public var types: [String]? {
            switch self {
            case .everything: nil
            case .channels: ["channel", "message"]
            case .people: ["user"]
            case .agents: ["agent", "task", "bot", "automaton", "message"]
            case .artifacts: ["artifact", "document", "todo", "calendar_event"]
            }
        }

        /// How many results the computer is asked for.
        public var remoteLimit: Int { self == .everything ? Search.remoteLimit : Search.scopeLimit }

        /// How many found things the list shows, and how many of its own the
        /// phone offers.
        public var foundLimit: Int { self == .everything ? Search.foundLimit : Search.scopeLimit }

        /// Whether something of `kind` is listed.
        public func holds(_ kind: Scope?) -> Bool { self == .everything || self == kind }
    }

    /// How many a narrowed scope lists: desktop's `SCOPE_LIMIT`.
    public static let scopeLimit = 50

    /// The narrowed scope a result of the computer's belongs to (desktop's
    /// `hitScope`); nil for one only everything shows.
    public static func scope(_ result: Result) -> Scope? {
        switch result.type {
        case "channel": .channels
        case "message": result.agentId != nil ? .agents : result.channelId != nil ? .channels : nil
        case "user": .people
        case "agent", "task", "bot", "automaton": .agents
        case "artifact", "document", "todo", "calendar_event": .artifacts
        default: nil
        }
    }

    /// The narrowed scope something the phone holds belongs to (desktop's `rowScope`).
    public static func scope(_ found: Found) -> Scope? {
        switch found {
        case .row(let row):
            if row.kind == .session { return .agents }
            return switch row.targetKind {
            case "task", "bot", "agent", "automaton": .agents
            case MessagingRows.channelKind: .channels
            default: nil
            }
        case .automaton: return .agents
        case .artifact: return .artifacts
        case .surface, .space: return nil
        }
    }

    /// The `teammates` whose names answer `query`, best first, then by
    /// name; all of them, by name, for an empty one.
    public static func teammates(_ teammates: [TeamUser], query: String) -> [TeamUser] {
        let typed = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return teammates.filter { !$0.name.isEmpty }
            .compactMap { user in (typed ? rank(user.name, query) : 0).map { (rank: $0, user: user) } }
            .sorted { a, b in
                if a.rank != b.rank { return a.rank < b.rank }
                let order = a.user.name.localizedStandardCompare(b.user.name)
                return order == .orderedSame ? a.user.id < b.user.id : order == .orderedAscending
            }
            .map(\.user)
    }

    /// A person's key, as the computer keys a `user` result.
    public static func personKey(_ userId: String) -> String { "user:\(userId)" }
}
