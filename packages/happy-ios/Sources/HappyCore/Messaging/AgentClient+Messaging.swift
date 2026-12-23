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
        public var defaultNotify: MessagingWire.Notify?

        public init(name: String? = nil, topic: String? = nil, visibility: MessagingWire.Channel.Visibility? = nil, archived: Bool? = nil, defaultNotify: MessagingWire.Notify? = nil) {
            self.name = name
            self.topic = topic
            self.visibility = visibility
            self.archived = archived
            self.defaultNotify = defaultNotify
        }
    }

    public func updateChannel(_ id: String, _ change: ChannelChange, version: String, mutationId: String) async throws -> MessagingWire.Channel {
        var body: [String: JSONValue] = ["mutationId": .string(mutationId)]
        if let name = change.name { body["name"] = .string(name) }
        if let topic = change.topic { body["topic"] = .string(topic) }
        if let visibility = change.visibility { body["visibility"] = .string(visibility.rawValue) }
        if let level = change.defaultNotify { body["defaultNotify"] = .string(level.rawValue) }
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

    public func setChannelNotify(_ id: String, _ notify: MessagingWire.NotifyChoice) async throws -> MessagingWire.Membership {
        try await messagingValue(MessagingWire.Membership.self, "PATCH", "/channels/\(Self.escape(id))/membership",
                                 json: .object(["notify": .string(notify.wireValue)]), key: "membership")
    }

    public func setChannelHidden(_ id: String, _ hidden: Bool) async throws -> MessagingWire.Membership {
        try await messagingValue(MessagingWire.Membership.self, "PATCH", "/channels/\(Self.escape(id))/membership",
                                 json: .object(["hidden": .bool(hidden)]), key: "membership")
    }

    /// The DM with exactly the person and `userIds`, found or made.
    public func openDM(userIds: [String]) async throws -> MessagingWire.JoinedChannel {
        try await messagingValue(MessagingWire.JoinedChannel.self, "POST", "/dms", json: .object(["userIds": .array(userIds.map(JSONValue.string))]))
    }

    /// The caller's own @happy agent in the channel, nil until they first
    /// summoned it there: its conversation is theirs to open.
    public func channelAgent(_ id: String) async throws -> String? {
        struct Answer: Decodable { var agentId: String? }
        return try await messagingValue(Answer.self, "GET", "/channels/\(Self.escape(id))/agent").agentId
    }

    // MARK: Messages

    public func channelMessages(_ id: String, beforeSeq: Int? = nil, afterSeq: Int? = nil, limit: Int = 50) async throws -> MessagingWire.MessagePage {
        var query = ["limit=\(limit)"]
        if let beforeSeq { query.append("beforeSeq=\(beforeSeq)") }
        if let afterSeq { query.append("afterSeq=\(afterSeq)") }
        let page = try await messagingValue(MessagingWire.MessagePage.self, "GET", "/channels/\(Self.escape(id))/messages?" + query.joined(separator: "&"))
        carriedLinkPreviews.carried(page.linkPreviews)
        return page
    }

    /// The reader's own `emoji` on a channel's message, added or taken back.
    public func channelReact(_ channelId: String, messageId: String, emoji: String, on: Bool) async throws -> ReactionsAnswer {
        try await messagingValue(ReactionsAnswer.self, on ? "PUT" : "DELETE",
                                 "/channels/\(Self.escape(channelId))/messages/\(Self.escape(messageId))/reactions/\(Self.escape(emoji))")
    }

    /// A channel message's reactions read again (an event was missed).
    public func channelReactions(_ channelId: String, messageId: String) async throws -> ReactionsAnswer {
        try await messagingValue(ReactionsAnswer.self, "GET", "/channels/\(Self.escape(channelId))/messages/\(Self.escape(messageId))/reactions")
    }

    /// The message and the ones around it, paged on with its cursors; 404
    /// when it isn't in the channel (a deleted one keeps its place).
    public func channelMessages(_ id: String, aroundId: String, limit: Int) async throws -> MessagingWire.MessagePage {
        let page = try await messagingValue(MessagingWire.MessagePage.self, "GET", "/channels/\(Self.escape(id))/messages?limit=\(limit)&aroundId=\(Self.escape(aroundId))")
        carriedLinkPreviews.carried(page.linkPreviews)
        return page
    }

    /// Sends a message under the client's own `id`, so a retry after a lost
    /// answer is the same message. `mentionsChannel`: its `@channel`
    /// mentions every member but the writer. `replyToId`: the message of
    /// the same channel it answers.
    public func postMessage(_ channelId: String, id: String, text: String, mentions: [String], mentionsChannel: Bool, attachments: [MessagingWire.AttachmentRef], replyToId: String?, mutationId: String) async throws -> MessagingWire.MessageAnswer {
        var body: [String: JSONValue] = ["id": .string(id), "text": .string(text), "mutationId": .string(mutationId)]
        if !mentions.isEmpty { body["mentions"] = .array(mentions.map(JSONValue.string)) }
        if mentionsChannel { body["mentionsChannel"] = .bool(true) }
        if !attachments.isEmpty { body["attachments"] = try JSONValue.decode(JSONEncoder().encode(attachments)) }
        if let replyToId { body["replyToId"] = .string(replyToId) }
        let answer = try await messagingValue(MessagingWire.MessageAnswer.self, "POST", "/channels/\(Self.escape(channelId))/messages", json: .object(body))
        carriedLinkPreviews.carried(answer.linkPreviews)
        return answer
    }

    /// Forwards `source` into `channelId` under the client's own `id`: the
    /// server copies its words, files and cards, and takes nothing else with it.
    public func forwardMessage(_ source: MessagingWire.ForwardSource, to channelId: String, id: String, mutationId: String) async throws -> MessagingWire.MessageAnswer {
        let body: JSONValue = .object(["id": .string(id), "mutationId": .string(mutationId),
                                       "forward": .object(["channelId": .string(source.channelId), "messageId": .string(source.messageId)])])
        return try await messagingValue(MessagingWire.MessageAnswer.self, "POST", "/channels/\(Self.escape(channelId))/messages", json: body)
    }

    /// Sends a sticker, in place of words and files; `replyToId` as `postMessage`'s.
    public func postSticker(_ channelId: String, id: String, stickerId: String, replyToId: String?, mutationId: String) async throws -> MessagingWire.MessageAnswer {
        var body: [String: JSONValue] = ["id": .string(id), "stickerId": .string(stickerId), "mutationId": .string(mutationId)]
        if let replyToId { body["replyToId"] = .string(replyToId) }
        let json = JSONValue.object(body)
        return try await sendingSticker {
            try await messagingValue(MessagingWire.MessageAnswer.self, "POST", "/channels/\(Self.escape(channelId))/messages", json: json)
        }
    }

    /// Whether the server takes `@channel` (`capabilities.channelMentions`).
    public func channelMentionsOffered() async throws -> Bool {
        try await served()["capabilities"]?["channelMentions"]?.boolValue == true
    }

    public func editMessage(_ channelId: String, messageId: String, text: String, mentions: [String], version: String, mutationId: String) async throws -> MessagingWire.MessageAnswer {
        let body: JSONValue = .object(["text": .string(text), "mentions": .array(mentions.map(JSONValue.string)), "mutationId": .string(mutationId)])
        let answer = try await messagingValue(MessagingWire.MessageAnswer.self, "PATCH", "/channels/\(Self.escape(channelId))/messages/\(Self.escape(messageId))",
                                              json: body, ifMatch: version)
        carriedLinkPreviews.carried(answer.linkPreviews)
        return answer
    }

    public func deleteMessage(_ channelId: String, messageId: String, version: String) async throws -> MessagingWire.MessageAnswer {
        try await messagingValue(MessagingWire.MessageAnswer.self, "DELETE", "/channels/\(Self.escape(channelId))/messages/\(Self.escape(messageId))",
                                 ifMatch: version)
    }

    public func markChannelRead(_ id: String, seq: Int) async throws -> MessagingWire.ReadState {
        try await messagingValue(MessagingWire.ReadState.self, "POST", "/channels/\(Self.escape(id))/read", json: .object(["seq": .number(Double(seq))]), key: "read")
    }

    /// From the message `seq` on, or, without one, the whole channel.
    public func markChannelUnread(_ id: String, seq: Int?) async throws -> MessagingWire.ReadState {
        let body: JSONValue = .object(seq.map { ["seq": .number(Double($0))] } ?? [:])
        return try await messagingValue(MessagingWire.ReadState.self, "POST", "/channels/\(Self.escape(id))/unread", json: body, key: "read")
    }

    /// Requests are at most 8 MiB. After an interruption the probe reports
    /// what landed, including a completed upload whose reply was lost.
    public func uploadMessagingFile(_ channelId: String, file: MessagingDraftFile, progress: @escaping @Sendable (Double) -> Void) async throws -> MessagingWire.File {
        struct Answer: Decodable {
            struct Upload: Decodable { var digest: String; var total: Int; var received: [[Int]] }
            var upload: Upload?
            var file: MessagingWire.File?
        }
        let upload = "/channels/\(Self.escape(channelId))/uploads/"
        let path = Self.messaging(upload + Self.escape(file.digest) + "?name=" + Self.escape(file.name))
        var handle: FileHandle?
        defer { try? handle?.close() }
        var received: [ClosedRange<Int>]?
        var failures = 0
        var highWater = 0
        let complete: MessagingWire.File
        while true {
            try Task.checkCancellation()
            let done = received.map(Attachments.count) ?? 0
            var headers = ["Content-Type": file.mime]
            var bytes = Data()
            if let received, let next = Attachments.next(received, size: file.size), !next.isEmpty {
                if handle == nil { handle = try FileHandle(forReadingFrom: file.url) }
                try handle?.seek(toOffset: UInt64(next.lowerBound))
                guard let chunk = try handle?.read(upToCount: next.count), chunk.count == next.count else { throw CocoaError(.fileReadCorruptFile) }
                bytes = chunk
                headers["Content-Range"] = "bytes \(next.lowerBound)-\(next.upperBound - 1)/\(file.size)"
            } else {
                headers["Content-Range"] = "bytes */\(file.size)"
            }
            do {
                let response = try await send("PUT", path, raw: bytes, headers: headers, category: .file, sent: { sent in
                    progress(min(0.99, Double(done + sent) / Double(max(1, file.size))))
                })
                let answer = try JSONDecoder().decode(Answer.self, from: response.body)
                if response.status == 200, let stored = answer.file { complete = stored; break }
                guard response.status == 202, let partial = answer.upload, partial.digest == file.digest, partial.total == file.size else { throw AgentClientError.invalidResponse }
                let now = try MessagingUploadRanges.merge(partial.received, total: file.size)
                let kept = Attachments.count(now)
                if kept > highWater { failures = 0; highWater = kept }
                else if received != nil { throw AgentClientError.invalidResponse }
                received = now
                progress(min(0.99, Double(kept) / Double(max(1, file.size))))
            } catch is CancellationError { throw CancellationError() }
            catch let error as AgentClientError where error == .revoked || error.status.map({ (400..<500).contains($0) && $0 != 408 && $0 != 429 }) == true { throw error }
            catch {
                failures += 1
                guard failures < 5 else { throw error }
                received = nil
                try await Task.sleep(for: .seconds(1 << (failures - 1)))
            }
        }
        // The server posts no recording without its poster.
        if complete.kind == .video, complete.video?.poster == nil {
            let stored = try await uploadMessagingPoster(channelId, file: file, digest: complete.digest)
            progress(1)
            return stored
        }
        progress(1)
        return complete
    }

    /// A recording's poster, its first frame upright; one the draft lacks
    /// (kept by an older build) is made now.
    public func uploadMessagingPoster(_ channelId: String, file: MessagingDraftFile, digest: String) async throws -> MessagingWire.File {
        struct Answer: Decodable { var file: MessagingWire.File? }
        #if canImport(AVFoundation) && canImport(ImageIO)
        let existing = file.poster ?? MessagingDraftMedia.posterURL(for: file.url)
        let poster = FileManager.default.fileExists(atPath: existing.path) ? existing : try await MessagingDraftMedia.makePoster(for: file.url)
        #else
        guard let poster = file.poster else { throw AgentClientError.invalidResponse }
        #endif
        let bytes = try Data(contentsOf: poster)
        let response = try await send("PUT", Self.messaging("/channels/\(Self.escape(channelId))/uploads/" + Self.escape(digest) + "/poster"), raw: bytes,
                                      headers: ["Content-Type": "image/jpeg"], category: .file, sent: { _ in })
        guard let stored = try JSONDecoder().decode(Answer.self, from: response.body).file else { throw AgentClientError.invalidResponse }
        return stored
    }

    public func messagingFile(_ channelId: String, digest: String, variant: MessagingWire.FileVariant? = nil, range: Range<Int>? = nil) async throws -> HTTP1Response {
        let path = "/channels/\(Self.escape(channelId))/files/\(Self.escape(digest))" + (variant.map { "?variant=" + $0.rawValue } ?? "")
        return try await send("GET", Self.messaging(path), headers: range.map { ["Range": MediaPiece.header($0)] } ?? [:], category: .file)
    }

    /// A channel's file known only by its digest (a picture on a Gen UI
    /// card an agent posted), read whole through the same route.
    public func messagingMedia(_ channelId: String, digest: String) -> MediaSource {
        MediaSource(length: nil) { range in
            do {
                let result = try await self.messagingFile(channelId, digest: digest, range: range)
                return try MediaPiece.http(status: result.status, headers: result.headers, body: result.body)
            } catch AgentClientError.status(let status, _, _) where (400..<500).contains(status) && status != 408 && status != 429 {
                throw MediaError.status(status)
            }
        }
    }

    public func messagingMedia(_ channelId: String, file: MessagingWire.File, variant: MessagingWire.FileVariant? = nil) -> MediaSource {
        let length = switch variant {
        case .preview: file.photo?.preview?.size
        case .poster: file.video?.poster?.size
        case nil: file.size
        }
        return MediaSource(length: length) { range in
            do {
                let result = try await self.messagingFile(channelId, digest: file.digest, variant: variant, range: range)
                return try MediaPiece.http(status: result.status, headers: result.headers, body: result.body)
            } catch AgentClientError.status(let status, _, _) where (400..<500).contains(status) && status != 408 && status != 429 {
                throw MediaError.status(status)
            }
        }
    }
}
