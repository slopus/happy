import Foundation
import HappyWire

/// One conversation's draft as this phone last had it: the text, when it
/// was touched (the computer's clock of record, desktop's `updatedAt`), and
/// whether the computer has it yet. Empty text is a cleared draft, kept
/// for its stamp.
public struct Draft: Codable, Equatable, Sendable {
    public var text: String
    public var updatedAt: Double
    public var synced: Bool
    /// Selected channel mentions, kept locally with their visible text.
    /// The agent draft wire protocol does not use this field.
    public var mentions: [String: String]?
    /// `@channel` was picked in a channel's draft, kept locally like `mentions`.
    public var mentionsChannel: Bool?
    /// The message a channel's draft answers, whole, so its bar reads at once.
    public var replyTo: MessagingWire.Message?
    /// The message a channel's draft forwards; never beside `replyTo`.
    public var forward: MessageForward?
    var agentReply: AgentReply?

    public init(text: String, updatedAt: Double, synced: Bool, mentions: [String: String]? = nil, mentionsChannel: Bool? = nil, replyTo: MessagingWire.Message? = nil, forward: MessageForward? = nil) {
        self.replyTo = replyTo
        self.forward = forward
        self.text = text
        self.updatedAt = updatedAt
        self.synced = synced
        self.mentions = mentions
        self.mentionsChannel = mentionsChannel
    }
}

/// The drafts kept on this phone for one computer, by agent, beside what
/// else it keeps of that computer (`drafts.json` in its folder), so a
/// draft opens at once, offline too, and one the computer never got is
/// sent when it can be. The computer's copy is the one shared with the
/// person's other devices (`Conversation`).
public actor Drafts {
    private let offline: OfflineFile?
    private var drafts: [String: Draft]?
    private var saving: Task<Void, Never>?

    static let fileName = "drafts.json"

    public init(offline: OfflineFile?) {
        self.offline = offline
    }

    public func draft(_ agentId: String) -> Draft? {
        loaded()[agentId]
    }

    public func keepChannel(_ channelId: String, text: String, mentions: [String: String], mentionsChannel: Bool = false, replyTo: MessagingWire.Message? = nil, forward: MessageForward? = nil, at: Double) {
        let key = "messaging:" + channelId
        guard (loaded()[key]?.updatedAt ?? -.infinity) < at else { return }
        keep(key, Draft(text: text, updatedAt: at, synced: true, mentions: mentions.isEmpty ? nil : mentions, mentionsChannel: mentionsChannel ? true : nil, replyTo: replyTo, forward: forward))
    }

    /// `forward` waits in the channel's draft, in place of any other and of
    /// a reply; what was typed there stays.
    public func attach(_ forward: MessageForward, toChannel channelId: String, at time: Double) {
        let key = "messaging:" + channelId
        let held = loaded()[key]
        var draft = held ?? Draft(text: "", updatedAt: time, synced: true)
        draft.replyTo = nil
        draft.forward = forward
        draft.updatedAt = max(time, (held?.updatedAt ?? 0) + 1)
        keep(key, draft)
    }

    public func channel(_ id: String) -> Draft? { draft("messaging:" + id) }

    /// `prefill` goes into the channel's draft as it would on its
    /// composer, what was typed and attached there kept.
    public func append(_ prefill: ChatPrefill, toChannel channelId: String, at time: Double) {
        let key = "messaging:" + channelId
        let held = loaded()[key]
        var draft = held ?? Draft(text: "", updatedAt: time, synced: true)
        draft.text = prefill.applied(to: draft.text).text
        draft.updatedAt = max(time, (held?.updatedAt ?? 0) + 1)
        keep(key, draft)
    }

    /// `prefill` goes into the agent conversation's draft as it would on
    /// its composer, to be sent to the computer when the conversation opens.
    public func append(_ prefill: ChatPrefill, toAgent agentId: String, at time: Double) {
        let held = loaded()[agentId]
        keep(agentId, Draft(text: prefill.applied(to: held?.text ?? "").text, updatedAt: max(time, (held?.updatedAt ?? 0) + 1), synced: false))
    }

    /// The message waiting over an agent conversation's composer, in place
    /// of any other. Beside its draft, not in it: the computer has the
    /// draft's text, and this phone alone the forward.
    public func forward(toAgent agentId: String) -> MessageForward? { draft("forward:" + agentId)?.forward }

    public func reply(toAgent agentId: String) -> AgentReply? { draft("forward:" + agentId)?.agentReply }

    /// One local slot for the two mutually exclusive composer bars.
    public func attach(reply: AgentReply?, toAgent agentId: String) {
        guard reply?.conversation == nil || reply?.conversation == agentId else { return }
        var draft = Draft(text: "", updatedAt: 0, synced: true)
        draft.agentReply = reply
        keep("forward:" + agentId, reply == nil ? nil : draft)
    }

    public func attach(_ forward: MessageForward?, toAgent agentId: String) {
        keep("forward:" + agentId, forward.map { Draft(text: "", updatedAt: 0, synced: true, forward: $0) })
    }

    /// Keeps `draft` for the agent, or forgets it with nil, and writes the
    /// file off this actor after any write before it.
    public func keep(_ agentId: String, _ draft: Draft?) {
        var all = loaded()
        guard all[agentId] != draft else { return }
        all[agentId] = draft
        drafts = all
        guard let offline else { return }
        let previous = saving
        saving = Task.detached(priority: .utility) {
            await previous?.value
            guard let data = try? JSONEncoder().encode(all) else { return }
            offline.writeExtra(Self.fileName, data: data)
        }
    }

    /// Waits for the writes already asked for.
    public func flush() async {
        await saving?.value
    }

    private func loaded() -> [String: Draft] {
        if let drafts { return drafts }
        let read = offline?.readExtra(Self.fileName).flatMap { try? JSONDecoder().decode([String: Draft].self, from: $0) } ?? [:]
        drafts = read
        return read
    }
}
