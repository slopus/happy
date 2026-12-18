import Foundation
import HappyWire

/// Sharing a Space or an automaton with people on the server, and what was
/// shared with the person (`capabilities.shares`): `POST /v0/shares` gives
/// each recipient access where it was private and raises the item in their
/// Recents, marked new; `GET /v0/shares` is what was shared with the
/// person, newest first, which home merges into Recent; `POST
/// /v0/shares/seen` (or the viewers stream naming the item) clears new.
public enum Shares {
    /// The capability flag in health.
    public static let capability = "shares"
    /// The event after which what was shared is read again.
    public static let refreshEvent = "sidebar.updated"
    /// At most this many people in one share.
    public static let maxPeople = 64
    /// At most this many characters in its message.
    public static let maxMessage = 500

    /// What can be shared, as the wire names it (`space:<id>`, `automaton:<id>`).
    public enum Item: Hashable, Sendable {
        case space(String)
        case automaton(String)

        public init?(_ key: String) {
            guard let colon = key.firstIndex(of: ":") else { return nil }
            let id = String(key[key.index(after: colon)...])
            guard !id.isEmpty else { return nil }
            switch key[..<colon] {
            case "space": self = .space(id)
            case "automaton": self = .automaton(id)
            default: return nil
            }
        }

        public var key: String {
            switch self {
            case .space(let id): "space:\(id)"
            case .automaton(let id): "automaton:\(id)"
            }
        }

        /// What the viewers stream names while it is on screen.
        public var viewerTarget: ViewerTarget {
            switch self {
            case .space(let id): .space(id)
            case .automaton(let id): .automaton(id)
            }
        }
    }

    /// One thing shared with the person (`GET /v0/shares`). One the app
    /// can't read is passed over, never the whole list.
    public struct Entry: Equatable, Sendable, Decodable {
        public var item: Item
        public var title: String
        public var byUserId: String
        /// When it was shared, in epoch milliseconds.
        public var at: Double
        public var message: String?
        /// Not yet opened by the person.
        public var new: Bool
        /// An automaton's conversation, which it opens.
        public var agentId: String?
        /// The person may share it on; missing is no.
        public var canShare: Bool

        public init(item: Item, title: String, byUserId: String, at: Double, message: String? = nil, new: Bool, agentId: String? = nil, canShare: Bool = false) {
            self.item = item
            self.title = title
            self.byUserId = byUserId
            self.at = at
            self.message = message
            self.new = new
            self.agentId = agentId
            self.canShare = canShare
        }

        enum CodingKeys: String, CodingKey { case item, title, byUserId, at, message, new, agentId, canShare }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            guard let item = Item(try container.decode(String.self, forKey: .item)) else {
                throw DecodingError.dataCorruptedError(forKey: .item, in: container, debugDescription: "Unknown shared item")
            }
            self.item = item
            title = (try? container.decodeIfPresent(String.self, forKey: .title)) ?? ""
            byUserId = try container.decode(String.self, forKey: .byUserId)
            at = try container.decode(Double.self, forKey: .at)
            message = (try? container.decodeIfPresent(String.self, forKey: .message)) ?? nil
            new = (try? container.decodeIfPresent(Bool.self, forKey: .new)) ?? false
            agentId = (try? container.decodeIfPresent(String.self, forKey: .agentId)) ?? nil
            canShare = (try? container.decodeIfPresent(Bool.self, forKey: .canShare)) ?? false
        }

        /// Whether the phone has somewhere to open it: a Space always, an
        /// automaton only through its conversation.
        public var opens: Bool {
            switch item {
            case .space(let id): HappyLink.isInstanceID(id)
            case .automaton: agentId?.isEmpty == false
            }
        }
    }

    /// `POST /v0/shares`'s answer: who it was shared with and when, and
    /// who was given access by it.
    public struct Outcome: Equatable, Sendable {
        public var shared: [String]
        public var granted: [String]
    }

    /// Why a share was refused.
    public enum Failure: Error, Equatable, Sendable {
        /// 403: the person may not share it.
        case notAllowed
        /// 404: it isn't visible to them (any more).
        case notVisible
        /// 400: someone picked isn't on the server, or the share is malformed.
        case badPeople
        /// 409 `too_many`: more people than one share takes.
        case tooMany
        case other

        public init(_ error: Error) {
            switch (error as? AgentClientError)?.status {
            case 403: self = .notAllowed
            case 404: self = .notVisible
            case 400: self = .badPeople
            case 409: self = .tooMany
            default: self = .other
            }
        }
    }

    /// The body of `POST /v0/shares`: the people deduplicated, the message
    /// trimmed and left out when empty.
    public static func request(_ item: Item, userIds: [String], message: String?, mutationId: String) -> JSONValue {
        var seen = Set<String>()
        let people = userIds.filter { !$0.isEmpty && seen.insert($0).inserted }
        var body: [String: JSONValue] = [
            "item": .string(item.key),
            "userIds": .array(people.map(JSONValue.string)),
            "mutationId": .string(mutationId),
        ]
        let words = (message ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty { body["message"] = .string(String(words.prefix(maxMessage))) }
        return .object(body)
    }

    /// `GET /v0/shares`'s list, the ones the phone can open, newest first.
    static func entries(_ answer: JSONValue) -> [Entry] {
        (answer["shares"]?.arrayValue ?? []).compactMap { value -> Entry? in
            guard let data = try? JSONEncoder().encode(value) else { return nil }
            return try? JSONDecoder().decode(Entry.self, from: data)
        }.filter(\.opens).sorted { $0.at > $1.at }
    }

    /// `entries` with `item` no longer new: opened here.
    public static func seen(_ item: Item, in entries: [Entry]) -> [Entry] {
        entries.map { entry in
            var entry = entry
            if entry.item == item { entry.new = false }
            return entry
        }
    }
}

/// An automaton as `GET /v0/automata` lists it: what the phone needs to
/// know a conversation is one, share it and name it to the viewers stream.
public struct Automaton: Equatable, Sendable, Decodable {
    public var id: String
    public var name: String
    public var username: String?
    /// Its conversation, which it opens as.
    public var agentId: String?
    public var archivedAt: Double?
    /// The person may share it; missing is no.
    public var canShare: Bool

    public init(id: String, name: String, username: String? = nil, agentId: String? = nil, archivedAt: Double? = nil, canShare: Bool = false) {
        self.id = id
        self.name = name
        self.username = username
        self.agentId = agentId
        self.archivedAt = archivedAt
        self.canShare = canShare
    }

    enum CodingKeys: String, CodingKey { case id, name, username, agentId, archivedAt, canShare }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = (try? container.decodeIfPresent(String.self, forKey: .name)) ?? ""
        username = (try? container.decodeIfPresent(String.self, forKey: .username)) ?? nil
        agentId = (try? container.decodeIfPresent(String.self, forKey: .agentId)) ?? nil
        archivedAt = (try? container.decodeIfPresent(Double.self, forKey: .archivedAt)) ?? nil
        canShare = (try? container.decodeIfPresent(Bool.self, forKey: .canShare)) ?? false
    }

    /// `GET /v0/automata`'s list, by conversation: the ones not archived
    /// that have one. The list is `automata`, or `automaton` on a server
    /// that names it so; one the app can't read is passed over.
    static func byAgent(_ answer: JSONValue) -> [String: Automaton] {
        let list = answer["automata"]?.arrayValue ?? answer["automaton"]?.arrayValue ?? answer.arrayValue ?? []
        var found: [String: Automaton] = [:]
        for value in list {
            guard let data = try? JSONEncoder().encode(value), let automaton = try? JSONDecoder().decode(Automaton.self, from: data),
                  automaton.archivedAt == nil, let agentId = automaton.agentId, !agentId.isEmpty else { continue }
            found[agentId] = automaton
        }
        return found
    }
}

extension AgentClient {
    /// What was shared with the person, newest first (`GET /v0/shares`).
    public func shares() async throws -> [Shares.Entry] {
        Shares.entries(try await decode(JSONValue.self, "GET", "/v0/shares"))
    }

    /// Shares `item` with `userIds` (`POST /v0/shares`); a refusal throws
    /// `Shares.Failure`.
    public func share(_ item: Shares.Item, with userIds: [String], message: String?, mutationId: String = ClientID.make()) async throws -> Shares.Outcome {
        let answer: JSONValue
        do {
            answer = try await decode(JSONValue.self, "POST", "/v0/shares", json: Shares.request(item, userIds: userIds, message: message, mutationId: mutationId))
        } catch let error as AgentClientError where error.status != nil {
            throw Shares.Failure(error)
        }
        let shared = (answer["shared"]?.arrayValue ?? []).compactMap { $0["userId"]?.stringValue }
        let granted = (answer["granted"]?.arrayValue ?? []).compactMap(\.stringValue)
        return Shares.Outcome(shared: shared, granted: granted)
    }

    /// Marks `item` seen (`POST /v0/shares/seen`).
    public func sharesSeen(_ item: Shares.Item, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/shares/seen", json: .object(["item": .string(item.key), "mutationId": .string(mutationId)]))
    }

    /// The automata the person sees, by conversation (`GET /v0/automata`).
    public func automata() async throws -> [String: Automaton] {
        Automaton.byAgent(try await decode(JSONValue.self, "GET", "/v0/automata"))
    }
}
