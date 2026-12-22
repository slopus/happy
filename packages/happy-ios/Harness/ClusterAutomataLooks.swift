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
/// What is sent there is taken and answered over the events stream.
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

    typealias Event = (type: String, payload: String)

    func runs(_ agentId: String) -> [JSONValue] { Self.runs(automaton: agentId != Self.ordinaryId) + (sent[agentId] ?? []) }

    /// `POST /v0/agents/{id}/send`: the message, on the stream.
    func take(_ body: JSONValue?, to agentId: String) -> [Event] {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        let id = body?["id"]?.stringValue ?? "sent"
        let message = Self.person(id, body?["text"]?.stringValue ?? "", at: now)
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
    private static func person(_ id: String, _ words: String, at: Double) -> JSONValue {
        .object(["id": .string(id), "role": .string("user"), "createdAt": .number(at), "status": .string("accepted"), "delivery": .string("queue"),
                 "mode": .null, "runId": .string("r-\(id)"), "metadata": .object(["userId": .string("steve")]), "content": .array([text(words)])])
    }
    private static func agent(_ id: String, at: Double, _ content: [JSONValue]) -> JSONValue {
        .object(["id": .string(id), "role": .string("agent"), "createdAt": .number(at), "metadata": .object([:]), "content": .array(content)])
    }
    private static func call(_ id: String, _ name: String, _ arguments: [String: JSONValue], shows document: JSONValue? = nil, form: Bool = false) -> JSONValue {
        var block: [String: JSONValue] = ["type": .string("tool_call"), "id": .string(id), "name": .string(name), "status": .string("completed"),
                                          "arguments": .object(arguments), "result": .object(["ok": .bool(true)])]
        if let document { block["presentation"] = .object(["type": .string("gen_ui"), "document": document]) }
        if form { block["form"] = .object(["mode": .string("background"), "state": .string("open"), "expiresAt": .null, "submission": .null]) }
        return .object(block)
    }
    private static func run(_ id: String, at: Double, _ messages: [JSONValue], running: Bool = false) -> JSONValue {
        var run: [String: JSONValue] = ["id": .string(id), "status": .string(running ? "running" : "completed"), "startedAt": .number(at), "messages": .array(messages)]
        if !running { run["endedAt"] = .number(at + 60_000); run["reason"] = .string("completed") }
        return .object(run)
    }

    private static func runs(automaton: Bool) -> [JSONValue] {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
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
            turn(5, "Go on then", [says("l5", "Where should Android go?"), call("l6", "gen_ui", ["title": .string("Track")], shows: AutomataFixtures.formRender, form: true)]),
        ]
        if automaton { turns.append(run("look6", at: now - 14_000, [person("look6-asked", "Also draft the release notes, short please.", at: now - 14_000)], running: true)) }
        return turns
    }
}
#endif
