import Foundation
import HappyWire

/// The computer's search (`POST /v0/search`, happy-agent API.md "Search"),
/// and how its results fuse with what the phone finds in what it already
/// holds (`local`): Reciprocal Rank Fusion, as every client fuses them, so
/// each shows the same order.
extension Search {
    /// The fusion's constant: a result at position `p` scores `1 / (k + p)`.
    public static let k = 60.0

    /// How many results the computer is asked for: desktop's palette's `LIMIT`.
    public static let remoteLimit = 20

    /// Every result type the contract names, in the computer's provider
    /// order (API.md "Result types"). The phone asks for all of them, as
    /// desktop does, and leaves out at showing what it has no screen for
    /// (`shown`); a type it doesn't know is passed over.
    public static let resultTypes = ["page", "vault_file", "vault_folder", "document", "message", "todo", "calendar_event", "artifact", "space", "surface", "agent", "project", "workspace", "user", "skill"]

    /// The types a server with `capabilities.searchV2` adds (sidebar-
    /// folders-mentions-presence 4): tasks, bots and automata as
    /// themselves, and channels and DMs.
    public static let v2Types = ["task", "bot", "automaton", "channel"]

    /// What a cluster is asked for (`request`'s `vaults`): its vaults as
    /// themselves, and no Surfaces; none of either while it has no vaults.
    static func types(v2: Bool, vaults: Bool?) -> [String] {
        let types = resultTypes + (v2 ? v2Types : [])
        guard let vaults else { return types }
        return types.compactMap { type in
            switch type {
            case "surface": vaults ? "vault" : nil
            case "vault_file", "vault_folder": vaults ? type : nil
            default: type
            }
        }
    }

    /// `POST /v0/search`'s body for `query`, as desktop's palette sends it:
    /// no `types`, so every type is searched; with `v2`, every type named,
    /// as the contract asks of clients that check `searchV2`, so a task
    /// comes as a `task` and not as its conversation. A cluster (`vaults`,
    /// whether it serves them) is always told, so no Surface comes. A
    /// narrowed `scope` names its own types with `v2`; a computer without it
    /// is asked for every type all the same, and the phone keeps the
    /// scope's (`scope(_:)`).
    public static func request(_ query: String, v2: Bool = false, vaults: Bool? = nil, scope: Scope = .everything) -> JSONValue {
        var body: [String: JSONValue] = ["q": .string(query), "limit": .number(Double(scope.remoteLimit))]
        if v2 || vaults != nil { body["types"] = .array(((v2 ? scope.types : nil) ?? types(v2: v2, vaults: vaults)).map(JSONValue.string)) }
        return .object(body)
    }

    /// What a result fuses under: the thing it opens, so the sidebar's
    /// row for it and every result naming it are one. A task, a bot or an
    /// automaton is its conversation (`agent:<agentId>`, as its row is
    /// keyed), a Space `space:<spaceId>`, as the phone keys its own.
    /// Anything else is its own `key`.
    public static func fusionKey(_ result: Result) -> String {
        switch result.type {
        case "task", "bot", "automaton": result.agentId.map { "agent:\($0)" } ?? result.key
        // A cluster's vault, however its result is typed.
        case "vault", "surface": result.vaultId.map(Vaults.item) ?? result.key
        case "space": result.spaceId.map { "space:\($0)" } ?? result.key
        // A Happy Cloud server's project, as its rows are keyed (`ServerProject.searchKey`).
        case "project" where result.id != nil: ServerProject.searchKey(result.id!)
        default: result.key
        }
    }

    /// One thing the computer found. Every result has `type`, `key` and
    /// `rank`; the rest are its type's (API.md "Result types"), and fields
    /// the phone doesn't know are passed over.
    public struct Result: Decodable, Equatable, Sendable {
        public var type: String
        public var key: String
        public var rank: Int
        /// A Happy Cloud server's project's own ID, its avatar and owner
        /// (`project`, `ServerProject`); Happy Agent's projects name theirs
        /// `projectId`.
        public var id: String?
        public var avatar: AgentWire.Avatar?
        public var ownerUserId: String?
        public var surfaceId: String?
        /// A cluster's vault, or the one a file or folder is in.
        public var vaultId: String?
        public var fileId: String?
        public var folderId: String?
        public var messageId: String?
        public var todoId: String?
        public var eventId: String?
        public var artifactId: String?
        public var spaceId: String?
        public var spaceType: String?
        public var joined: Bool?
        public var publishedVersion: Int?
        public var agentId: String?
        /// A task's, a bot's, an automaton's, a channel's (or DM's) own ID (`searchV2`).
        public var taskId: String?
        public var botId: String?
        public var automatonId: String?
        public var channelId: String?
        /// A bot's or an automaton's handle, without its @.
        public var username: String?
        /// A task the reader left, and one of their own drafts.
        public var left: Bool?
        public var draft: Bool?
        /// The content a task has (`ServerDocument`), where the server says.
        public var about: AgentWire.About?
        /// A page's nearest listed ancestor, nil at the top.
        public var parentId: String?
        /// One of the app's own pages (`page`): which (`PlaceRows.pageIds`).
        public var pageId: String?
        /// A person's (`user`), found on a Happy Cloud server.
        public var userId: String?
        /// An agent's or a message's workspace and project, when it has them.
        public var workspaceId: String?
        public var projectId: String?
        public var name: String?
        public var title: String?
        public var text: String?
        public var path: String?
        /// A vault file's `file` or `artifact`; an agent's `chat`, `task`, `subtask` or `bot`; a channel's `channel` or `dm`.
        public var kind: String?
        /// A message's `user` or `agent`.
        public var role: String?
        /// Who wrote a channel's message (a `message` with a `channelId` and no `agentId`).
        public var authorUserId: String?
        /// When a message was accepted, in epoch milliseconds.
        public var createdAt: Double?
        /// `name`, `content` or `path`.
        public var match: String?
        public var line: Int?
        public var snippet: String?
        public var status: String?
        public var artifactType: String?
        public var surfaceType: String?
        public var archived: Bool?
        /// A calendar event's next start, in epoch milliseconds, and whether it is all day.
        public var start: Double?
        public var allDay: Bool?

        public init(type: String, key: String, rank: Int) {
            self.type = type
            self.key = key
            self.rank = rank
        }

        /// The Surface or vault it is, or is in.
        public var vault: String? { vaultId ?? surfaceId }

        /// What its row is called.
        public var label: String { name ?? title ?? text ?? snippet ?? "" }
    }

    public struct Answer: Equatable, Sendable {
        public var results: [Result]
        public var truncated: Bool
        public var partial: Bool
    }

    /// One fused result: its key, and where it stands in each list.
    public struct Fused: Equatable, Sendable {
        public var key: String
        public var remote: Int?
        public var local: Int?
    }

    /// The computer's results and the phone's, as one list: each scores
    /// `1 / (k + p)` in each list it is in, the computer's at its `rank`
    /// and the phone's at its 1-based position, summed for a key in both.
    /// Highest first; equal scores by the computer's rank, those it didn't
    /// return after, then by the phone's position. A key in both lists
    /// shows the computer's fields (`remote` set).
    public static func fuse(remote: [(key: String, rank: Int)], local: [String]) -> [Fused] {
        var remoteAt: [String: Int] = [:]
        var localAt: [String: Int] = [:]
        var keys: [String] = []
        for (index, result) in remote.enumerated() where remoteAt[result.key] == nil {
            remoteAt[result.key] = index
            keys.append(result.key)
        }
        for (index, key) in local.enumerated() where localAt[key] == nil {
            localAt[key] = index
            if remoteAt[key] == nil { keys.append(key) }
        }
        func score(_ key: String) -> Double {
            var total = 0.0
            if let index = remoteAt[key] { total += 1 / (k + Double(remote[index].rank)) }
            if let index = localAt[key] { total += 1 / (k + Double(index + 1)) }
            return total
        }
        let scored = keys.map { (key: $0, score: score($0), rank: remoteAt[$0].map { remote[$0].rank }, local: localAt[$0]) }
        return scored.sorted { a, b in
            if a.score != b.score { return a.score > b.score }
            if a.rank != b.rank { return (a.rank ?? .max) < (b.rank ?? .max) }
            return (a.local ?? .max) < (b.local ?? .max)
        }.map { Fused(key: $0.key, remote: remoteAt[$0.key], local: $0.local) }
    }
}

extension AgentClient {
    /// Whether the computer answers search (`capabilities.search`).
    public func servesSearch() async throws -> Bool {
        try await served()["capabilities"]?["search"]?.boolValue == true
    }

    /// What the computer finds for `query`, best first, asked as desktop
    /// asks (`{q, limit}`, every type). Results of a type the phone doesn't
    /// know are left out. With `v2` (`capabilities.searchV2`), every type
    /// is named, `Search.v2Types` with them. Only `scope`'s results come back.
    public func search(_ query: String, v2: Bool = false, scope: Search.Scope = .everything) async throws -> Search.Answer {
        let vaults = cluster ? servesVaults : nil
        let answer = try await decode(JSONValue.self, "POST", "/v0/search", json: Search.request(query, v2: v2, vaults: vaults, scope: scope))
        let known = Set(Search.types(v2: v2, vaults: vaults) + (vaults == true ? ["surface"] : []))
        let results = (answer["results"]?.arrayValue ?? []).compactMap { value -> Search.Result? in
            guard let data = try? JSONEncoder().encode(value), let result = try? JSONDecoder().decode(Search.Result.self, from: data) else { return nil }
            // A cluster's Surface that is no vault is something older apps shared.
            guard known.contains(result.type), !(cluster && result.type == "surface" && result.vaultId == nil) else { return nil }
            return scope.holds(Search.scope(result)) ? result : nil
        }
        return Search.Answer(results: results, truncated: answer["truncated"]?.boolValue ?? false, partial: answer["partial"]?.boolValue ?? false)
    }
}
