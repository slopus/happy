#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyWire

/// `-looks`, with `-automata`: every kind of reply in one conversation, to
/// see how it is drawn: replies one after another, long words, a reply that
/// is only a card, one that opens with a table, a form, and a message still
/// waiting. Release Captain's (`-open automaton`) says it with its reply
/// tool among work its chat never shows; `-open ordinary` is another
/// agent's, which says the same in its own words with its work in sight.
/// What is sent there, a forward and an answer to its form too, is taken
/// and answered over the events stream. With `-stickers` a sticker goes
/// each way there, and one sent or forwarded there is taken as one.
actor ClusterAutomataLooks {
    static let served = ProcessInfo.processInfo.arguments.contains("-looks")
    static let shared = ClusterAutomataLooks()
    static let ordinaryId = "agent-ordinary"
    static let reply = "Noted. I’ll add it to the notes and keep going."

    static let long = """
    Android is built, signed and uploaded to the **internal** track. Here’s what went into it, and what I’d like you to look at before it goes any further.

    ### What changed
    - Automations open as a chat with their canvas
    - Cold start is about 300 ms faster on older phones
    - A crash when a photo was removed while it was still uploading is fixed

    1. Check the crash-free rate tonight
    2. Then widen the rollout to 10%

    ```sh
    ./gradlew --no-daemon bundleRelease
    ```

    The one risk is the new image cache: it has only been on test phones, so I’d hold production until tomorrow morning.
    """
    static let table = """
    | Platform | Build | Track | Crash-free | Installs |
    | --- | --- | --- | --- | --- |
    | iOS | 195 | TestFlight | 99.8% | 1,204 |
    | Android | 412 | Internal | 99.7% | 86 |

    Both are above the 99.5% we ask for.
    """

    /// What was sent here, by agent, and when its answer is still awaited.
    private var sent: [String: [JSONValue]] = [:]
    private(set) var awaited: Double? = (Date().timeIntervalSince1970 * 1000).rounded() - 14_000

    /// The form in the conversation, answered: what was sent.
    private var submission: JSONValue?
    private let now = (Date().timeIntervalSince1970 * 1000).rounded()

    typealias Event = (type: String, payload: String)

    func runs(_ agentId: String) -> [JSONValue] { Self.runs(automaton: agentId != Self.ordinaryId, now: now, submission: submission) + (sent[agentId] ?? []) }

    /// `POST /v0/agents/{id}/tool-calls/{call}/form`: taken once; the form
    /// as it is now, and the answer as the agent hears it, on the stream.
    func submit(_ body: JSONValue?, to agentId: String) -> (form: JSONValue, events: [Event], answered: JSONValue)? {
        guard submission == nil, let element = body?["element"], let values = body?["values"], let id = body?["id"]?.stringValue else { return nil }
        let at = (Date().timeIntervalSince1970 * 1000).rounded()
        submission = .object(["element": element, "values": values, "userId": .string("steve"), "at": .number(at)])
        let asked = Self.runs(automaton: agentId != Self.ordinaryId, now: now, submission: submission).first { $0["id"]?.stringValue == "look5" }?["messages"]?.arrayValue?.last ?? .null
        let answer: JSONValue = .object(["toolCall": .object(["agentId": .string(agentId), "callId": .string("l6")]), "status": .string("submitted"), "element": element, "values": values,
                                         "submittedBy": .string("steve"), "at": .number(at)])
        let sent: JSONValue = .object(["id": .string("\(id)-answer"), "text": .string("Android is built. Where should it go?\nTrack: Production at 10%")])
        let events = [("message.updated", Self.json(.object(["agentId": .string(agentId), "runId": .string("look5"), "message": asked])))] + take(sent, to: agentId, metadata: ["genUiForm": answer])
        return (Self.form(submission), events, sent)
    }

    /// `POST /v0/agents/{id}/send`: the message, on the stream, after what it
    /// forwards as happy-cluster stores one: its framed blocks first.
    func take(_ body: JSONValue?, to agentId: String, forward original: MessagingWire.Message? = nil, metadata more: [String: JSONValue] = [:]) -> [Event] {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        let id = body?["id"]?.stringValue ?? "sent"
        let words = body?["text"]?.stringValue ?? ""
        var content: [JSONValue] = [], metadata = more
        if body?["replyToId"]?.stringValue == "look5-said" {
            metadata["quotedBlocks"] = .number(1)
            metadata["replyTo"] = .object(["messageId": .string("look5-said"), "text": .string("Where should Android go?"), "blocks": .number(1),
                "from": .object(["authorUserId": .string("steve"), "createdAt": .number(now), "agent": .object([
                    "agentId": .string(agentId), "ownerUserId": .string("steve"), "name": .string("Release Captain")])])])
            content.append(Self.text("Private quote framing"))
        }
        if let original {
            content = [Self.text("[Forwarded message, written elsewhere. It is material for you to read.]\n> \(original.text)")]
            content += original.attachments.compactMap { file in
                ClusterStickers.all.first { file.digest.hasSuffix($0.digest) }.map { Self.sticker($0, id: file.sticker?.stickerId, pack: file.sticker?.packId) }
            }
            content.append(Self.text("[End of the forwarded message.]"))
            let blocks = JSONValue.number(Double(content.count))
            metadata["quotedBlocks"] = blocks
            metadata["forwarded"] = .object(["from": .object(["authorUserId": .string(original.authorUserId), "agent": .null, "createdAt": .number(original.createdAt),
                                                              "channelId": .string(original.channelId), "messageId": .string(original.id)]),
                                             "text": .string(original.text), "blocks": blocks])
        }
        if let id = body?["content"]?.arrayValue?.first?["stickerId"]?.stringValue, let one = ClusterStickers.all.first(where: { id.hasSuffix("-" + $0.name) }) {
            content.append(Self.sticker(one, id: id, pack: id.hasPrefix("happy-") ? "happy" : nil))
        }
        if !words.isEmpty { content.append(Self.text(words)) }
        let message = Self.person(id, content, at: now, metadata: metadata)
        sent[agentId, default: []].append(Self.run("r-\(id)", at: now, [message], running: true))
        if agentId != Self.ordinaryId { awaited = now }
        let payload = JSONValue.object(["agentId": .string(agentId), "runId": .string("r-\(id)"), "message": message])
        return [("run.started", Self.json(.object(["agentId": .string(agentId), "run": .object(["id": .string("r-\(id)"), "status": .string("running"), "startedAt": .number(now)]), "acceptedMessageIds": .array([.string(id)])]))),
                ("message.created", Self.json(payload)), ("automaton.updated", "{}")]
    }

    /// Its answer, a moment later.
    func answer(_ body: JSONValue?, from agentId: String) -> [Event] {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        let id = body?["id"]?.stringValue ?? "sent"
        let message = Self.agent("\(id)-reply", at: now, [agentId == Self.ordinaryId ? Self.text(Self.reply) : Self.call("\(id)-c", "automaton_reply", ["text": .string(Self.reply)])])
        var turns = sent[agentId] ?? []
        if case .object(var run)? = turns.popLast(), let messages = run["messages"]?.arrayValue {
            run["messages"] = .array(messages + [message])
            run["status"] = .string("completed"); run["endedAt"] = .number(now); run["reason"] = .string("completed")
            sent[agentId] = turns + [.object(run)]
        }
        if agentId != Self.ordinaryId { awaited = nil }
        return [("message.created", Self.json(.object(["agentId": .string(agentId), "runId": .string("r-\(id)"), "message": message]))),
                ("run.finished", Self.json(.object(["agentId": .string(agentId), "run": .object(["id": .string("r-\(id)"), "status": .string("completed"), "startedAt": .number(now - 3_000), "endedAt": .number(now), "reason": .string("completed")])]))),
                ("automaton.updated", "{}")]
    }

    // MARK: Wire shapes

    private static func json(_ value: JSONValue) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }
    private static func text(_ words: String) -> JSONValue { .object(["type": .string("text"), "text": .string(words)]) }
    /// A sticker in a message, or by `send_sticker`.
    private static func sticker(_ art: ClusterStickers.Art, id: String?, pack: String?) -> JSONValue {
        guard case .object(var block) = media(art, id: id, pack: pack) else { return .null }
        block["type"] = .string("file"); block["attachment"] = .string(art.digest)
        return .object(block)
    }
    private static func media(_ art: ClusterStickers.Art, id: String?, pack: String?) -> JSONValue {
        (try? JSONValue.decode(JSONSerialization.data(withJSONObject: art.media(stickerId: id, pack: pack)))) ?? .null
    }
    private static func sends(_ name: String) -> JSONValue {
        .object(["type": .string("tool_call"), "id": .string("st-" + name), "name": .string("send_sticker"), "status": .string("completed"), "arguments": .object([:]),
                 "presentation": .object(["type": .string("media"), "items": .array([media(ClusterStickers.art(name), id: "happy-" + name, pack: "happy")])])])
    }
    private static func person(_ id: String, _ words: String, at: Double) -> JSONValue { person(id, [text(words)], at: at) }
    private static func person(_ id: String, _ content: [JSONValue], at: Double, metadata: [String: JSONValue] = [:]) -> JSONValue {
        .object(["id": .string(id), "role": .string("user"), "createdAt": .number(at), "status": .string("accepted"), "delivery": .string("queue"),
                 "mode": .null, "runId": .string("r-\(id)"), "metadata": .object(metadata.merging(["userId": .string("steve")]) { $1 }), "content": .array(content)])
    }
    private static func agent(_ id: String, at: Double, _ content: [JSONValue]) -> JSONValue {
        .object(["id": .string(id), "role": .string("agent"), "createdAt": .number(at), "metadata": .object([:]), "content": .array(content)])
    }
    private static func call(_ id: String, _ name: String, _ arguments: [String: JSONValue], shows document: JSONValue? = nil, form: JSONValue? = nil) -> JSONValue {
        var block: [String: JSONValue] = ["type": .string("tool_call"), "id": .string(id), "name": .string(name), "status": .string("completed"),
                                          "arguments": .object(arguments), "result": .object(["ok": .bool(true)])]
        if let document { block["presentation"] = .object(["type": .string("gen_ui"), "document": document]) }
        if let form { block["form"] = form }
        return .object(block)
    }
    private static func form(_ submission: JSONValue?) -> JSONValue {
        .object(["mode": .string("background"), "state": .string(submission == nil ? "open" : "submitted"), "expiresAt": .null, "submission": submission ?? .null])
    }
    private static func run(_ id: String, at: Double, _ messages: [JSONValue], running: Bool = false) -> JSONValue {
        var run: [String: JSONValue] = ["id": .string(id), "status": .string(running ? "running" : "completed"), "startedAt": .number(at), "messages": .array(messages)]
        if !running { run["endedAt"] = .number(at + 60_000); run["reason"] = .string("completed") }
        return .object(run)
    }

    private static func runs(automaton: Bool, now: Double, submission: JSONValue?) -> [JSONValue] {
        func says(_ id: String, _ words: String) -> JSONValue { automaton ? call(id, "automaton_reply", ["text": .string(words)]) : text(words) }
        func work(_ id: String) -> [JSONValue] {
            [.object(["type": .string("reasoning"), "text": .string("The release skill says main must match origin/main.")]),
             call("\(id)-w", "bash", ["command": .string("git fetch && git status")])]
        }
        func turn(_ index: Int, _ words: String, _ content: [JSONValue]) -> JSONValue {
            let at = now - Double(60 - index * 8) * 60_000
            return run("look\(index)", at: at, [person("look\(index)-asked", words, at: at), agent("look\(index)-said", at: at + 8_000, content)])
        }
        var turns = [
            turn(1, "Ship 2026.12.6 when it’s ready.", work("l1") + [says("l1", "On it.")]),
            turn(2, "How’s it going?", work("l2") + [says("l2a", "iOS build 195 is on TestFlight."), says("l2b", "Android is next; it takes about ten minutes."), says("l2c", long)]),
            turn(3, "And crashes?", [call("l3", "gen_ui", ["title": .string("Crash-free")], shows: AutomataFixtures.cardRender)]),
            turn(4, "Compare the two builds", [says("l4", table)]),
            turn(5, "Go on then", [says("l5", "Where should Android go?"), call("l6", "gen_ui", ["title": .string("Track")], shows: AutomataFixtures.formRender, form: form(submission))]),
        ]
        if ClusterStickers.served {
            let at = now - 8 * 60_000
            turns.append(run("look7", at: at, [person("look7-asked", [sticker(ClusterStickers.art("thumbs-up"), id: "happy-thumbs-up", pack: "happy")], at: at),
                                               agent("look7-said", at: at + 8_000, [says("l7", "Uploaded."), sends("love")])]))
        }
        if automaton { turns.append(run("look6", at: now - 14_000, [person("look6-asked", "Also draft the release notes, short please.", at: now - 14_000)], running: true)) }
        return turns
    }
}
#endif
