import Foundation
import HappyWire

/// Happy Messaging's routes on a Happy Cloud server (`/v0/messaging`):
/// channels and DMs between people, read and written directly, as the
/// other cluster routes are. Writes carry a `mutationId` the caller keeps
/// across retries; edits carry the version they change as `If-Match`.
extension AgentClient {
    static func messaging(_ path: String) -> String { "/v0/messaging" + path }

    private func messagingValue<T: Decodable>(_ type: T.Type, _ method: String, _ path: String, json: JSONValue? = nil, ifMatch: String? = nil, key: String? = nil) async throws -> T {
        let response = try await send(method, Self.messaging(path), json: json, headers: ifMatch.map { ["If-Match": $0] } ?? [:])
        do {
            if let key {
                let value = try JSONValue.decode(response.body)
                guard let inner = value[key] else { throw AgentClientError.invalidResponse }
                return try JSONDecoder().decode(T.self, from: JSONEncoder().encode(inner))
            }
            return try JSONDecoder().decode(T.self, from: response.body)
        } catch { throw AgentClientError.invalidResponse }
    }

    // MARK: Channels

    /// Every channel and DM the person is in, archived ones left out.
    public func joinedChannels() async throws -> MessagingWire.ChannelList {
        try await messagingValue(MessagingWire.ChannelList.self, "GET", "/channels")
    }

    /// The public channels the person isn't in.
    public func browseChannels() async throws -> [MessagingWire.Channel] {
        struct Page: Decodable { var channels: [Lossy<MessagingWire.Channel>] }
        return try await messagingValue(Page.self, "GET", "/channels/browse").channels.compactMap(\.value)
    }

    public struct ChannelDetail: Decodable, Equatable, Sendable {
        public var channel: MessagingWire.Channel
        public var membership: MessagingWire.Membership?
        public var read: MessagingWire.ReadState?
    }

    public func channel(_ id: String) async throws -> ChannelDetail {
        try await messagingValue(ChannelDetail.self, "GET", "/channels/\(Self.escape(id))")
    }

    public func createChannel(name: String, topic: String, visibility: MessagingWire.Channel.Visibility, userIds: [String], mutationId: String) async throws -> MessagingWire.JoinedChannel {
        var body: [String: JSONValue] = ["name": .string(name), "visibility": .string(visibility.rawValue), "mutationId": .string(mutationId)]
        if !topic.isEmpty { body["topic"] = .string(topic) }
        if !userIds.isEmpty { body["userIds"] = .array(userIds.map(JSONValue.string)) }
        return try await messagingValue(MessagingWire.JoinedChannel.self, "POST", "/channels", json: .object(body))
    }

    /// What a channel's settings change; nil leaves a field as it is.
    public struct ChannelChange: Equatable, Sendable {
        public var name: String?
        public var topic: String?
        public var visibility: MessagingWire.Channel.Visibility?
        public var archived: Bool?

        public init(name: String? = nil, topic: String? = nil, visibility: MessagingWire.Channel.Visibility? = nil, archived: Bool? = nil) {
            self.name = name
            self.topic = topic
            self.visibility = visibility
            self.archived = archived
        }
    }

    public func updateChannel(_ id: String, _ change: ChannelChange, version: String, mutationId: String) async throws -> MessagingWire.Channel {
        var body: [String: JSONValue] = ["mutationId": .string(mutationId)]
        if let name = change.name { body["name"] = .string(name) }
        if let topic = change.topic { body["topic"] = .string(topic) }
        if let visibility = change.visibility { body["visibility"] = .string(visibility.rawValue) }
        if let archived = change.archived { body["archived"] = .bool(archived) }
        return try await messagingValue(MessagingWire.Channel.self, "PATCH", "/channels/\(Self.escape(id))", json: .object(body), ifMatch: version, key: "channel")
    }

    public func channelMembers(_ id: String) async throws -> [MessagingWire.Member] {
        struct Answer: Decodable { var members: [Lossy<MessagingWire.Member>] }
        return try await messagingValue(Answer.self, "GET", "/channels/\(Self.escape(id))/members").members.compactMap(\.value)
    }

    public func addChannelMembers(_ id: String, userIds: [String], mutationId: String) async throws -> [MessagingWire.Member] {
        struct Answer: Decodable { var members: [Lossy<MessagingWire.Member>] }
        let body: JSONValue = .object(["userIds": .array(userIds.map(JSONValue.string)), "mutationId": .string(mutationId)])
        return try await messagingValue(Answer.self, "POST", "/channels/\(Self.escape(id))/members", json: body).members.compactMap(\.value)
    }

    public func removeChannelMember(_ id: String, userId: String) async throws {
        _ = try await send("DELETE", Self.messaging("/channels/\(Self.escape(id))/members/\(Self.escape(userId))"))
    }

    public func joinChannel(_ id: String) async throws -> MessagingWire.JoinedChannel {
        try await messagingValue(MessagingWire.JoinedChannel.self, "POST", "/channels/\(Self.escape(id))/join", json: .object([:]))
    }

    public func leaveChannel(_ id: String) async throws {
        _ = try await send("POST", Self.messaging("/channels/\(Self.escape(id))/leave"), json: .object([:]))
    }

    public func setChannelNotify(_ id: String, _ notify: MessagingWire.Notify) async throws -> MessagingWire.Membership {
        try await messagingValue(MessagingWire.Membership.self, "PATCH", "/channels/\(Self.escape(id))/membership",
                                 json: .object(["notify": .string(notify.rawValue)]), key: "membership")
    }

    /// The DM with exactly the person and `userIds`, found or made.
    public func openDM(userIds: [String]) async throws -> MessagingWire.JoinedChannel {
        try await messagingValue(MessagingWire.JoinedChannel.self, "POST", "/dms", json: .object(["userIds": .array(userIds.map(JSONValue.string))]))
    }

    // MARK: Messages

    public func channelMessages(_ id: String, beforeSeq: Int? = nil, afterSeq: Int? = nil, limit: Int = 50) async throws -> MessagingWire.MessagePage {
        var query = ["limit=\(limit)"]
        if let beforeSeq { query.append("beforeSeq=\(beforeSeq)") }
        if let afterSeq { query.append("afterSeq=\(afterSeq)") }
        return try await messagingValue(MessagingWire.MessagePage.self, "GET", "/channels/\(Self.escape(id))/messages?" + query.joined(separator: "&"))
    }

    /// Sends a message under the client's own `id`, so a retry after a lost
    /// answer is the same message.
    public func postMessage(_ channelId: String, id: String, text: String, mentions: [String], mutationId: String) async throws -> MessagingWire.Message {
        var body: [String: JSONValue] = ["id": .string(id), "text": .string(text), "mutationId": .string(mutationId)]
        if !mentions.isEmpty { body["mentions"] = .array(mentions.map(JSONValue.string)) }
        return try await messagingValue(MessagingWire.Message.self, "POST", "/channels/\(Self.escape(channelId))/messages", json: .object(body), key: "message")
    }

    public func editMessage(_ channelId: String, messageId: String, text: String, mentions: [String], version: String, mutationId: String) async throws -> MessagingWire.Message {
        let body: JSONValue = .object(["text": .string(text), "mentions": .array(mentions.map(JSONValue.string)), "mutationId": .string(mutationId)])
        return try await messagingValue(MessagingWire.Message.self, "PATCH", "/channels/\(Self.escape(channelId))/messages/\(Self.escape(messageId))",
                                        json: body, ifMatch: version, key: "message")
    }

    public func deleteMessage(_ channelId: String, messageId: String, version: String) async throws -> MessagingWire.Message {
        try await messagingValue(MessagingWire.Message.self, "DELETE", "/channels/\(Self.escape(channelId))/messages/\(Self.escape(messageId))",
                                 ifMatch: version, key: "message")
    }

    public func markChannelRead(_ id: String, seq: Int) async throws -> MessagingWire.ReadState {
        try await messagingValue(MessagingWire.ReadState.self, "POST", "/channels/\(Self.escape(id))/read", json: .object(["seq": .number(Double(seq))]), key: "read")
    }

    /// From the message `seq` on, or, without one, the whole channel.
    public func markChannelUnread(_ id: String, seq: Int?) async throws -> MessagingWire.ReadState {
        let body: JSONValue = .object(seq.map { ["seq": .number(Double($0))] } ?? [:])
        return try await messagingValue(MessagingWire.ReadState.self, "POST", "/channels/\(Self.escape(id))/unread", json: body, key: "read")
    }
}
