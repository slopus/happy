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
    /// The server says who has a folder or a document (`People`).
    public static let peopleCapability = "sharePeople"
    /// The server shares a private document with people (`Item.document`).
    public static let documentsCapability = "privateDocumentShares"
    /// The event after which what was shared is read again.
    public static let refreshEvent = "sidebar.updated"
    /// At most this many people in one share.
    public static let maxPeople = 64
    /// At most this many characters in its message.
    public static let maxMessage = 500

    /// What can be shared, as the wire names it (`space:<id>`, `automaton:<id>`,
    /// `folder:<id>`, `task:<id>`).
    public enum Item: Hashable, Sendable {
        case space(String)
        case automaton(String)
        /// A sidebar folder (`capabilities.sidebarFolderShares`): it stands
        /// on top of each recipient's recents, drawn by the new sidebar alone.
        case folder(String)
        /// A private document (`capabilities.privateDocumentShares`), by its
        /// task's ID: whom its owner shares it with reads and writes it and
        /// the conversation beside it. Never read from a list (`init`): it
        /// comes to the recipient's home as the task it is.
        case document(String)

        public init?(_ key: String) {
            guard let colon = key.firstIndex(of: ":") else { return nil }
            let id = String(key[key.index(after: colon)...])
            guard !id.isEmpty else { return nil }
            switch key[..<colon] {
            case "space": self = .space(id)
            case "automaton": self = .automaton(id)
            case "folder": self = .folder(id)
            default: return nil
            }
        }

        public var key: String {
            switch self {
            case .space(let id): "space:\(id)"
            case .automaton(let id): "automaton:\(id)"
            case .folder(let id): "folder:\(id)"
            case .document(let taskId): "task:\(taskId)"
            }
        }

        /// What the viewers stream names while it is on screen; a folder is
        /// never on a screen of its own.
        public var viewerTarget: ViewerTarget? {
            switch self {
            case .space(let id): .space(id)
            case .automaton(let id): .automaton(id)
            case .folder, .document: nil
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
        /// automaton only through its conversation. A folder opens nowhere:
        /// the new sidebar draws it where it stands.
        public var opens: Bool {
            switch item {
            case .space(let id): HappyLink.isInstanceID(id)
            case .automaton: agentId?.isEmpty == false
            case .folder, .document: false
            }
        }
    }

    /// `POST /v0/shares`'s answer: who it was shared with and when, and
    /// who was given access by it.
    public struct Outcome: Equatable, Sendable {
        public var shared: [String]
        public var granted: [String]
    }

    /// Who has a folder or a private document (`GET /v0/shares/people`).
    public struct People: Equatable, Sendable {
        public struct Person: Equatable, Sendable {
            public var userId: String
            /// When it was shared with them, in epoch milliseconds, and by whom.
            public var sharedAt: Double?
            public var byUserId: String?

            public init(userId: String, sharedAt: Double? = nil, byUserId: String? = nil) {
                self.userId = userId
                self.sharedAt = sharedAt
                self.byUserId = byUserId
            }
        }

        /// A document's owner, or who made a folder.
        public var ownerUserId: String?
        /// The people it is shared with, each once: a document's owner is
        /// never among them, a folder's maker is while it stands for them.
        public var people: [Person]
        /// The reader may let people in.
        public var canShare: Bool
        /// The reader may take anyone's access away.
        public var canRemove: Bool

        public init(ownerUserId: String? = nil, people: [Person] = [], canShare: Bool = false, canRemove: Bool = false) {
            self.ownerUserId = ownerUserId
            var seen: Set<String> = []
            self.people = people.filter { seen.insert($0.userId).inserted }
            self.canShare = canShare
            self.canRemove = canRemove
        }

        /// The server's answer; nil for one that isn't a list of people.
        init?(_ answer: JSONValue) {
            guard let list = answer["people"]?.arrayValue else { return nil }
            self.init(ownerUserId: answer["ownerUserId"]?.stringValue, people: list.compactMap { value in
                guard let id = value["userId"]?.stringValue, !id.isEmpty else { return nil }
                return Person(userId: id, sharedAt: value["sharedAt"]?.numberValue, byUserId: value["byUserId"]?.stringValue)
            }, canShare: answer["canShare"]?.boolValue == true, canRemove: answer["canRemove"]?.boolValue == true)
        }

        /// Everyone who has `item` already, a document's owner first.
        public func holders(of item: Item) -> [String] {
            let ids = people.map(\.userId)
            guard case .document = item, let ownerUserId, !ids.contains(ownerUserId) else { return ids }
            return [ownerUserId] + ids
        }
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
            case 409:
                // It stopped being a private document meanwhile.
                if case .status(_, code: "not_private_document", _)? = error as? AgentClientError { self = .notAllowed } else { self = .tooMany }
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
/// know a conversation is one, share it, name it to the viewers stream and
/// list it on the Automations screen.
public struct Automaton: Equatable, Sendable, Decodable {
    public var id: String
    public var name: String
    public var username: String?
    /// Its conversation, which it opens as.
    public var agentId: String?
    public var archivedAt: Double?
    /// The person may share it; missing is no.
    public var canShare: Bool
    /// Where it stands, as its agents last wrote it; nil from a server
    /// that sends none, or one the app can't read.
    public var status: Status?
    /// Who may see it besides its owner: nil is everyone on the server.
    public var audience: [String]?
    /// Its picture's ThumbHash where it has a picture, empty where the
    /// server names one without it.
    public var avatar: String?
    /// How its icon, art or emoji stands on its tile, where it wears one
    /// (`capabilities.entityAvatarsEverywhere`), and what the picker starts from.
    public var face: EntityFace?
    public var pick: EntityPick?
    /// The reader may change its picture, and its name
    /// (`capabilities.entityCanEdit`); nil from an older server.
    public var canEdit: Bool?
    public var canRename: Bool?
    /// Since when, in milliseconds, a person's message waits for its reply
    /// (`replyPending`); nil while nothing does. Its next `automaton_reply`
    /// clears it, one that says nothing included.
    public var replyPendingSince: Double?

    /// An automaton's status: an activity's states, words and outcome.
    public struct Status: Equatable, Sendable {
        public enum State: String, Sendable { case ongoing, blocked, paused, completed }
        public enum Outcome: String, Sendable { case success, failure, canceled }
        /// The pill's own words and glyph, where its agent chose them.
        public struct Pill: Equatable, Sendable {
            public var label: String?
            public var icon: String?
            public init(label: String? = nil, icon: String? = nil) { self.label = label; self.icon = icon }
        }

        public var state: State
        /// Only with `completed`.
        public var outcome: Outcome?
        public var title: String
        public var summary: String
        /// When it was last written, in milliseconds.
        public var updatedAt: Double
        public var pill: Pill?

        public init(state: State, outcome: Outcome? = nil, title: String, summary: String = "", updatedAt: Double, pill: Pill? = nil) {
            self.state = state
            self.outcome = outcome
            self.title = title
            self.summary = summary
            self.updatedAt = updatedAt
            self.pill = pill
        }
    }

    /// Not from the server's list: its ID and name are all that is known,
    /// and an ID not known is empty (`ConversationKind`).
    public var isHint = false

    public init(id: String, name: String, username: String? = nil, agentId: String? = nil, archivedAt: Double? = nil, canShare: Bool = false,
                status: Status? = nil, audience: [String]? = nil, avatar: String? = nil, replyPendingSince: Double? = nil) {
        self.id = id
        self.name = name
        self.username = username
        self.agentId = agentId
        self.archivedAt = archivedAt
        self.canShare = canShare
        self.status = status
        self.audience = audience
        self.avatar = avatar
        self.replyPendingSince = replyPendingSince
    }

    enum CodingKeys: String, CodingKey { case id, name, username, agentId, archivedAt, canShare, status, audience, avatar, replyPending, canEdit, canRename }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = (try? container.decodeIfPresent(String.self, forKey: .name)) ?? ""
        username = (try? container.decodeIfPresent(String.self, forKey: .username)) ?? nil
        agentId = (try? container.decodeIfPresent(String.self, forKey: .agentId)) ?? nil
        archivedAt = (try? container.decodeIfPresent(Double.self, forKey: .archivedAt)) ?? nil
        canShare = (try? container.decodeIfPresent(Bool.self, forKey: .canShare)) ?? false
        canEdit = (try? container.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? nil
        canRename = (try? container.decodeIfPresent(Bool.self, forKey: .canRename)) ?? nil
        let status = (try? container.decodeIfPresent(JSONValue.self, forKey: .status)) ?? nil
        self.status = status.flatMap(Self.status)
        let audience = (try? container.decodeIfPresent(JSONValue.self, forKey: .audience)) ?? nil
        // Anything but a list of people is everyone, as desktop reads it.
        if audience?["kind"]?.stringValue == "users", let ids = audience?["userIds"]?.arrayValue {
            self.audience = ids.compactMap(\.stringValue)
        } else {
            self.audience = nil
        }
        let avatar = (try? container.decodeIfPresent(JSONValue.self, forKey: .avatar)) ?? nil
        self.avatar = avatar?["thumbhash"]?.stringValue ?? (avatar?["url"]?.stringValue == nil ? nil : "")
        let union = avatar.flatMap { try? JSONDecoder().decode(AgentWire.Avatar.self, from: JSONEncoder().encode($0)) }
        face = union?.face
        pick = union?.pick
        // An icon, art or emoji is its own face too: an emoji's has no thumbhash.
        if face != nil, self.avatar == nil { self.avatar = "" }
        let pending = (try? container.decodeIfPresent(JSONValue.self, forKey: .replyPending)) ?? nil
        replyPendingSince = pending?["since"]?.numberValue
    }

    /// A status as desktop reads it: a known state, its words and its
    /// time; `completed` comes with an outcome and nothing else does.
    public static func status(_ value: JSONValue) -> Status? {
        guard let state = value["state"]?.stringValue.flatMap(Status.State.init(rawValue:)),
              let title = value["title"]?.stringValue, let updatedAt = value["updatedAt"]?.numberValue else { return nil }
        let outcome = value["outcome"]?.stringValue.flatMap(Status.Outcome.init(rawValue:))
        guard (state == .completed) == (outcome != nil) else { return nil }
        let pill = value["status"].flatMap { value in
            value.objectValue == nil ? nil : Status.Pill(label: value["label"]?.stringValue, icon: value["icon"]?.stringValue)
        }
        return Status(state: state, outcome: outcome, title: title, summary: value["summary"]?.stringValue ?? "", updatedAt: updatedAt, pill: pill)
    }

    /// Seen by only some of the server's people.
    public var restricted: Bool { audience != nil }

    /// Where its picture is read from, as a bot's is.
    public var avatarPath: String? { avatar.map { _ in EntityIconTarget.automaton(id).path } }

    /// Its face as a row draws it: its icon, art or emoji on its tile, its
    /// picture, else the placeholder its ID picks.
    public var mark: Row.Mark {
        guard let path = avatarPath else { return .placeholder(seed: id) }
        if let face { return .icon(path: path, face: face) }
        return .image(path: path, thumbhash: avatar.flatMap { $0.isEmpty ? nil : $0 })
    }

    /// `GET /v0/automata`'s list in the server's order, archived ones too.
    /// The list is `automata`, or `automaton` on a server that names it
    /// so; one the app can't read is passed over.
    static func read(_ answer: JSONValue) -> [Automaton] {
        let list = answer["automata"]?.arrayValue ?? answer["automaton"]?.arrayValue ?? answer.arrayValue ?? []
        return list.compactMap { value in
            guard let data = try? JSONEncoder().encode(value), let automaton = try? JSONDecoder().decode(Automaton.self, from: data) else { return nil }
            return automaton
        }
    }

    /// The ones not archived, which the Automations screen lists.
    static func listed(_ answer: JSONValue) -> [Automaton] { read(answer).filter { $0.archivedAt == nil } }

    /// The listed ones by conversation: those that have one.
    static func byAgent(_ listed: [Automaton]) -> [String: Automaton] {
        var found: [String: Automaton] = [:]
        for automaton in listed {
            guard let agentId = automaton.agentId, !agentId.isEmpty else { continue }
            found[agentId] = automaton
        }
        return found
    }

    static func byAgent(_ answer: JSONValue) -> [String: Automaton] { byAgent(listed(answer)) }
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

    /// Who has `item`, a folder or a private document.
    public func sharePeople(_ item: Shares.Item) async throws -> Shares.People {
        let answer = try await decode(JSONValue.self, "GET", "/v0/shares/people?item=\(Self.escape(item.key))")
        guard let people = Shares.People(answer) else { throw AgentClientError.invalidResponse }
        return people
    }

    /// Takes `userId`'s access to a private document away: anyone's by its
    /// owner, their own by whoever has it. A refusal throws `Shares.Failure`.
    public func unshare(_ item: Shares.Item, from userId: String, mutationId: String = ClientID.make()) async throws {
        do {
            _ = try await send("DELETE", "/v0/shares/people", json: .object(["item": .string(item.key), "userId": .string(userId), "mutationId": .string(mutationId)]))
        } catch let error as AgentClientError where error.status != nil {
            throw Shares.Failure(error)
        }
    }

    /// Marks `item` seen (`POST /v0/shares/seen`).
    public func sharesSeen(_ item: Shares.Item, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/shares/seen", json: .object(["item": .string(item.key), "mutationId": .string(mutationId)]))
    }

    /// The automata the person sees, as the server answers (`GET /v0/automata`),
    /// archived ones too: the engine reads it (`Automaton.read`) and keeps it.
    func automata() async throws -> JSONValue { try await decode(JSONValue.self, "GET", "/v0/automata") }
}
