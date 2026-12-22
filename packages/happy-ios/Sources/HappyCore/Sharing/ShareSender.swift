#if canImport(AVFoundation) && canImport(ImageIO)
import Foundation
import HappyWire

/// Sends what was shared as one message. Made once per message: its ID, the
/// uploads that finished and the DM it opened stay through a retry, so
/// trying again after a lost answer never posts twice.
public actor ShareSender {
    private let id = ClientID.make()
    private let mutationId = ClientID.make()
    private let server: String
    private let source: any ShareAccessSource
    /// Where the copies it uploads from go; the caller's to remove.
    private let directory: URL
    private let makeTransport: @Sendable (String) -> any AgentTransport
    private var prepared: [URL: MessagingDraftFile] = [:]
    /// By file, once its server has it; where it went is `uploadedTo`.
    private var uploaded: [URL: MessagingWire.AttachmentRef] = [:]
    private var uploadedTo: String?
    private var dms: [String: String] = [:]

    /// `server`: the connection's ID.
    public init(server: String, source: any ShareAccessSource, directory: URL,
                makeTransport: @escaping @Sendable (String) -> any AgentTransport = { AgentHTTPTransport(address: "", port: 0, publicUrl: $0, tailcatAvailable: false) }) {
        self.server = server; self.source = source; self.directory = directory; self.makeTransport = makeTransport
    }

    /// `progress`: the share of all the bytes that went.
    public func send(_ attachments: [OutgoingAttachment], text: String, to destination: ChatPicker.Destination, progress: @escaping @Sendable (Double) -> Void = { _ in }) async throws {
        // Before anything is read or sent.
        let access = try await source.access(for: server)
        let transport = makeTransport(access.origin)
        let client = AgentClient(transport: transport, token: access.token, signsIn: true)
        do {
            switch destination {
            case .channel(let channel): try await post(attachments, text: text, to: channel, client: client, progress: progress)
            case .person(let user):
                let channel: String
                if let known = dms[user] { channel = known } else { channel = try await client.openDM(userIds: [user]).id }
                dms[user] = channel
                try await post(attachments, text: text, to: channel, client: client, progress: progress)
            case .agent(let agent): try await tell(attachments, text: text, agent: agent, client: client, progress: progress)
            }
            await transport.close()
        } catch {
            await transport.close()
            // Refused, part-way through an upload too: what arrived is kept
            // by the server and the next try goes on from there.
            if (error as? AgentClientError) == .revoked { throw ShareError.openHappy }
            throw error
        }
    }

    private func post(_ attachments: [OutgoingAttachment], text: String, to channel: String, client: AgentClient, progress: @escaping @Sendable (Double) -> Void) async throws {
        // A file belongs to the channel it was uploaded to.
        if uploadedTo != channel { uploaded = [:]; uploadedTo = channel }
        let total = Double(max(1, attachments.reduce(0) { $0 + $1.size }))
        var done = 0.0
        var files: [MessagingWire.AttachmentRef] = []
        for attachment in attachments {
            try Task.checkCancellation()
            if uploaded[attachment.fileURL] == nil {
                let file: MessagingDraftFile
                if let made = prepared[attachment.fileURL] { file = made } else { file = try await ChannelUploadPreparation.copy(attachment, into: directory) }
                prepared[attachment.fileURL] = file
                let before = done, size = Double(attachment.size)
                let stored = try await client.uploadMessagingFile(channel, file: file) { progress((before + $0 * size) / total) }
                uploaded[attachment.fileURL] = .init(digest: stored.digest, name: attachment.name)
            }
            if let ref = uploaded[attachment.fileURL] { files.append(ref) }
            done += Double(attachment.size)
            progress(done / total)
        }
        _ = try await client.postMessage(channel, id: id, text: text, mentions: [], mentionsChannel: false, attachments: files, replyToId: nil, mutationId: mutationId)
    }

    private func tell(_ attachments: [OutgoingAttachment], text: String, agent: String, client: AgentClient, progress: @escaping @Sendable (Double) -> Void) async throws {
        let mode = try await Self.mode(agent, client: client)
        let files = attachments.enumerated().map { index, file in
            QueuedFile(fileURL: file.fileURL, name: file.name, mimeType: file.mimeType, size: file.size, path: ".happy-uploads/\(id)/\(index)-\(AttachmentRules.safeName(file.name))",
                       width: file.width, height: file.height)
        }
        let message = QueuedMessage(id: id, agentID: agent, text: text, pictures: [], mode: mode, files: files)
        let board = UploadProgressBoard()
        let watch = Task {
            let total = Double(max(1, files.reduce(0) { $0 + $1.size }))
            while !Task.isCancelled {
                let sent = files.enumerated().reduce(0.0) { sum, file in
                    switch board.phase(UploadProgressBoard.fileKey(id, file.offset)) {
                    case .done?: sum + Double(file.element.size)
                    case .uploading(let share)?: sum + share * Double(file.element.size)
                    default: sum
                    }
                }
                progress(sent / total)
                try? await Task.sleep(for: .milliseconds(150))
            }
        }
        defer { watch.cancel() }
        try await client.deliverMessage(message, board: board) { _ in }
        progress(1)
    }

    /// What the agent's chat would send with: its last message's mode, the
    /// person's draft's, then what they start new work on. One that can't be
    /// read fails the send; it is never guessed, for it says what the agent
    /// may do.
    static func mode(_ agent: String, client: AgentClient) async throws -> AgentWire.Mode {
        let start = try await client.bootstrap(agent)
        if let mode = start.mode ?? start.draft?.value?.mode { return mode }
        var settings: [String: JSONValue] = [:]
        typealias Key = ModelPreferences.Key
        for key in [Key.defaultModel, Key.effort, Key.access, Key.provider, Key.memory, Key.start] {
            settings[key] = try await client.userSetting(key)
        }
        return try await client.defaultMode(ModelPreferences(settings))
    }
}
#endif
