import Foundation
import HappyWire

/// Who is typing in a conversation (sidebar-folders-mentions-presence 6):
/// each `conversation.typing` event names a person typing until its
/// `expiresAt`, or stopping; a lost stop clears itself when it expires.
/// The events are live only, never replayed, so a resumed stream starts
/// with nobody typing. The reader's own are left out.
public struct TypingPeople: Equatable, Sendable {
    /// Each typer, by user ID, until when (ms).
    public private(set) var until: [String: Double] = [:]
    /// Who started first stays first.
    public private(set) var order: [String] = []

    public init() {}

    /// `payload` laid over: true when it changed who is typing.
    @discardableResult
    public mutating func apply(_ payload: JSONValue, me: String?, now: Double) -> Bool {
        guard let userId = payload["userId"]?.stringValue, userId != me else { return false }
        let before = self
        if payload["typing"]?.boolValue == true {
            let expires = payload["expiresAt"]?.numberValue ?? now + Self.lapse
            until[userId] = expires
            if !order.contains(userId) { order.append(userId) }
        } else {
            until[userId] = nil
            order.removeAll { $0 == userId }
        }
        prune(now: now)
        return before.order != order
    }

    /// Those whose typing lapsed are gone: true when any was.
    @discardableResult
    public mutating func prune(now: Double) -> Bool {
        let lapsed = until.filter { $0.value <= now }.map(\.key)
        guard !lapsed.isEmpty else { return false }
        for id in lapsed { until[id] = nil }
        order.removeAll { lapsed.contains($0) }
        return true
    }

    public mutating func clear() {
        until = [:]
        order = []
    }

    /// The typers, first first.
    public var userIds: [String] { order }
    /// When the next one lapses.
    public var nextLapse: Double? { until.values.min() }

    /// A typing event's own lapse when it carries none: 6 s.
    public static let lapse: Double = 6000
}

/// What the reader tells while they type: `true` at most every 3 s while
/// the text has words, `false` once it is cleared or sent.
public struct TypingTeller: Equatable, Sendable {
    public static let interval: Double = 3000
    private var lastTrue: Double?

    public init() {}

    /// What to tell now the text is `text`: nil for nothing.
    public mutating func edited(_ text: String, now: Double) -> Bool? {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return stopped() }
        if let lastTrue, now - lastTrue < Self.interval { return nil }
        lastTrue = now
        return true
    }

    /// Sent, or gone: `false` once, if `true` was told.
    public mutating func stopped() -> Bool? {
        guard lastTrue != nil else { return nil }
        lastTrue = nil
        return false
    }
}

extension AgentClient {
    /// The reader typing in `conversation`, or not; answers 204.
    public func tellTyping(_ conversation: HappyLink.Message.Conversation, typing: Bool) async throws {
        let path = switch conversation {
        case .agent(let id): "/v0/agents/\(Self.escape(id))/typing"
        case .channel(let id): "/v0/messaging/channels/\(Self.escape(id))/typing"
        }
        _ = try await send("POST", path, json: .object(["typing": .bool(typing), "mutationId": .string(ClientID.make())]))
    }
}
