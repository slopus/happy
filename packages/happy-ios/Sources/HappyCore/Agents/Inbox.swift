import Foundation
import HappyWire

/// One thing in the person's inbox (sidebar-folders-mentions-presence 12):
/// a mention of them, or someone's reaction to or pin of a message they
/// wrote. Written for them alone; its `excerpt` is the message's first
/// words, taken when written. Any other kind (a folder shared, from
/// before folders went) is left out.
public struct InboxEntry: Decodable, Equatable, Sendable {
    public enum Kind: String, Decodable, Sendable {
        case mention, reaction, pin
    }

    /// Who did it: a person (`user`) or an agent.
    public struct Actor: Decodable, Equatable, Sendable {
        public var kind: String
        public var id: String
    }

    /// Where the message is.
    public enum Conversation: Decodable, Equatable, Sendable {
        case agent(agentId: String, taskId: String?, automatonId: String? = nil)
        case channel(channelId: String)

        private enum Keys: String, CodingKey { case kind, agentId, taskId, automatonId, channelId }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            switch try c.decode(String.self, forKey: .kind) {
            case "agent": self = .agent(agentId: try c.decode(String.self, forKey: .agentId), taskId: try c.decodeIfPresent(String.self, forKey: .taskId),
                                                   automatonId: (try? c.decodeIfPresent(String.self, forKey: .automatonId)) ?? nil)
            case "channel": self = .channel(channelId: try c.decode(String.self, forKey: .channelId))
            case let kind: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown conversation \(kind)")
            }
        }
    }

    public var id: String
    public var kind: Kind
    public var actor: Actor
    public var conversation: Conversation?
    public var messageId: String?
    public var emoji: String?
    public var excerpt: String?
    /// Epoch milliseconds.
    public var createdAt: Double
    public var readAt: Double?

    public var unread: Bool { readAt == nil }
}

/// The inbox as a screen holds it: newest first, pages read on with
/// `nextBefore`, and the server's unread count (up to 99), kept current
/// by the person's `inbox.*` events.
public struct InboxList: Equatable, Sendable {
    public private(set) var entries: [InboxEntry] = []
    public private(set) var unread = 0
    public private(set) var nextBefore: String?
    /// The first page has come.
    public private(set) var loaded = false

    /// The server counts no further.
    public static let unreadCap = 99
    public static let created = "inbox.created"
    public static let updated = "inbox.updated"

    public init() {}

    /// One page of `GET /v0/inbox`; an entry they share keeps the page's.
    public struct Page: Decodable, Equatable, Sendable {
        public var entries: [InboxEntry]
        public var unread: Int
        public var nextBefore: String?

        private enum Keys: String, CodingKey { case entries, unread, nextBefore }

        public init(entries: [InboxEntry], unread: Int, nextBefore: String?) {
            self.entries = entries
            self.unread = unread
            self.nextBefore = nextBefore
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            // A kind this build doesn't know is left out, never the page.
            entries = try c.decode([Lossy<InboxEntry>].self, forKey: .entries).compactMap(\.value)
            unread = try c.decodeIfPresent(Int.self, forKey: .unread) ?? 0
            nextBefore = try c.decodeIfPresent(String.self, forKey: .nextBefore)
        }
    }

    /// The first page, read again: it takes the list's place, and the
    /// pages read on after it go (they are read on again from it).
    public mutating func first(_ page: Page) {
        entries = page.entries
        unread = page.unread
        nextBefore = page.nextBefore
        loaded = true
    }

    /// The page after the last one.
    public mutating func next(_ page: Page) {
        let held = Set(entries.map(\.id))
        entries += page.entries.filter { !held.contains($0.id) }
        unread = page.unread
        nextBefore = page.nextBefore
    }

    /// An `inbox.created` event's entry, first: true when it is new here.
    @discardableResult
    public mutating func created(_ payload: JSONValue) -> Bool {
        guard let value = payload["entry"], let data = try? JSONEncoder().encode(value),
              let entry = try? JSONDecoder().decode(InboxEntry.self, from: data), !entries.contains(where: { $0.id == entry.id }) else { return false }
        entries.insert(entry, at: 0)
        entries.sort { $0.createdAt > $1.createdAt }
        if entry.unread { unread = min(Self.unreadCap, unread + 1) }
        return true
    }

    /// An `inbox.updated` event's count, or a read's answer.
    public mutating func counted(_ unread: Int) {
        self.unread = min(Self.unreadCap, max(0, unread))
    }

    /// Marked read here, as the read asked of the server will.
    public mutating func read(_ ids: Set<String>, at: Double) {
        for index in entries.indices where ids.contains(entries[index].id) && entries[index].unread {
            entries[index].readAt = at
        }
    }

    public mutating func readAll(at: Double) {
        read(Set(entries.map(\.id)), at: at)
        unread = 0
    }
}

extension AgentClient {
    /// A page of the inbox, newest first, from before `before`.
    public func inbox(before: String? = nil, limit: Int = 50) async throws -> InboxList.Page {
        var path = "/v0/inbox?limit=\(limit)"
        if let before { path += "&before=\(Self.escape(before))" }
        return try await decode(InboxList.Page.self, "GET", path)
    }

    /// `ids` read, or every entry with `all`; answers what is still unread.
    public func readInbox(_ ids: [String] = [], all: Bool = false) async throws -> Int {
        var body: [String: JSONValue] = ["mutationId": .string(ClientID.make())]
        if all { body["all"] = .bool(true) } else { body["entryIds"] = .array(ids.map(JSONValue.string)) }
        let answer = try await decode(JSONValue.self, "POST", "/v0/inbox/read", json: .object(body))
        return answer["unread"]?.numberValue.flatMap { Int(exactly: $0) } ?? 0
    }
}
