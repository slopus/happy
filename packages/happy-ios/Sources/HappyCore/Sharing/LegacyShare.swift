import Foundation
import HappyCrypto
import HappyStore
import HappyWire

/// The sheet learns the current state from the relay. Only records whose
/// keys the app shared can be listed, opened or sent to.
public struct LegacyShare: Sendable {
    public let account: String
    public let source: any ShareAccessSource
    let transport: any HTTPTransport

    public init(account: String, source: any ShareAccessSource, transport: any HTTPTransport = URLSessionTransport()) {
        self.account = account
        self.source = source
        self.transport = transport
    }

    /// The entire Keychain entry is replaced on refresh. Never unwrap a
    /// session outside the 200 most recent chats we can offer.
    static func recent(_ rows: [SessionRecord], unnamed: String, key: (SessionRecord) -> Data?) -> ([ChatPicker.Chat], [String: Data]) {
        let recent = rows.filter { $0.decryptable && !$0.isArchived }.sorted {
            $0.lastActivityAt == $1.lastActivityAt ? $0.id < $1.id : $0.lastActivityAt > $1.lastActivityAt
        }
        var chats: [ChatPicker.Chat] = [], keys: [String: Data] = [:]
        for row in recent {
            if chats.count == 200 { break }
            guard let data = key(row) else { continue }
            keys[row.id] = data
            chats.append(.init(destination: .agent(row.id), kind: .task, title: row.title ?? unnamed, mark: .placeholder(seed: row.avatarSeed),
                               line: row.metadata?["path"]?.stringValue, time: Double(row.lastActivityAt)))
        }
        return (chats, keys)
    }

    struct Open: Sendable {
        var session: SessionRecord
        var key: Data
        var api: HappyAPI
    }

    func open(_ id: String) async throws -> Open {
        let access = try await source.access(for: account)
        guard let key = access.sessions?[id], let url = URL(string: access.origin) else { throw ShareError.openHappy }
        let api = HappyAPI(serverURL: url, clientID: "ios/share", transport: transport, token: access.token)
        let cipher = RecordCipher(key: key)
        var cursor: String?
        repeat {
            try Task.checkCancellation()
            let page: SessionsPage
            do { page = try await api.sessions(changedSince: nil, cursor: cursor) }
            catch APIError.unauthorized { throw ShareError.openHappy }
            if let row = page.sessions.first(where: { $0.id == id }), let metadata = cipher.decrypt(base64: row.metadata) {
                let session = SessionRecord(id: id, seq: row.seq, createdAt: row.createdAt, updatedAt: row.updatedAt, active: row.active, activeAt: row.activeAt,
                    projectId: row.projectId, metadataVersion: row.metadataVersion, metadataCipher: row.metadata, metadata: metadata,
                    agentStateVersion: row.agentStateVersion, agentStateCipher: row.agentState, agentState: row.agentState.flatMap { cipher.decrypt(base64: $0) },
                    dataKeyCipher: nil, decryptable: true)
                guard !session.isArchived else { throw SendingError.unknownSession }
                return Open(session: session, key: key, api: api)
            }
            guard page.hasNext, let next = page.nextCursor, next != cursor else { break }
            cursor = next
        } while true
        throw SendingError.unknownSession
    }

    public func rules(for id: String) async throws -> Rules {
        try await Rules(session: open(id).session)
    }

    public struct Rules: Sendable {
        let session: SessionRecord
        // The relay's attachmentRoutes counts the nonce and MAC as well.
        public static let maxMegabytes = 10
        public static let maxBytes = maxMegabytes * 1024 * 1024 - BlobCipher.headerLength

        public func plan(_ draft: ShareDraft) -> AttachmentSendPlan {
            let plan = OutboxSender.attachmentPlan(.init(text: draft.text, attachments: draft.attachments), session: session)
            let accepted = plan.accepted.filter { $0.size <= Self.maxBytes }
            let rejected = draft.attachments.filter { !accepted.contains($0) }
            return AttachmentSendPlan(accepted: accepted, rejected: rejected, shouldShowUnsupportedAlert: !rejected.isEmpty, shouldSendText: plan.shouldSendText)
        }
    }

    /// An extension has no access to the app's database. A send is one
    /// batch with a stable local ID per file event and one for its text.
    /// The app reads them through normal delta sync like another device's.
    public actor Sender {
        let relay: LegacyShare
        private let localId = UUID().uuidString
        private var records: [SendMessagesRequest.Message] = []
        private var originalKey: Data?
        public init(_ relay: LegacyShare) { self.relay = relay }

        public func send(_ draft: ShareDraft, to id: String, progress: @escaping @Sendable (Double) -> Void = { _ in }) async throws {
            do { try await deliver(draft, to: id, progress: progress) }
            catch APIError.unauthorized { throw ShareError.openHappy }
        }

        private func deliver(_ draft: ShareDraft, to id: String, progress: @escaping @Sendable (Double) -> Void) async throws {
            let current = try await relay.open(id)
            guard originalKey == nil || originalKey == current.key else { throw ShareError.openHappy }
            originalKey = current.key
            let api = current.api, cipher = RecordCipher(key: current.key)
            let plan = Rules(session: current.session).plan(draft)
            guard plan.rejected.isEmpty, !draft.isEmpty else { throw SendingError.unsupportedAttachments }
            let payload = try UserMessageEncoder.encode(.init(text: draft.text, attachments: plan.accepted), session: current.session)
            func encode(_ payload: JSONValue, _ local: String) throws -> SendMessagesRequest.Message {
                .init(content: try cipher.encrypt(bytes: UserMessageEncoder.wireBytes(payload)), localId: local)
            }
            let total = Double(max(1, plan.accepted.count))
            for (index, file) in plan.accepted.enumerated() where index >= records.count {
                try Task.checkCancellation()
                guard try file.fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize == file.size else { throw SendingError.unsupportedAttachments }
                let data = try Data(contentsOf: file.fileURL, options: .mappedIfSafe)
                let blob = try BlobCipher.seal(data, key: BlobCipher.sessionKey(dataKey: current.key), random: SystemRandom())
                let upload = try await api.requestAttachmentUpload(sessionId: id, filename: file.name, size: blob.count)
                try await api.uploadEncryptedBlob(blob, upload: upload) { progress((Double(index) + $0) / total) }
                let local = UUID().uuidString, now = Int64(Date().timeIntervalSince1970 * 1000)
                let record = AttachmentRecord(localId: local, sessionId: id, outboxLocalId: local, path: local, name: file.name, mimeType: file.mimeType,
                    size: file.size, width: file.width, height: file.height, thumbhash: file.thumbhash, createdAt: now)
                records.append(try encode(LegacySyncEngine.filePayload(id: local, time: now, attachment: record, ref: upload.ref), local))
            }
            if records.count == plan.accepted.count { records.append(try encode(payload, localId)) }
            try Task.checkCancellation()
            guard try await relay.source.access(for: relay.account).sessions?[id] == current.key else { throw ShareError.openHappy }
            let answer = try await api.sendMessages(sessionId: id, .init(messages: records))
            let acknowledged = Set(answer.messages.compactMap(\.localId))
            guard records.allSatisfy({ acknowledged.contains($0.localId) }) else { throw SendingError.missingAcknowledgement }
            progress(1)
        }
    }
}
