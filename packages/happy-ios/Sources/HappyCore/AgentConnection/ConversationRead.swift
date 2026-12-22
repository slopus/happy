import Foundation
import HappyWire

/// How far the person read one agent conversation, and the mentions of
/// them in it still unread (§3.3): the bootstrap's `conversationReads`,
/// and `conversation.read.updated`.
public struct ConversationRead: Codable, Equatable, Sendable {
    public var agentId: String
    public var taskId: String?
    public var readMessageId: String?
    public var readAt: Double?
    public var seenAt: Double?
    /// Unread mentions, counted up to 99.
    public var mentions: Int
    /// The oldest unread mention's message, to scroll to.
    public var firstMentionId: String?

    public init(agentId: String, taskId: String? = nil, readMessageId: String? = nil, readAt: Double? = nil, seenAt: Double? = nil, mentions: Int = 0, firstMentionId: String? = nil) {
        self.agentId = agentId
        self.taskId = taskId
        self.readMessageId = readMessageId
        self.readAt = readAt
        self.seenAt = seenAt
        self.mentions = mentions
        self.firstMentionId = firstMentionId
    }

    enum CodingKeys: String, CodingKey { case agentId, taskId, readMessageId, readAt, seenAt, mentions, firstMentionId }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        agentId = try container.decode(String.self, forKey: .agentId)
        taskId = (try? container.decodeIfPresent(String.self, forKey: .taskId)) ?? nil
        readMessageId = (try? container.decodeIfPresent(String.self, forKey: .readMessageId)) ?? nil
        readAt = (try? container.decodeIfPresent(Double.self, forKey: .readAt)) ?? nil
        seenAt = (try? container.decodeIfPresent(Double.self, forKey: .seenAt)) ?? nil
        mentions = (try? container.decodeIfPresent(Int.self, forKey: .mentions)) ?? 0
        firstMentionId = (try? container.decodeIfPresent(String.self, forKey: .firstMentionId)) ?? nil
    }
}

/// What a server says it supports (`health.capabilities`), as the
/// bootstrap carries it: a feature shows only where its flag is true.
public struct ServerHealth: Codable, Equatable, Sendable {
    public var capabilities: [String: Bool]

    public init(capabilities: [String: Bool] = [:]) { self.capabilities = capabilities }

    enum CodingKeys: String, CodingKey { case capabilities }

    /// A flag it can't read is off.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let raw = (try? container.decodeIfPresent([String: JSONValue].self, forKey: .capabilities)) ?? nil
        capabilities = (raw ?? [:]).compactMapValues(\.boolValue)
    }

    public func supports(_ flag: String) -> Bool { capabilities[flag] == true }
}
