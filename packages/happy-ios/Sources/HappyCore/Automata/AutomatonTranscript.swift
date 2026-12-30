import Foundation
import HappyWire

/// How much of a conversation's transcript is shown (desktop's
/// `HappyAgentTranscriptDisplay`). It is the same conversation either way,
/// read and written through the same routes.
public enum TranscriptDisplay: Equatable, Sendable {
    /// Everything, as every chat.
    case full
    /// An automaton's root agent's conversation as people read it: their
    /// own messages (and the rows their form answers and Gen UI actions
    /// make), each `automaton_reply` call as the agent's message in its
    /// words, each sticker it sent, and each `gen_ui` call as the card or form it shows. Its
    /// other text, thinking, tool calls, results, failures and turn rows
    /// are left out. The working line shows only while a reply is pending
    /// (`Conversation.setReplyPending`), never from the run's state.
    case automatonReplies
}

/// One line of an automaton's log: what its root agent wrote with
/// `automaton_log`, shown on its canvas card, never in its chat.
public struct AutomatonLogLine: Equatable, Sendable, Identifiable {
    /// The call's ID, stable while its text streams in and after.
    public var id: String
    public var text: String
    /// When the call was made, in ms; nil where not known.
    public var at: Double?

    public init(id: String, text: String, at: Double?) {
        self.id = id; self.text = text; self.at = at
    }
}

/// The `automatonReplies` projection over a conversation's items, pure so
/// it is tested on Linux.
public enum AutomatonTranscript {
    /// The tool an automaton's root agent replies to people with; its `text` argument is the reply.
    public static let replyTool = "automaton_reply"
    /// The tool any agent sends a sticker with. Others that show stickers, to look at, are its work.
    public static let stickerTool = "send_sticker"
    /// Its log, `{text}`: shown on its card, never in its chat.
    public static let logTool = "automaton_log"
    /// Its status, `{state, title, …}`.
    public static let statusTool = "automaton_status"

    /// Whether `items`, a whole transcript's, are an automaton's own
    /// agent's: the server offers these tools to no other.
    public static func isAutomatons(_ items: [ChatItem]) -> Bool {
        items.contains { item in
            guard case .tool(let tool) = item.role else { return false }
            return tool.name == replyTool || tool.name == logTool || tool.name == statusTool
        }
    }

    /// Any agent's Gen UI card or form, which an automaton asks people with.
    public static let genUITool = "gen_ui"

    /// `items` as an automaton's chat shows them (`TranscriptDisplay.automatonReplies`).
    /// An item kept as it was keeps its making; a reply made from a call
    /// is the same making while its call is (`ChatItem.derived`).
    public static func shown(_ items: [ChatItem]) -> [ChatItem] {
        items.compactMap { item in
            switch item.role {
            case .user, .actionResult, .formAnswer, .formRecord, .divider:
                return item
            case .tool(let tool):
                if tool.name == genUITool || tool.presentation?.type == "gen_ui" {
                    // Its card or form, never the call's own line: one on its
                    // way or refused shows nothing.
                    guard !item.pieces.isEmpty || tool.presentation?.formRef != nil else { return nil }
                    return item.derived(1) { $0.turn = nil }
                }
                if tool.name == stickerTool {
                    // A sticker it sent is a reply too.
                    let stickers = item.pieces.filter { if case .sticker = $0 { true } else { false } }
                    guard !stickers.isEmpty, !tool.failed else { return nil }
                    return item.derived(3) { $0.pieces = stickers; $0.turn = nil }
                }
                guard tool.name == replyTool, !tool.failed, let text = replyText(tool), !text.isEmpty else { return nil }
                return item.derived(2) { reply in
                    reply.role = .agent
                    if tool.status != "completed" { reply.unfinished = true; reply.canAnswerWhileWorking = false }
                    reply.pieces = Conversation.pieces(text, shown: [:], streaming: tool.running)
                    reply.turn = nil
                }
            case .agent, .collaborator, .own, .failure, .thinking, .turnEnd, .question, .trace, .section, .unreadable, .configuration, .service, .call, .callUnavailable:
                return nil
            }
        }
    }

    /// A reply call's words, trimmed; nil while it says nothing yet.
    static func replyText(_ tool: ChatItem.Tool) -> String? {
        guard let text = tool.arguments?["text"]?.stringValue else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// An automaton's log, oldest first: each `automaton_log` call's text in
    /// its root agent's transcript, the same items its chat is shown from.
    /// A refused call, or one that says nothing yet, is no line.
    public static func log(_ items: [ChatItem]) -> [AutomatonLogLine] {
        items.compactMap { item in
            guard case .tool(let tool) = item.role, tool.name == logTool, !tool.failed,
                  let text = tool.arguments?["text"]?.stringValue, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return AutomatonLogLine(id: tool.callId.isEmpty ? item.id : tool.callId, text: text, at: item.madeAt)
        }
    }

    /// The last `count` lines, as the canvas card shows them.
    public static func tail(_ lines: [AutomatonLogLine], count: Int = 5) -> [AutomatonLogLine] {
        Array(lines.suffix(count))
    }

    /// The working line an automaton's chat shows: "Thinking" with the time
    /// since its reply was asked for, while one is; never from the run.
    public static func activity(replyPendingSince: Double?) -> Activity? {
        replyPendingSince.map { Activity(phase: .thinking, startedAt: $0) }
    }

    /// Enough messages for a screen, and the most older pages read for them.
    static let fillsTo = 12
    static let fillPages = 12
}

/// Since when an automaton owes a person a reply: as the server says it
/// (`Automaton.replyPendingSince`), and from the moment something was sent
/// here until the server has said so, so "Thinking" shows at once.
public struct ReplyWait: Equatable, Sendable {
    public private(set) var served: Double?
    public private(set) var asked: Double?

    public init() {}

    public var since: Double? { served ?? asked }

    /// The person sent a message or a form just now.
    public mutating func ask(at now: Double) {
        if served == nil { asked = now }
    }

    /// What the server last said. Once it named a wait, its word is all
    /// there is: cleared there, nothing is awaited here.
    public mutating func hear(_ since: Double?) {
        if since != nil || served != nil { asked = nil }
        served = since
    }

    /// The server never said it waits (`patience` passed): nothing does.
    public mutating func giveUp() { asked = nil }

    public static let patience: Duration = .seconds(12)
}
