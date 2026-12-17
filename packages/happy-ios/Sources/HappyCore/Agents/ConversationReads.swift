import Foundation
import HappyWire

/// How far one person read a conversation (sidebar-folders-mentions-
/// presence 5): the newest message they read, its time, and when they
/// last looked; a channel's also has the message's `seq`.
public struct SeenRead: Decodable, Equatable, Sendable {
    public var userId: String
    public var readMessageId: String?
    public var readSeq: Int?
    /// The read message's time.
    public var readAt: Double?
    /// When they last looked.
    public var seenAt: Double?

    public init(userId: String, readMessageId: String?, readSeq: Int? = nil, readAt: Double?, seenAt: Double?) {
        self.userId = userId
        self.readMessageId = readMessageId
        self.readSeq = readSeq
        self.readAt = readAt
        self.seenAt = seenAt
    }
}

/// Who has seen the reader's newest message: the others whose read reached
/// it, the latest look first.
public struct SeenBy: Equatable, Sendable {
    public var messageId: String
    public var readers: [SeenRead]

    /// None where nobody else has: `writtenAt` is the message's time, so a
    /// read of a later message counts too.
    public static func of(_ reads: [SeenRead], me: String?, messageId: String?, writtenAt: Double?, seq: Int? = nil) -> SeenBy? {
        guard let messageId else { return nil }
        let readers = reads.filter { read in
            guard read.userId != me else { return false }
            if read.readMessageId == messageId { return true }
            if let seq, let readSeq = read.readSeq { return readSeq >= seq }
            if let writtenAt, let readAt = read.readAt { return readAt >= writtenAt }
            return false
        }.sorted { ($0.seenAt ?? 0) > ($1.seenAt ?? 0) }
        return readers.isEmpty ? nil : SeenBy(messageId: messageId, readers: readers)
    }
}

/// What the reads routes answer.
public struct ReadsAnswer: Decodable, Equatable, Sendable {
    public var reads: [SeenRead]
}

public protocol ReadRoutes: Sendable {
    func reads(_ conversation: HappyLink.Message.Conversation) async throws -> ReadsAnswer
}

/// Who has read a conversation how far: read when it opens and after the
/// stream resumes, then moved by each `conversation.seen` or
/// `messaging.seen.updated` naming it (sent only when a read position
/// moved on).
public actor ConversationReads {
    public nonisolated let conversation: HappyLink.Message.Conversation
    public nonisolated let updates: AsyncStream<[SeenRead]>
    private let continuation: AsyncStream<[SeenRead]>.Continuation
    private let routes: ReadRoutes
    private let events: @Sendable () async -> AsyncStream<Store.ConversationEvent>
    private let now: @Sendable () -> Double
    private(set) public var reads: [SeenRead] = []
    private var listening: Task<Void, Never>?

    public static let agentSeen = "conversation.seen"
    public static let channelSeen = "messaging.seen.updated"

    public init(routes: ReadRoutes, conversation: HappyLink.Message.Conversation, now: @escaping @Sendable () -> Double = { Date().timeIntervalSince1970 * 1000 },
                events: @escaping @Sendable () async -> AsyncStream<Store.ConversationEvent>) {
        self.routes = routes
        self.conversation = conversation
        self.now = now
        self.events = events
        (updates, continuation) = AsyncStream.makeStream(of: [SeenRead].self, bufferingPolicy: .bufferingNewest(1))
    }

    public init(routes: ReadRoutes, store: Store, conversation: HappyLink.Message.Conversation) {
        let (type, key, id): (String, String, String) = switch conversation {
        case .agent(let id): (Self.agentSeen, "agentId", id)
        case .channel(let id): (Self.channelSeen, "channelId", id)
        }
        self.init(routes: routes, conversation: conversation) {
            await store.events(matching: [type], onResume: true) { $0["payload"]?[key]?.stringValue == id }
        }
    }

    public func start() {
        guard listening == nil else { return }
        let events = events
        listening = Task { [weak self] in
            for await event in await events() {
                guard let self else { return }
                switch event {
                case .event(let envelope): await self.moved(envelope["payload"] ?? .null)
                case .resync: await self.read()
                }
            }
        }
        Task { await read() }
    }

    public func stop() {
        listening?.cancel()
        listening = nil
    }

    private func read() async {
        guard let answer = try? await routes.reads(conversation) else { return }
        reads = answer.reads
        continuation.yield(reads)
    }

    private func moved(_ payload: JSONValue) {
        guard let userId = payload["userId"]?.stringValue else { return }
        func number(_ key: String) -> Double? { payload[key]?.numberValue }
        // A channel's carries no seenAt: it was seen as it was read, now.
        let read = SeenRead(userId: userId, readMessageId: payload["readMessageId"]?.stringValue,
                                    readSeq: number("readSeq").flatMap { Int(exactly: $0) }, readAt: number("readAt"), seenAt: number("seenAt") ?? now())
        reads = [read] + reads.filter { $0.userId != userId }
        continuation.yield(reads)
    }

    deinit {
        listening?.cancel()
        continuation.finish()
    }
}

extension AgentClient: ReadRoutes {
    public func reads(_ conversation: HappyLink.Message.Conversation) async throws -> ReadsAnswer {
        switch conversation {
        case .agent(let id): try await decode(ReadsAnswer.self, "GET", "/v0/agents/\(Self.escape(id))/reads")
        case .channel(let id): try await decode(ReadsAnswer.self, "GET", "/v0/messaging/channels/\(Self.escape(id))/reads")
        }
    }
}
