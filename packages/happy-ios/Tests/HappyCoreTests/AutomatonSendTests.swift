import HappyTestSupport
import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A Happy Cloud server with an automaton ("auto") and an ordinary chat
/// ("chat"), and no model set up: its catalog can't be read. As
/// `POST /v0/agents/{id}/send` does, it takes a message without a `mode`
/// for the automaton's own agent alone.
private actor ModellessServer: AgentTransport {
    var sent: [(agent: String, body: JSONValue)] = []
    var refused = 0
    var refusedReply: String?
    func refuseReplies(_ code: String?) { refusedReply = code }
    var catalogReads = 0
    var automataReads = 0
    /// How many reads of the automata fail first.
    var failingAutomata = 0
    func failAutomata(_ times: Int) { failingAutomata = times }
    /// Runs while a read of the automata is on its way.
    var duringAutomata: (@Sendable () async -> Void)?
    func meanwhile(_ run: (@Sendable () async -> Void)?) { duringAutomata = run }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ json: String, status: Int = 200) -> HTTP1Response { .init(status: status, body: Data(json.utf8)) }
        if path == "/v0/bootstrap/desktop" {
            return answer(#"{"cursor":"c1","profile":{"userId":"me"},"userSettings":[],"projects":[],"workspaces":[]}"#)
        }
        if path == "/v0/automata" {
            automataReads += 1
            await duringAutomata?()
            if automataReads <= failingAutomata { return answer(#"{"error":"later"}"#, status: 503) }
            return answer(#"{"automata":[{"id":"a1","name":"Captain","agentId":"auto"}]}"#)
        }
        if path == "/v0/config" {
            catalogReads += 1
            return answer(#"{"error":"no models"}"#, status: 503)
        }
        if path.contains("/messages") { return answer(#"{"cursor":"c1","hasMore":false,"runs":[]}"#) }
        if path.hasSuffix("/bootstrap") {
            let id = path.split(separator: "/")[2]
            return answer(#"{"agent":{"id":"\#(id)","status":"idle"},"mode":null,"pending":[],"cursor":"c1"}"#)
        }
        if method == "POST", path.hasSuffix("/send") {
            let agent = String(path.split(separator: "/")[2])
            let value = try JSONDecoder().decode(JSONValue.self, from: body ?? Data())
            guard agent == "auto" || value["mode"] != nil else {
                refused += 1
                return answer(#"{"code":"invalid_request","error":"Pass `mode`."}"#, status: 400)
            }
            sent.append((agent, value))
            if value["replyToId"] != nil, let refusedReply {
                return answer(#"{"code":"\#(refusedReply)","error":"refused"}"#, status: 409)
            }
            return answer("{}")
        }
        return answer("{}", status: 404)
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":false,\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func close() {}

    func modes() -> [String: Bool] { Dictionary(sent.map { ($0.agent, $0.body["mode"] != nil) }, uniquingKeysWith: { $1 }) }
}

/// A message to an automaton goes without a model of the phone's own
/// (API.md, "Automata": its model is a setting of the automaton, never per
/// message); any other agent's still waits for one.
final class AutomatonSendTests: XCTestCase {
    private func eventually(_ what: String, _ condition: @escaping @Sendable () async -> Bool) async throws {
        for _ in 0..<400 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("not in time: \(what)")
    }

    private func engine(_ server: ModellessServer) async -> SyncEngine {
        let directory = TestScratch.directory.appendingPathComponent("automaton-send-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: directory)
        await engine.start()
        return engine
    }

    func testAMessageToAnAutomatonNeedsNoModelHere() async throws {
        let server = ModellessServer()
        let engine = await engine(server)
        try await eventually("delivery allowed") { await engine.deliveryAllowed }
        let client = AgentClient(transport: server, token: "t")
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "auto", persistence: engine)
        await conversation.setDisplay(.automatonReplies)
        await conversation.start()
        let taken = await conversation.send(id: "m1", text: "Ship it")
        XCTAssertTrue(taken)
        try await eventually("sent") { await server.modes()["auto"] == false }
        let message = await server.sent.first?.body
        XCTAssertEqual(message?["id"]?.stringValue, "m1")
        XCTAssertEqual(message?["text"]?.stringValue, "Ship it")
        await conversation.stop()
        await engine.stop()
    }

    /// A channel's message forwarded to an automaton, with a comment and
    /// alone, needs no model either (docs/messaging-replies-forwards.md).
    func testAForwardToAnAutomatonNeedsNoModelHere() async throws {
        let server = ModellessServer()
        let engine = await engine(server)
        try await eventually("delivery allowed") { await engine.deliveryAllowed }
        let conversation = Conversation(client: AgentClient(transport: server, token: "t"), store: engine.spaces, agentId: "auto", persistence: engine)
        await conversation.setDisplay(.automatonReplies)
        await conversation.start()
        let original = MessageForward(MessagingWire.Message(id: "o1", channelId: "plans", seq: 1, authorUserId: "olga", text: "We ship on Monday.", createdAt: 5, version: "v"), isPublic: true)
        let taken = await conversation.send(id: "m1", text: "Can we?", forward: original)
        let alone = await conversation.send(id: "m2", text: "", forward: original)
        XCTAssertTrue(taken && alone)
        try await eventually("both sent") { await server.sent.count >= 2 }
        let bodies = await server.sent.map(\.body)
        XCTAssertEqual(bodies.map { $0["id"]?.stringValue }, ["m1", "m2"])
        XCTAssertEqual(bodies.map { $0["text"]?.stringValue }, ["Can we?", ""])
        for body in bodies {
            XCTAssertNil(body["mode"])
            XCTAssertEqual(body["forward"], .object(["channelId": .string("plans"), "messageId": .string("o1")]))
        }
        await conversation.stop()
        await engine.stop()
    }

    /// A sticker to an automaton needs none either (docs/stickers.md).
    func testAStickerToAnAutomatonNeedsNoModelHere() async throws {
        let server = ModellessServer()
        let engine = await engine(server)
        try await eventually("delivery allowed") { await engine.deliveryAllowed }
        let conversation = Conversation(client: AgentClient(transport: server, token: "t"), store: engine.spaces, agentId: "auto", persistence: engine)
        await conversation.setDisplay(.automatonReplies)
        await conversation.start()
        let sticker = Sticker(id: "s1", packId: "p", emoji: ["🎉"], description: "Confetti", image: .init(digest: "d", width: 512, height: 256))
        let taken = await conversation.send(id: "m1", text: "", sticker: sticker)
        XCTAssertTrue(taken)
        try await eventually("sent") { await server.sent.count == 1 }
        let body = await server.sent.first?.body
        XCTAssertNil(body?["mode"])
        XCTAssertEqual(body?["content"], .array([.object(["type": .string("sticker"), "stickerId": .string("s1")])]))
        await conversation.stop()
        await engine.stop()
    }

    /// Written before the phone knew what it was: the outbox knows by the list.
    func testTheOutboxKnowsAnAutomatonByTheList() async throws {
        let server = ModellessServer()
        let engine = await engine(server)
        try await eventually("automata read") { await server.automataReads > 0 }
        try await engine.enqueueMessage(QueuedMessage(id: "m1", agentID: "auto", text: "Hi", pictures: [], mode: nil))
        try await eventually("sent") { await server.modes()["auto"] == false }
        await engine.stop()
    }

    /// A delivery task picked up by deliverWaiting before the acknowledgement
    /// can reach the engine after the outbox row has already gone.
    func testLateEnqueueAfterConfirmationDoesNotResend() async throws {
        let server = ModellessServer()
        let engine = await engine(server)
        try await eventually("delivery allowed") { await engine.deliveryAllowed }
        let first = QueuedMessage(id: "m1", agentID: "auto", text: "Can we?", pictures: [], mode: nil)
        try await engine.enqueueMessage(first)
        try await eventually("confirmed") { (try? await engine.queuedMessages(for: "auto").isEmpty) == true }
        try await engine.enqueueMessage(QueuedMessage(id: "m2", agentID: "auto", text: "Next", pictures: [], mode: nil))
        try await engine.enqueueMessage(first)
        try await eventually("drained") { (try? await engine.queuedMessages(for: "auto").isEmpty) == true }
        let ids = await server.sent.map { $0.body["id"]?.stringValue }
        XCTAssertEqual(ids, ["m1", "m2"])
        await engine.stop()
    }

    func testRefusedReplyRetriesAfterReopeningTheQueue() async throws {
        for code in ["reply_deleted", "empty", "service_message", "unfinished"] {
            let directory = TestScratch.directory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: directory) }
            let server = ModellessServer()
            await server.refuseReplies(code)
            let client = AgentClient(transport: server, token: "t")
            let first = SyncEngine(client: client, directory: directory)
            await first.start()
            try await eventually("delivery allowed") { await first.deliveryAllowed }
            let item = ChatItem(id: "original", role: .agent, pieces: [.text("Ready?")], delivery: .sent)
            let reply = try XCTUnwrap(AgentReply(item, in: [item], agentId: "auto"))
            try await first.enqueueMessage(.init(id: "one", agentID: "auto", text: "Yes", pictures: [], mode: nil, replyTo: reply))
            try await first.enqueueMessage(.init(id: "two", agentID: "auto", text: "Later", pictures: [], mode: nil))
            try await eventually("reply refused") { (try? await first.queuedMessages(for: "auto").first?.failure) != nil }
            await first.stop()

            let engine = SyncEngine(client: client, directory: directory)
            await engine.start()
            try await eventually("delivery allowed again") { await engine.deliveryAllowed }
            let queue = try await engine.queuedMessages(for: "auto")
            XCTAssertEqual(queue.map(\.id), ["one", "two"], code)
            XCTAssertEqual(queue.first?.replyTo, reply, code)
            let chat = Conversation(client: client, store: engine.spaces, agentId: "auto", persistence: engine)
            await chat.setDisplay(.automatonReplies)
            let updates = Updates(chat.updates)
            await chat.start()
            _ = await updates.next { $0.items.contains { $0.id == "one" && $0.replyTo != nil } }
            if code == "unfinished" { await server.refuseReplies(nil) }
            await chat.retry("one")
            try await eventually("retry posted") { await server.sent.count >= 2 }
            let attempts = await server.sent
            let retry = try XCTUnwrap(attempts.dropFirst().first?.body)
            XCTAssertEqual(retry["text"], .string("Yes"), code)
            XCTAssertEqual(retry["replyToId"]?.stringValue, code == "unfinished" ? "original" : nil, code)
            if code == "unfinished" || retry["replyToId"] == nil {
                try await eventually("following message delivered") { (try? await engine.queuedMessages(for: "auto").isEmpty) == true }
                let ids = await server.sent.map { $0.body["id"]?.stringValue }
                XCTAssertEqual(ids, ["one", "one", "two"], code)
                let retried = await updates.next { $0.items.contains { $0.id == "one" && ($0.replyTo != nil) == (code == "unfinished") } }
                XCTAssertNotNil(retried, code)
            }
            await chat.stop()
            await engine.stop()
        }
    }

    func testAnOrdinaryChatStillWaitsForAModel() async throws {
        let server = ModellessServer()
        let engine = await engine(server)
        try await eventually("automata read") { await server.automataReads > 0 }
        try await engine.enqueueMessage(QueuedMessage(id: "m1", agentID: "chat", text: "Hi", pictures: [], mode: nil))
        try await eventually("asked for one") { await server.catalogReads > 0 }
        try await Task.sleep(for: .milliseconds(200))
        let (sent, refused) = await (server.sent.count, server.refused)
        XCTAssertEqual(sent, 0)
        XCTAssertEqual(refused, 0, "never sent without one")
        let waiting = try await engine.queuedMessages(for: "chat")
        XCTAssertEqual(waiting.map(\.id), ["m1"])
        await engine.stop()
    }

    func testAReadOfTheAutomataThatFailedIsAskedAgainAndDecidesNothing() async throws {
        let server = ModellessServer()
        await server.failAutomata(1)
        let engine = await engine(server)
        let seen = Seen()
        let watch = Task { for await home in await engine.snapshots() { seen.take(home) } }
        try await eventually("read again") { seen.settled }
        XCTAssertTrue(seen.missed, "said so meanwhile")
        XCTAssertFalse(seen.agentWhileMissed, "never any agent's for want of the list")
        watch.cancel()
        await engine.stop()
    }

    /// Asked for again before every answer, as a slow connection's home
    /// does: the first answer counts, never read over and over in vain.
    func testAnAnswerCountsThoughItWasAskedForAgain() async throws {
        let server = ModellessServer()
        let directory = TestScratch.directory.appendingPathComponent("automaton-send-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: directory)
        await server.meanwhile { [weak engine] in
            await engine?.refreshAutomata()
            try? await Task.sleep(for: .milliseconds(20))
        }
        let seen = Seen()
        let watch = Task { for await home in await engine.snapshots() { seen.take(home) } }
        await engine.start()
        try await eventually("known") { seen.settled }
        await server.meanwhile(nil)
        watch.cancel()
        await engine.stop()
    }

    private final class Seen: @unchecked Sendable {
        private let lock = NSLock()
        private var state = (settled: false, missed: false, agent: false)
        var settled: Bool { lock.withLock { state.settled } }
        var missed: Bool { lock.withLock { state.missed } }
        var agentWhileMissed: Bool { lock.withLock { state.agent } }
        func take(_ home: HomeSnapshot) {
            lock.withLock {
                if home.automataSettled { state.settled = true }
                if home.automataMissed {
                    state.missed = true
                    if ConversationKind.of("auto", home: home) == .agent { state.agent = true }
                }
            }
        }
    }
}
