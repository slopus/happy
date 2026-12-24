import Foundation

/// Accepted locally before any POST. Every retry, including after a lost
/// acknowledgement or process death, uses this exact message ID and payload.
public struct QueuedMessage: Codable, Equatable, Sendable {
    public struct Picture: Codable, Equatable, Sendable {
        public var mimeType: String
        public var data: Data
        public init(mimeType: String, data: Data) { self.mimeType = mimeType; self.data = data }
    }
    public var id: String
    public var agentID: String
    public var text: String
    public var pictures: [Picture]
    /// Absent in outbox records written before direct file uploads.
    public var files: [QueuedFile]?
    /// Captured before the first upload; retries keep the same execution folder.
    public var workspaceID: String?
    public var mode: AgentWire.Mode?
    /// To an automaton's own agent, which runs on the automaton's model:
    /// it goes without a `mode` where none is known. Absent otherwise.
    public var modeless: Bool?
    public var failure: String?
    /// Stored in the same SQLite row as the first message. A lost creation
    /// response reuses the original task, agent and mutation identifiers.
    var creation: NewTask.Creation?
    var checkSkill: String?
    var retryAfter: Date?
    /// A skill command's `read_skill` request; absent from every other send.
    public var toolRequest: AgentWire.ToolCallRequest?
    /// The channel message it forwards, beside the person's own words; nil
    /// once the server said it is gone.
    public var forward: MessageForward?
    public var replyTo: AgentReply?
    /// A permanent refusal keeps the quote on the failed row until Retry.
    var replyRefused: Bool?
    /// A sticker, which is a message of its own; absent from every other send.
    public var sticker: Sticker?
    public init(id: String, agentID: String, text: String, pictures: [Picture], mode: AgentWire.Mode?, files: [QueuedFile]? = nil, workspaceID: String? = nil,
                toolRequest: AgentWire.ToolCallRequest? = nil, forward: MessageForward? = nil, replyTo: AgentReply? = nil, sticker: Sticker? = nil) {
        self.id = id; self.agentID = agentID; self.text = text; self.pictures = pictures; self.mode = mode
        self.files = files; self.workspaceID = workspaceID; self.toolRequest = toolRequest; self.forward = forward; self.replyTo = replyTo; self.sticker = sticker
    }

    /// Nothing is left of it to send.
    var isEmpty: Bool { text.isEmpty && pictures.isEmpty && (files ?? []).isEmpty && forward == nil && sticker == nil }
}

public enum DeliveryEvent: Sendable {
    case accepted(String)
    case failed(String, String)
    /// The message it forwarded is gone, for the reason said: what else it
    /// holds waits as a failed one does, or, with nothing else, it went too.
    case forwardRefused(String, String)
    case replyRefused(String, String)
    case retrying(String)
    /// The account may deliver again: its computer's owner was checked.
    case allowed
}
