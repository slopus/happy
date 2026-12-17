import Foundation
import HappyWire

/// Emoji reactions on one message (sidebar-folders-mentions-presence 8),
/// in agent conversations and channels alike: the list the server gave,
/// the reader's own emoji, and the message's reactions revision, which
/// each change moves on by one.
public struct MessageReactions: Equatable, Sendable, Codable {
    public struct Reactor: Equatable, Sendable, Codable {
        /// "user" or "agent".
        public var kind: String
        public var id: String

        public init(kind: String, id: String) {
            self.kind = kind
            self.id = id
        }
    }

    public struct Reaction: Equatable, Sendable, Codable {
        public var emoji: String
        public var count: Int
        /// The first 20, in the order they reacted.
        public var reactors: [Reactor]

        public init(emoji: String, count: Int, reactors: [Reactor] = []) {
            self.emoji = emoji
            self.count = count
            self.reactors = reactors
        }
    }

    /// One change an event tells of.
    public struct Change: Equatable, Sendable {
        public var reactor: Reactor
        public var emoji: String
        public var added: Bool

        public init(reactor: Reactor, emoji: String, added: Bool) {
            self.reactor = reactor
            self.emoji = emoji
            self.added = added
        }
    }

    /// What an event did to what is held.
    public enum Applied: Equatable, Sendable {
        /// The next revision: applied.
        case applied
        /// Old news: nothing changed.
        case stale
        /// Revisions were missed: the message's reactions are read again.
        case gap
    }

    /// The server's limits.
    public static let maxEmoji = 20
    public static let maxPerReactor = 3

    public var reactions: [Reaction]
    public var mine: [String]
    public var revision: Int

    public init(reactions: [Reaction] = [], mine: [String] = [], revision: Int = 0) {
        self.reactions = reactions
        self.mine = mine
        self.revision = revision
    }

    public var isEmpty: Bool { reactions.isEmpty }

    /// A message's fields as read: none without them (a message never
    /// reacted to carries none).
    public init?(reactions: [Reaction]?, mine: [String]?, revision: Int?) {
        guard let reactions, !reactions.isEmpty || (revision ?? 0) > 0 else { return nil }
        self.init(reactions: reactions, mine: mine ?? [], revision: revision ?? 0)
    }

    /// An event at `revision` with the whole list and its one change: the
    /// next one is applied, the reader's own emoji moved when the change is
    /// theirs (`me`).
    public mutating func apply(revision: Int, reactions: [Reaction], change: Change?, me: String?) -> Applied {
        guard revision > self.revision else { return .stale }
        guard revision == self.revision + 1 else { return .gap }
        self.reactions = reactions
        self.revision = revision
        if let change, change.reactor.kind == "user", change.reactor.id == me {
            if change.added { if !mine.contains(change.emoji) { mine.append(change.emoji) } } else { mine.removeAll { $0 == change.emoji } }
        }
        return .applied
    }

    /// The reader's own `emoji` added or taken back here at once, before
    /// the server answers; the revision stays, so the next event still
    /// applies over it.
    public mutating func toggle(_ emoji: String, me: String?) {
        let reactor = Reactor(kind: "user", id: me ?? "")
        if let at = mine.firstIndex(of: emoji) {
            mine.remove(at: at)
            guard let index = reactions.firstIndex(where: { $0.emoji == emoji }) else { return }
            reactions[index].count -= 1
            reactions[index].reactors.removeAll { $0 == reactor }
            if reactions[index].count <= 0 { reactions.remove(at: index) }
        } else {
            mine.append(emoji)
            if let index = reactions.firstIndex(where: { $0.emoji == emoji }) {
                reactions[index].count += 1
                if reactions[index].reactors.count < 20 { reactions[index].reactors.append(reactor) }
            } else {
                reactions.append(Reaction(emoji: emoji, count: 1, reactors: [reactor]))
            }
        }
    }

    /// Whether the reader may add `emoji` now: the server refuses a 21st
    /// emoji on a message and a 4th of the reader's own.
    public func admits(_ emoji: String) -> Bool {
        if mine.contains(emoji) { return true }
        if mine.count >= Self.maxPerReactor { return false }
        return reactions.contains { $0.emoji == emoji } || reactions.count < Self.maxEmoji
    }

    /// The emoji the person picks from when holding a message.
    public static let quick = ["👍", "❤️", "😂", "🎉", "🙏", "👀"]
}

/// What a reaction's `PUT`, `DELETE` and `GET` answer.
public struct ReactionsAnswer: Decodable, Equatable, Sendable {
    public var reactions: [MessageReactions.Reaction]
    public var myReactions: [String]
    public var reactionsRevision: Int?

    public var held: MessageReactions { MessageReactions(reactions: reactions, mine: myReactions, revision: reactionsRevision ?? 0) }
}

extension MessageReactions.Change {
    /// An event's `change`.
    public init?(_ value: JSONValue?) {
        guard let value, let kind = value["reactor"]?["kind"]?.stringValue, let id = value["reactor"]?["id"]?.stringValue,
              let emoji = value["emoji"]?.stringValue, let added = value["added"]?.boolValue else { return nil }
        self.init(reactor: .init(kind: kind, id: id), emoji: emoji, added: added)
    }
}

extension MessageReactions {
    /// An event's whole list.
    public static func reactions(_ value: JSONValue?) -> [Reaction]? {
        guard let value, let data = try? JSONEncoder().encode(value) else { return nil }
        return try? JSONDecoder().decode([Reaction].self, from: data)
    }
}
