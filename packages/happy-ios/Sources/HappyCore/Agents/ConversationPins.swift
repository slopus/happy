import Foundation
import HappyWire

/// One pinned message (sidebar-folders-mentions-presence 10): who pinned
/// it, when, and the message's first 200 characters as they were then.
public struct MessagePin: Decodable, Equatable, Sendable {
    public struct Preview: Decodable, Equatable, Sendable {
        /// "user" or "agent".
        public var authorKind: String
        public var authorId: String?
        public var text: String
        public var createdAt: Double

        public init(authorKind: String, authorId: String?, text: String, createdAt: Double) {
            self.authorKind = authorKind
            self.authorId = authorId
            self.text = text
            self.createdAt = createdAt
        }
    }

    public var messageId: String
    public var pinnedBy: MessageReactions.Reactor
    public var pinnedAt: Double
    public var preview: Preview

    public init(messageId: String, pinnedBy: MessageReactions.Reactor, pinnedAt: Double, preview: Preview) {
        self.messageId = messageId
        self.pinnedBy = pinnedBy
        self.pinnedAt = pinnedAt
        self.preview = preview
    }
}

/// What a conversation's pins read, pin and unpin answer.
public struct PinsAnswer: Decodable, Equatable, Sendable {
    public var pins: [MessagePin]
    public var pinsRevision: Int?

    public init(pins: [MessagePin], pinsRevision: Int?) {
        self.pins = pins
        self.pinsRevision = pinsRevision
    }
}

/// The pin routes, an agent conversation's and a channel's alike.
public protocol PinRoutes: Sendable {
    func pins(_ conversation: HappyLink.Message.Conversation) async throws -> PinsAnswer
    func pin(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> PinsAnswer
    func unpin(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> PinsAnswer
}

/// A conversation's pinned messages, shared with everyone who sees it:
/// read when it opens, read again when `conversation.pins.updated` names
/// a revision other than the one held (the event is an invalidation, so
/// a preview never rides it), and after the stream resumes.
public actor ConversationPins {
    public struct State: Equatable, Sendable {
        /// Newest pin first, unless someone reordered them.
        public var pins: [MessagePin] = []
        public var revision = 0
        public var loaded = false

        public init(pins: [MessagePin] = [], revision: Int = 0, loaded: Bool = false) {
            self.pins = pins
            self.revision = revision
            self.loaded = loaded
        }

        public func pinned(_ messageId: String) -> Bool { pins.contains { $0.messageId == messageId } }
    }

    /// The server's limit.
    public static let maxPins = 50

    public nonisolated let conversation: HappyLink.Message.Conversation
    public nonisolated let updates: AsyncStream<State>
    private let continuation: AsyncStream<State>.Continuation
    private let routes: PinRoutes
    private let events: @Sendable () async -> AsyncStream<Store.ConversationEvent>
    private(set) public var state = State()
    private var listening: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var readAgain = false

    public init(routes: PinRoutes, conversation: HappyLink.Message.Conversation, events: @escaping @Sendable () async -> AsyncStream<Store.ConversationEvent>) {
        self.routes = routes
        self.conversation = conversation
        self.events = events
        (updates, continuation) = AsyncStream.makeStream(of: State.self, bufferingPolicy: .bufferingNewest(1))
    }

    /// Follows the server's store: only this conversation's pin events.
    public init(routes: PinRoutes, store: Store, conversation: HappyLink.Message.Conversation) {
        let (key, id): (String, String) = switch conversation {
        case .agent(let id): ("agentId", id)
        case .channel(let id): ("channelId", id)
        }
        self.init(routes: routes, conversation: conversation) {
            await store.events(matching: [Self.updated], onResume: true) { $0["payload"]?[key]?.stringValue == id }
        }
    }

    public static let updated = "conversation.pins.updated"

    public func start() {
        guard listening == nil else { return }
        let events = events
        listening = Task { [weak self] in
            for await event in await events() {
                guard let self else { return }
                switch event {
                case .event(let envelope): await self.heard(revision: envelope["payload"]?["revision"]?.numberValue.flatMap(Int.init(exactly:)))
                case .resync: await self.read()
                }
            }
        }
        read()
    }

    public func stop() {
        listening?.cancel()
        listening = nil
        reading?.cancel()
        reading = nil
    }

    private func heard(revision: Int?) {
        if let revision, revision == state.revision, state.loaded { return }
        read()
    }

    /// One read at a time; one asked for meanwhile runs after it.
    private func read() {
        guard reading == nil else {
            readAgain = true
            return
        }
        reading = Task { [weak self, routes, conversation] in
            let answer = try? await routes.pins(conversation)
            await self?.read(answer)
        }
    }

    private func read(_ answer: PinsAnswer?) {
        reading = nil
        if let answer { take(answer) }
        if readAgain {
            readAgain = false
            read()
        }
    }

    private func take(_ answer: PinsAnswer) {
        state.pins = answer.pins
        state.revision = answer.pinsRevision ?? state.revision
        state.loaded = true
        continuation.yield(state)
    }

    public func pin(_ messageId: String) async throws {
        take(try await routes.pin(conversation, messageId: messageId))
    }

    public func unpin(_ messageId: String) async throws {
        take(try await routes.unpin(conversation, messageId: messageId))
    }

    deinit {
        listening?.cancel()
        continuation.finish()
    }
}

extension AgentClient: PinRoutes {
    private static func pinsPath(_ conversation: HappyLink.Message.Conversation) -> String {
        switch conversation {
        case .agent(let id): "/v0/agents/\(escape(id))"
        case .channel(let id): "/v0/messaging/channels/\(escape(id))"
        }
    }

    public func pins(_ conversation: HappyLink.Message.Conversation) async throws -> PinsAnswer {
        try await decode(PinsAnswer.self, "GET", "\(Self.pinsPath(conversation))/pins")
    }

    /// A new pin goes first; one already pinned stays where it is.
    public func pin(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> PinsAnswer {
        try await decode(PinsAnswer.self, "POST", "\(Self.pinsPath(conversation))/messages/\(Self.escape(messageId))/pin", json: .object([:]))
    }

    public func unpin(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> PinsAnswer {
        try await decode(PinsAnswer.self, "POST", "\(Self.pinsPath(conversation))/messages/\(Self.escape(messageId))/unpin", json: .object([:]))
    }
}
