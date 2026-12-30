import Foundation
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

/// What a call hears while agents work: every complete piece of their
/// words, driven through a real `Conversation` by the computer's own events
/// (the wire's `message.updated`, `message.delta`, `run.finished`), and
/// each listed conversation's working state. The scenarios V5, V6, V7 and
/// V8 are the ones desktop and Android cover under the same names.
final class CallUpdatesTests: XCTestCase {
    private let target = CallTarget(agentId: "s", title: "Release", kind: .task, status: .running)
    private let other = CallTarget(agentId: "o", title: "Docs", kind: .task, status: .idle)

    private func object(_ line: String) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
    }

    private func texts(_ update: CallUpdate) throws -> [String] {
        try update.context.map(object).filter { $0["event"] as? String == "assistant_text" }.compactMap { $0["text"] as? String }
    }

    private func said(_ id: String, _ text: String, final: Bool = true, turn: String = "r0") -> CallMessage {
        CallMessage(id: id, role: .assistant, text: text, final: final, turn: turn)
    }

    // MARK: When a piece is complete

    /// Words, then the call that follows them: complete as soon as the
    /// call's block is there, while the call still runs.
    func testV5TextBeforeAToolCallArrivesMidRunOnce() async throws {
        let rig = try await CallUpdatesRig.start(target)
        await rig.send(.message([.words("I'll check the build first.")]))
        try await rig.settles { $0.last?.text == "I'll check the build first." && $0.last?.final == false }
        await rig.send(.message([.words("I'll check the build first."), .call("t1", "exec_command")]))
        try await rig.hears(["I'll check the build first."])
        await rig.send(.message([.words("I'll check the build first."), .call("t1", "exec_command", status: "completed")]))
        await rig.send(.message([.words("I'll check the build first."), .call("t1", "exec_command", status: "completed"), .words("It passes.")]))
        await rig.finish()
        try await rig.hears(["I'll check the build first.", "It passes."])
        await rig.stop()
    }

    /// Words before a question the agent waits on: nothing of the agent's
    /// follows until it is answered, and the call shows no row meanwhile.
    func testV5TextBeforeAQuestionArrivesWhileItWaits() async throws {
        let rig = try await CallUpdatesRig.start(target)
        await rig.send(.message([.words("Two ways to do this."), .call("q1", "request_user_input")]))
        try await rig.hears(["Two ways to do this."])
        await rig.stop()
    }

    /// Reasoning is never told and draws no row unless Show thinking is on,
    /// but the words before it are over all the same.
    func testV5TextBeforeHiddenReasoningArrivesMidRun() async throws {
        let rig = try await CallUpdatesRig.start(target)
        await rig.send(.message([.words("Found the cause."), .thought("The lockfile moved.")]))
        try await rig.hears(["Found the cause."])
        await rig.send(.message([.words("Found the cause."), .thought("The lockfile moved."), .words("Fixing it now."), .call("t1", "exec_command")]))
        try await rig.hears(["Found the cause.", "Fixing it now."])
        await rig.stop()
    }

    /// A later message of the run ends the one before it, whatever it holds.
    func testV5TextEndsWithItsMessageWhenTheNextBegins() async throws {
        let rig = try await CallUpdatesRig.start(target)
        await rig.send(.message([.words("Reading the logs.")]))
        try await rig.settles { $0.last?.text == "Reading the logs." }
        await rig.send(.created("m2", [.thought("Hm.")]))
        try await rig.hears(["Reading the logs."])
        await rig.stop()
    }

    // MARK: None lost

    /// More posts than any window between two looks: all of them, in order.
    func testV6SeveralProgressPostsInOneRunArriveInOrderNoneLost() async throws {
        let targets = FakeCallTargets(directory: [target, other], states: ["s": CallTargetState(target: target, working: true)], focus: "s")
        let context = CallContext(targets: targets)
        _ = await context.initial()
        let posts = (1...45).map { said("p\($0)", "Step \($0) done.") }
        let all = await context.targetChanged(CallTargetState(target: target, messages: posts, working: true))
        XCTAssertEqual(try texts(all), posts.map(\.text))
        let again = await context.targetChanged(CallTargetState(target: target, messages: posts, working: true))
        XCTAssertTrue(again.isEmpty)
    }

    /// A quick answer to a message sent by voice, whole before the phone
    /// first reads the conversation.
    func testV6AnAnswerAlreadyThereWhenTheConversationIsFirstReadArrives() async throws {
        let targets = FakeCallTargets(directory: [target, other], states: ["o": CallTargetState(target: other)], focus: nil)
        let context = CallContext(targets: targets, now: { 1_700_000_000 })
        _ = await context.initial()
        let sent = await context.handle(CallToolCall(id: "c", name: "message", parameters: Data(#"{"to":"s2","text":"Is it green?"}"#.utf8)))
        XCTAssertFalse(sent.isError)
        let first = await targets.sends.first
        let id = try XCTUnwrap(first?.id)
        let state = CallTargetState(target: other, messages: [
            CallMessage(id: "old", role: .assistant, text: "An hour ago.", time: 1_699_996_400_000, turn: "r0"),
            CallMessage(id: id, role: .user, text: "Is it green?", time: 1_700_000_001_000),
            CallMessage(id: "a", role: .assistant, text: "Green.", time: 1_700_000_002_000, turn: "r1"),
        ])
        let update = await context.targetChanged(state)
        XCTAssertEqual(try texts(update), ["Green."])
    }

    // MARK: Let go and followed again

    /// What was said while a conversation was let go arrives when it is
    /// followed again; what was told already doesn't.
    func testV8WhatWasSaidWhileLetGoArrivesOnceWhenFollowedAgain() async throws {
        let more = (0..<12).map { CallTarget(agentId: "x\($0)", title: "Task \($0)", kind: .task, status: .idle) }
        let targets = FakeCallTargets(directory: [target] + more, states: ["s": CallTargetState(target: target, working: true)], focus: "s")
        let context = CallContext(targets: targets, now: { 1_700_000_000 })
        _ = await context.initial()
        let first = await context.targetChanged(CallTargetState(target: target, messages: [said("p1", "One.")], working: true))
        XCTAssertEqual(try texts(first), ["One."])
        for entry in more { _ = await context.focusChanged(to: entry.agentId) }
        let followed = await context.followed
        XCTAssertFalse(followed.contains("s"))
        _ = await context.focusChanged(to: "s")
        let back = await context.targetChanged(CallTargetState(target: target, messages: [said("p1", "One."), said("p2", "Two.")], working: true))
        XCTAssertEqual(try texts(back), ["Two."])
    }

    /// Ten conversations are heard from, not four.
    func testTheLastTenVisitedAreHeard() async throws {
        let list = (0..<12).map { CallTarget(agentId: "x\($0)", title: "Task \($0)", kind: .task, status: .idle) }
        let targets = FakeCallTargets(directory: list, states: [:], focus: nil)
        let context = CallContext(targets: targets)
        _ = await context.initial()
        for entry in list { _ = await context.focusChanged(to: entry.agentId) }
        let followed = await context.followed
        XCTAssertEqual(followed, (2..<12).reversed().map { "x\($0)" })
    }

    // MARK: Working

    /// A conversation nobody followed starts and stops working: said both times.
    func testV7WorkingGoesTrueThenFalseForAnUnfollowedConversation() async throws {
        let targets = FakeCallTargets(directory: [target, other], states: [:], focus: nil)
        let context = CallContext(targets: targets)
        _ = await context.initial()
        var working = other
        working.status = .running
        for (status, expected) in [(CallTarget.Status.running, true), (.idle, false)] {
            working.status = status
            await targets.setDirectory([target, working])
            let due = await context.directoryChanged([target, working])
            XCTAssertTrue(due, "a status is due")
            let events = try await context.directoryUpdate().context.map(object)
            XCTAssertEqual(events.map { $0["event"] as? String }, ["status"])
            let change = try XCTUnwrap((events.first?["changes"] as? [[String: Any]])?.first)
            XCTAssertEqual(change["title"] as? String, "Docs")
            XCTAssertEqual(change["working"] as? Bool, expected)
        }
    }
}

/// One conversation written by the computer's events, as a call reads it:
/// every snapshot goes to a `CallContext`, which says what the call hears.
private final class CallUpdatesRig: @unchecked Sendable {
    enum Block {
        case words(String), thought(String), call(String, String, status: String = "running")
        var json: JSONValue {
            switch self {
            case .words(let text): .object(["type": .string("text"), "text": .string(text)])
            case .thought(let text): .object(["type": .string("reasoning"), "text": .string(text)])
            case .call(let id, let name, let status):
                .object(["type": .string("tool_call"), "id": .string(id), "name": .string(name), "status": .string(status), "arguments": .object([:])])
            }
        }
    }

    struct Event {
        var type: String
        var payload: [String: JSONValue]
        static func message(_ blocks: [Block], id: String = "m") -> Event {
            Event(type: "message.updated", payload: ["agentId": .string("s"), "runId": .string("r0"), "message": CallUpdatesRig.message(id, blocks)])
        }
        static func created(_ id: String, _ blocks: [Block]) -> Event {
            Event(type: "message.created", payload: ["agentId": .string("s"), "runId": .string("r0"), "message": CallUpdatesRig.message(id, blocks)])
        }
    }

    static func message(_ id: String, _ blocks: [Block]) -> JSONValue {
        .object(["id": .string(id), "role": .string("agent"), "createdAt": .number(1), "metadata": .object([:]), "content": .array(blocks.map(\.json))])
    }

    let engine: SyncEngine
    let conversation: Conversation
    let context: CallContext
    let log = Log()
    private var watching: Task<Void, Never>?

    actor Log {
        var messages: [CallMessage] = []
        var heard: [String] = []
        func took(_ state: CallTargetState, _ update: CallUpdate) {
            messages = state.messages
            for line in update.context {
                guard let event = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], event["event"] as? String == "assistant_text" else { continue }
                heard.append(event["text"] as? String ?? "")
            }
        }
    }

    private init(engine: SyncEngine, conversation: Conversation, context: CallContext) {
        self.engine = engine
        self.conversation = conversation
        self.context = context
    }

    static func start(_ target: CallTarget) async throws -> CallUpdatesRig {
        let client = AgentClient(transport: CallUpdatesServer(), token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s")
        let targets = FakeCallTargets(directory: [target], states: [target.agentId: CallTargetState(target: target, working: true)], focus: target.agentId)
        let context = CallContext(targets: targets)
        _ = await context.initial()
        let rig = CallUpdatesRig(engine: engine, conversation: conversation, context: context)
        let updates = conversation.updates
        let log = rig.log
        rig.watching = Task {
            for await snapshot in updates where snapshot.loaded {
                let state = CallTargetState.from(snapshot, target: target)
                await log.took(state, await context.targetChanged(state))
            }
        }
        await conversation.start()
        await conversation.setVisible(true)
        try await rig.settles { $0.contains { $0.role == .user } }
        return rig
    }

    func send(_ event: Event) async {
        await engine.spaces.externalEvent(.object(["type": .string(event.type), "payload": .object(event.payload)]))
    }

    func finish() async {
        await send(Event(type: "run.finished", payload: ["agentId": .string("s"), "run": .object([
            "id": .string("r0"), "status": .string("completed"), "reason": .string("completed"), "startedAt": .number(0), "endedAt": .number(9),
        ])]))
    }

    struct TimedOut: Error { var messages: [CallMessage]; var heard: [String] }

    func settles(_ condition: ([CallMessage]) -> Bool) async throws {
        for _ in 0..<150 {
            if condition(await log.messages) { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        throw TimedOut(messages: await log.messages, heard: await log.heard)
    }

    /// The call has heard exactly these pieces, in order, and hears no more.
    func hears(_ expected: [String], file: StaticString = #filePath, line: UInt = #line) async throws {
        for _ in 0..<150 where await log.heard != expected { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(60))
        let heard = await log.heard
        XCTAssertEqual(heard, expected, file: file, line: line)
    }

    func stop() async {
        watching?.cancel()
        await conversation.stop()
    }
}

/// One agent at work in its one run, with nothing said yet.
private actor CallUpdatesServer: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        let value: JSONValue
        if path.contains("/messages?") {
            let user: JSONValue = .object(["id": .string("u"), "role": .string("user"), "createdAt": .number(0), "metadata": .object([:]), "status": .string("accepted"),
                                           "delivery": .string("queue"), "runId": .string("r0"), "mode": TurnServer.userFields["mode"]!,
                                           "content": .array([.object(["type": .string("text"), "text": .string("go")])])])
            value = .object(["hasMore": .bool(false), "runs": .array([.object([
                "id": .string("r0"), "status": .string("running"), "startedAt": .number(0), "messages": .array([user]),
            ])])])
        } else if path.hasSuffix("/bootstrap") {
            value = .object(["agent": .object(["id": .string("s"), "workspaceId": .string("w"), "status": .string("working")]), "pending": .array([])])
        } else {
            value = .object([:])
        }
        return .init(status: 200, body: try JSONEncoder().encode(value))
    }

    func close() {}
}
