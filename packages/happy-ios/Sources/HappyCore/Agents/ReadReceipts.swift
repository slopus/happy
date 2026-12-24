import Foundation
import HappyWire

/// How far a message of the reader's has been read (sidebar-folders-
/// mentions-presence 5.1): `sent` once the server holds it, `agent` once
/// the conversation's agent took it into a run and no person has read it,
/// `people` once someone other than its author has. The server decides;
/// a state this build doesn't know reads `sent`.
public enum ReadReceipt: String, Equatable, Sendable {
    case sent, agent, people

    public init(wire: String?) {
        self = wire.flatMap(ReadReceipt.init(rawValue:)) ?? .sent
    }
}

/// Read receipts as they apply to the reader in one conversation (5.4):
/// whether any state past `sent` is kept, whether read times are, and what
/// the reader may switch.
public struct ReceiptPolicy: Decodable, Equatable, Sendable {
    /// The server's and the conversation's switches: any state but `sent`.
    public var enabled: Bool
    /// The conversation's own switch.
    public var conversation: Bool
    /// Read times kept and shown here.
    public var readTimes: Bool
    public var readTimesDays: Int
    /// The reader's own "Send read receipts".
    public var sendReceipts: Bool
    /// The reader may change the conversation's switch.
    public var canChange: Bool

    public init(enabled: Bool, conversation: Bool = true, readTimes: Bool = true, readTimesDays: Int = 30, sendReceipts: Bool = true, canChange: Bool = false) {
        self.enabled = enabled
        self.conversation = conversation
        self.readTimes = readTimes
        self.readTimesDays = readTimesDays
        self.sendReceipts = sendReceipts
        self.canChange = canChange
    }

    private enum CodingKeys: String, CodingKey { case enabled, conversation, readTimes, readTimesDays, sendReceipts, canChange }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        enabled = try container.decode(Bool.self, forKey: .enabled)
        conversation = try container.decodeIfPresent(Bool.self, forKey: .conversation) ?? enabled
        readTimes = try container.decodeIfPresent(Bool.self, forKey: .readTimes) ?? false
        readTimesDays = try container.decodeIfPresent(Int.self, forKey: .readTimesDays) ?? 0
        sendReceipts = try container.decodeIfPresent(Bool.self, forKey: .sendReceipts) ?? true
        canChange = try container.decodeIfPresent(Bool.self, forKey: .canChange) ?? false
    }
}

/// One message's state, as the receipts route answers it.
public struct MessageReceipt: Decodable, Equatable, Sendable {
    public var messageId: String
    public var state: ReadReceipt
    /// When the agent took it in, where read times are kept.
    public var agentAt: Double?

    public init(messageId: String, state: ReadReceipt, agentAt: Double? = nil) {
        self.messageId = messageId
        self.state = state
        self.agentAt = agentAt
    }

    private enum CodingKeys: String, CodingKey { case messageId, state, agentAt }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        messageId = try container.decode(String.self, forKey: .messageId)
        state = ReadReceipt(wire: try container.decodeIfPresent(String.self, forKey: .state))
        agentAt = try container.decodeIfPresent(Double.self, forKey: .agentAt)
    }
}

/// `GET …/receipts?messageIds=…`.
public struct ReceiptsAnswer: Decodable, Equatable, Sendable {
    public var receipts: ReceiptPolicy
    public var messages: [MessageReceipt]

    public init(receipts: ReceiptPolicy, messages: [MessageReceipt]) {
        self.receipts = receipts
        self.messages = messages
    }

    private enum CodingKeys: String, CodingKey { case receipts, messages }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        receipts = try container.decode(ReceiptPolicy.self, forKey: .receipts)
        messages = (try container.decodeIfPresent([Lossy<MessageReceipt>].self, forKey: .messages) ?? []).compactMap(\.value)
    }
}

/// `GET …/messages/{messageId}/reads`: who read one message, and when
/// where read times are kept.
public struct MessageReads: Decodable, Equatable, Sendable {
    public struct Reader: Decodable, Equatable, Sendable {
        public var userId: String
        /// "By then": up to a minute late; nil where times aren't kept.
        public var at: Double?

        public init(userId: String, at: Double?) {
            self.userId = userId
            self.at = at
        }
    }

    public struct AgentRead: Decodable, Equatable, Sendable {
        public var at: Double?

        public init(at: Double?) { self.at = at }
    }

    public var messageId: String
    public var state: ReadReceipt
    public var agent: AgentRead?
    public var people: [Reader]
    /// Everyone who read it, up to 1,000: more than `people` when `more`.
    public var peopleCount: Int
    public var more: Bool
    public var receipts: ReceiptPolicy

    public init(messageId: String, state: ReadReceipt, agent: AgentRead?, people: [Reader], peopleCount: Int, more: Bool, receipts: ReceiptPolicy) {
        self.messageId = messageId
        self.state = state
        self.agent = agent
        self.people = people
        self.peopleCount = peopleCount
        self.more = more
        self.receipts = receipts
    }

    private enum CodingKeys: String, CodingKey { case messageId, state, agent, people, peopleCount, more, receipts }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        messageId = try container.decode(String.self, forKey: .messageId)
        state = ReadReceipt(wire: try container.decodeIfPresent(String.self, forKey: .state))
        agent = try container.decodeIfPresent(AgentRead.self, forKey: .agent)
        people = (try container.decodeIfPresent([Lossy<Reader>].self, forKey: .people) ?? []).compactMap(\.value)
        peopleCount = try container.decodeIfPresent(Int.self, forKey: .peopleCount) ?? people.count
        more = try container.decodeIfPresent(Bool.self, forKey: .more) ?? false
        receipts = try container.decode(ReceiptPolicy.self, forKey: .receipts)
    }

    /// Readers past those listed.
    public var unlisted: Int { max(0, peopleCount - people.count) }
}

public protocol ReceiptRoutes: Sendable {
    func receipts(_ conversation: HappyLink.Message.Conversation, messageIds: [String]) async throws -> ReceiptsAnswer
    func messageReads(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> MessageReads
    func setReceipts(_ conversation: HappyLink.Message.Conversation, enabled: Bool) async throws -> ReceiptPolicy
}

/// The read state of the reader's own messages on screen in one
/// conversation (5.2). The server computes every state; this only asks:
/// for messages newly shown, everything shown again when the conversation
/// opens, after a gap or resume, on `receipts.updated` and
/// `receipts.reset`, and at most every `spacing` on a seen event or when
/// one of the reader's messages joins a run. Events carry no receipts.
public actor ConversationReceipts {
    public struct Shown: Equatable, Sendable {
        public var states: [String: MessageReceipt]
        public var policy: ReceiptPolicy?

        public init(states: [String: MessageReceipt] = [:], policy: ReceiptPolicy? = nil) {
            self.states = states
            self.policy = policy
        }
    }

    public nonisolated let conversation: HappyLink.Message.Conversation
    public nonisolated let updates: AsyncStream<Shown>
    private let continuation: AsyncStream<Shown>.Continuation
    private let routes: ReceiptRoutes
    private let events: @Sendable () async -> AsyncStream<Store.ConversationEvent>
    private let spacing: Duration
    private(set) public var shown: Shown
    /// The reader's own messages on screen, by server ID.
    private var wanted: [String] = []
    /// Those asked about since the states last went stale: any other is
    /// asked about once it is on screen.
    private var fresh: Set<String> = []
    /// Moves each time what was answered may no longer hold (a reset, a
    /// switch, a resume, someone reading on): an answer to an older ask
    /// is dropped, so it can't bring back what a newer one took away.
    public private(set) var generation = 0
    private var listening: Task<Void, Never>?
    private var waiting: Task<Void, Never>?
    private var lastAsked: ContinuousClock.Instant?

    public static let batch = 100
    public static let updated = "receipts.updated"
    public static let reset = "receipts.reset"
    public static let agentSeen = "conversation.seen"
    public static let channelSeen = "messaging.seen.updated"

    public init(routes: ReceiptRoutes, conversation: HappyLink.Message.Conversation, held: Shown = Shown(), spacing: Duration = .seconds(2),
                events: @escaping @Sendable () async -> AsyncStream<Store.ConversationEvent>) {
        self.routes = routes
        self.conversation = conversation
        self.events = events
        self.spacing = spacing
        shown = held
        (updates, continuation) = AsyncStream.makeStream(of: Shown.self, bufferingPolicy: .bufferingNewest(1))
    }

    public init(routes: ReceiptRoutes, store: Store, conversation: HappyLink.Message.Conversation, held: Shown = Shown()) {
        let seen = Self.seenType(conversation)
        self.init(routes: routes, conversation: conversation, held: held) {
            await store.events(matching: [Self.updated, Self.reset, seen], onResume: true) { envelope in
                Self.concerns(envelope, conversation) != nil
            }
        }
    }

    static func seenType(_ conversation: HappyLink.Message.Conversation) -> String {
        if case .channel = conversation { return channelSeen }
        return agentSeen
    }

    /// What an event asks of this conversation: nil, nothing; true, ask
    /// again now; false, ask again soon. A switch names an agent
    /// conversation by its root, which a subtask doesn't know, so any
    /// agent's switch asks again now.
    static func concerns(_ envelope: JSONValue, _ conversation: HappyLink.Message.Conversation) -> Bool? {
        let type = envelope["type"]?.stringValue
        let payload = envelope["payload"]
        let (key, id): (String, String) = switch conversation {
        case .agent(let id): ("agentId", id)
        case .channel(let id): ("channelId", id)
        }
        let named = payload?[key]?.stringValue
        switch type {
        case reset: return true
        case updated:
            if named == id { return true }
            if case .agent = conversation, named != nil { return true }
            return nil
        case seenType(conversation): return named == id ? false : nil
        default: return nil
        }
    }

    public func start() {
        guard listening == nil else { return }
        let events = events
        let conversation = conversation
        listening = Task { [weak self] in
            for await event in await events() {
                guard let self else { return }
                switch event {
                case .event(let envelope):
                    switch Self.concerns(envelope, conversation) {
                    case true?: await self.refresh()
                    case false?: await self.soon()
                    case nil: break
                    }
                case .resync: await self.refresh()
                }
            }
        }
    }

    public func stop() {
        listening?.cancel()
        listening = nil
        waiting?.cancel()
        waiting = nil
    }

    /// The reader's own messages on screen now: those not asked about
    /// since the states went stale are asked about at once.
    public func want(_ ids: [String]) async {
        wanted = ids
        let unknown = ids.filter { !fresh.contains($0) }
        guard !unknown.isEmpty else { return }
        await ask(unknown)
    }

    /// Everything held is stale: on screen it is asked about again, off
    /// screen once it comes back.
    private func invalidate() {
        generation += 1
        fresh = []
    }

    /// Everything on screen again, now: the conversation opened, came
    /// back, or its switches changed.
    public func refresh() async {
        waiting?.cancel()
        waiting = nil
        invalidate()
        if wanted.isEmpty { await readPolicy() } else { await ask(wanted) }
    }

    /// Everything on screen again, no sooner than `spacing` after the last
    /// ask: someone read on, or a message of the reader's joined a run.
    public func soon() {
        guard waiting == nil else { return }
        let elapsed = lastAsked.map { ContinuousClock.now - $0 } ?? spacing
        let delay = max(.zero, spacing - elapsed)
        waiting = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled, let self else { return }
            await self.fire()
        }
    }

    /// Run by `waiting` itself, which is let go of first, not cancelled.
    private func fire() async {
        waiting = nil
        invalidate()
        lastAsked = ContinuousClock.now
        await ask(wanted)
    }

    /// The policy alone, for a conversation that shows none of the
    /// reader's messages yet: its switch is still offered.
    public func readPolicy() async {
        let asked = generation
        guard let answer = try? await routes.receipts(conversation, messageIds: []), asked == generation else { return }
        guard answer.receipts != shown.policy else { return }
        take(answer.receipts)
        continuation.yield(shown)
    }

    /// The policy as answered; off, no state but `sent` is kept.
    private func take(_ policy: ReceiptPolicy) {
        shown.policy = policy
        if !policy.enabled { shown.states = [:] }
    }

    private func ask(_ ids: [String]) async {
        guard !ids.isEmpty else { return }
        lastAsked = ContinuousClock.now
        let asked = generation
        fresh.formUnion(ids)
        var start = ids.startIndex
        while start < ids.endIndex {
            let end = min(start + Self.batch, ids.endIndex)
            let part = Array(ids[start..<end])
            start = end
            guard let answer = try? await routes.receipts(conversation, messageIds: part) else {
                if asked == generation { fresh.subtract(part) }
                continue
            }
            guard asked == generation else { return }
            let before = shown
            // One the server left out is no message the reader may see.
            for id in part { shown.states[id] = nil }
            for message in answer.messages { shown.states[message.messageId] = message }
            take(answer.receipts)
            if shown != before { continuation.yield(shown) }
        }
    }

    /// The conversation's switch, as the reader set it; the policy it
    /// answers, then every state again.
    public func set(enabled: Bool) async throws {
        let policy = try await routes.setReceipts(conversation, enabled: enabled)
        waiting?.cancel()
        waiting = nil
        invalidate()
        take(policy)
        continuation.yield(shown)
        await refresh()
    }

    /// Who read one message, asked each time it is looked at.
    public func reads(_ messageId: String) async throws -> MessageReads {
        let asked = generation
        let reads = try await routes.messageReads(conversation, messageId: messageId)
        guard asked == generation else { return reads }
        let before = shown
        take(reads.receipts)
        if reads.receipts.enabled {
            shown.states[messageId] = MessageReceipt(messageId: messageId, state: reads.state, agentAt: reads.agent?.at)
        }
        if shown != before { continuation.yield(shown) }
        return reads
    }

    deinit {
        listening?.cancel()
        waiting?.cancel()
        continuation.finish()
    }
}

extension AgentClient: ReceiptRoutes {
    private static func base(_ conversation: HappyLink.Message.Conversation) -> String {
        switch conversation {
        case .agent(let id): "/v0/agents/\(escape(id))"
        case .channel(let id): "/v0/messaging/channels/\(escape(id))"
        }
    }

    public func receipts(_ conversation: HappyLink.Message.Conversation, messageIds: [String]) async throws -> ReceiptsAnswer {
        let ids = messageIds.map(Self.escape).joined(separator: ",")
        return try await decode(ReceiptsAnswer.self, "GET", Self.base(conversation) + "/receipts?messageIds=" + ids)
    }

    public func messageReads(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> MessageReads {
        try await decode(MessageReads.self, "GET", Self.base(conversation) + "/messages/\(Self.escape(messageId))/reads")
    }

    public func setReceipts(_ conversation: HappyLink.Message.Conversation, enabled: Bool) async throws -> ReceiptPolicy {
        struct Answer: Decodable { var receipts: ReceiptPolicy }
        return try await decode(Answer.self, "PUT", Self.base(conversation) + "/receipts", json: .object(["enabled": .bool(enabled)])).receipts
    }
}

/// The person's own "Send read receipts" (5.4), a user setting: on unless
/// set to `false`.
public enum ReceiptSettingKeys {
    public static let send = "receipts.send"

    public static func sends(_ values: [String: JSONValue]) -> Bool {
        values[send] != .bool(false)
    }
}

/// The server's own read receipt settings (5.4), the owner's alone to
/// change, through `PATCH /v0/config` `settings`: whether any conversation has
/// receipts, how long read times are kept, and above how many members a
/// conversation keeps none. Each left unset reads as its default.
public struct ServerReceiptSettings: Equatable, Sendable {
    public static let enabledKey = "receipts.enabled"
    public static let readTimesDaysKey = "receipts.readTimesDays"
    public static let smallGroupKey = "receipts.smallGroupMaxMembers"
    public static let readTimesDaysRange = 0...365
    public static let smallGroupRange = 2...100_000

    public var enabled: Bool
    /// Days read times are kept; 0 keeps none.
    public var readTimesDays: Int
    /// A conversation with more members keeps no read times.
    public var smallGroupMaxMembers: Int

    public init(enabled: Bool = true, readTimesDays: Int = 30, smallGroupMaxMembers: Int = 100) {
        self.enabled = enabled
        self.readTimesDays = readTimesDays
        self.smallGroupMaxMembers = smallGroupMaxMembers
    }

    /// From `GET /v0/config`'s answer: each one's effective value, which
    /// `settings` holds, else the default.
    public init(config answer: JSONValue) {
        let config = answer["config"] ?? answer
        func value(_ key: String) -> JSONValue? { config["settings"]?[key] }
        func whole(_ key: String) -> Int? { value(key)?.numberValue.flatMap { Int(exactly: $0) } }
        self.init(enabled: value(Self.enabledKey) != .bool(false),
                  readTimesDays: whole(Self.readTimesDaysKey) ?? 30,
                  smallGroupMaxMembers: whole(Self.smallGroupKey) ?? 100)
    }
}

extension AgentClient {
    public func serverReceiptSettings() async throws -> ServerReceiptSettings {
        ServerReceiptSettings(config: try await decode(JSONValue.self, "GET", "/v0/config"))
    }

    /// One of `ServerReceiptSettings`' keys, as the owner set it; the
    /// settings as the server then holds them.
    public func setServerReceiptSetting(_ key: String, _ value: JSONValue) async throws -> ServerReceiptSettings {
        ServerReceiptSettings(config: try await decode(JSONValue.self, "PATCH", "/v0/config", json: .object(["settings": .object([key: value])])))
    }
}
