import HappyTestSupport
import Foundation
import XCTest
import HappyWire
@testable import HappyCore

/// One conversation following a numbered stream (`MessageStreams`) through
/// its real `Conversation`: a lost delta mended by a partial without a read,
/// read for at once without partials, a deletion no stale read undoes.
final class ConversationStreamTests: XCTestCase {
    private func open(_ server: NumberedServer, partials: Bool) async -> (Conversation, SyncEngine, Shown, Task<Void, Never>) {
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        await engine.spaces.externalCapabilities(AgentWire.Health.Capabilities(messagePartials: partials))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s")
        let shown = Shown()
        let updates = conversation.updates
        let watching = Task {
            for await snapshot in updates where snapshot.loaded {
                await shown.set(snapshot.items.filter { $0.role == .agent }.map(\.text).joined())
            }
        }
        await conversation.start()
        await conversation.setVisible(true)
        return (conversation, engine, shown, watching)
    }

    private func send(_ engine: SyncEngine, _ type: String, _ payload: [String: JSONValue], cursor: String) async {
        var payload = payload
        payload["agentId"] = .string("s"); payload["runId"] = .string("r0")
        await engine.spaces.externalEvent(.object(["type": .string(type), "cursor": .string(cursor), "payload": .object(payload)]))
    }

    private func delta(_ engine: SyncEngine, _ word: (offset: Int, append: String, seq: Int), cursor: String) async {
        await send(engine, "message.delta", ["messageId": .string("m"), "blockIndex": .number(0), "offset": .number(Double(word.offset)),
                                             "append": .string(word.append), "seq": .number(Double(word.seq))], cursor: cursor)
    }

    func testALostDeltaWaitsForThePartialAndIsNotRead() async throws {
        let server = NumberedServer()
        let (conversation, engine, shown, watching) = await open(server, partials: true)
        defer { watching.cancel() }
        let opened = await shown.waits(for: "Hel")
        XCTAssertTrue(opened)
        await delta(engine, await server.grow("lo"), cursor: "00000002")
        _ = await server.grow(",")  // lost
        await delta(engine, await server.grow(" world"), cursor: "00000004")
        try await Task.sleep(for: .milliseconds(500))
        let held = await shown.text
        XCTAssertEqual(held, "Hello", "the text stays as it was; nothing is spliced past the hole")
        await send(engine, "message.partial", ["message": await server.message, "seq": .number(Double(await server.seq))], cursor: "00000005")
        await delta(engine, await server.grow("!"), cursor: "00000006")
        let mended = await shown.waits(for: "Hello, world!")
        XCTAssertTrue(mended)
        let reads = await server.reads
        XCTAssertEqual(reads, 1, "mended by the partial, not by reading history")
        await conversation.stop()
    }

    func testWithoutPartialsALostDeltaIsReadAtOnceAndOnce() async throws {
        let server = NumberedServer()
        let (conversation, engine, shown, watching) = await open(server, partials: false)
        defer { watching.cancel() }
        _ = await shown.waits(for: "Hel")
        _ = await server.grow("lo")  // lost
        for (index, word) in [" a", " b", " c"].enumerated() {
            await delta(engine, await server.grow(word), cursor: "0000001\(index)")
            try await Task.sleep(for: .milliseconds(30))
        }
        let read = await shown.waits(for: "Hello a b c")
        XCTAssertTrue(read)
        let reads = await server.reads
        XCTAssertEqual(reads, 2, "one read for the hole")
        await conversation.stop()
    }

    func testARunThatFinishesDirtyIsReadOnceMore() async throws {
        let server = NumberedServer()
        await server.lagHistory()
        let (conversation, engine, shown, watching) = await open(server, partials: false)
        defer { watching.cancel() }
        _ = await shown.waits(for: "Hel")
        _ = await server.grow("lo")  // lost
        await delta(engine, await server.grow("!"), cursor: "00000003")
        // Read for once; history still has only what was there when it opened.
        try await Task.sleep(for: .milliseconds(800))
        let once = await server.reads
        XCTAssertEqual(once, 2)
        await server.catchUpHistory()
        await engine.spaces.externalEvent(.object(["type": .string("run.finished"), "cursor": .string("00000004"), "payload": .object([
            "agentId": .string("s"), "run": .object(["id": .string("r0"), "status": .string("completed"), "endedAt": .number(5)])])]))
        let settled = await shown.waits(for: "Hello!")
        XCTAssertTrue(settled, "read again at the run's end")
        let reads = await server.reads
        XCTAssertEqual(reads, 3)
        await conversation.stop()
    }

    func testADeletedMessageStaysGoneThroughStaleWordsAndAStaleRead() async throws {
        let server = NumberedServer()
        let (conversation, engine, shown, watching) = await open(server, partials: true)
        defer { watching.cancel() }
        _ = await shown.waits(for: "Hel")
        await send(engine, "message.deleted", ["messageId": .string("m")], cursor: "00000005")
        let gone = await shown.waits(for: "")
        XCTAssertTrue(gone)
        await delta(engine, (3, "lo", 1), cursor: "00000006")
        await send(engine, "message.partial", ["message": await server.message, "seq": .number(0)], cursor: "00000007")
        await send(engine, "message.updated", ["message": await server.message], cursor: "00000008")
        // A read that began before the deletion still holds it.
        await engine.spaces.externalOpening()
        var tries = 0
        while await server.reads < 2, tries < 100 { tries += 1; try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(200))
        let stale = await shown.text
        XCTAssertEqual(stale, "", "brought back by something older than its deletion")
        // One that began after it holds the message made again.
        await server.readFrom("00000009")
        await engine.spaces.externalOpening()
        let again = await shown.waits(for: "Hel")
        XCTAssertTrue(again)
        await conversation.stop()
    }
}

private actor Shown {
    var text = ""
    func set(_ text: String) { self.text = text }
    func waits(for expected: String) async -> Bool {
        for _ in 0..<150 where text != expected { try? await Task.sleep(for: .milliseconds(20)) }
        return text == expected
    }
}

/// A daemon writing one numbered message `m` in run `r0`.
private actor NumberedServer: AgentTransport {
    var text = "Hel"
    var seq = 0
    var reads = 0
    /// What history holds of the message: its text when it opened, until caught up.
    private var historyText: String?
    private var cursor = "00000001"

    func grow(_ append: String) -> (offset: Int, append: String, seq: Int) {
        let offset = text.utf16.count
        text += append
        seq += 1
        return (offset, append, seq)
    }
    func lagHistory() { historyText = text }
    func catchUpHistory() { historyText = nil }
    func readFrom(_ cursor: String) { self.cursor = cursor }

    var message: JSONValue { Self.message(text) }

    static func message(_ text: String) -> JSONValue {
        .object(["id": .string("m"), "role": .string("agent"), "createdAt": .number(1), "metadata": .object([:]),
                 "content": .array([.object(["type": .string("text"), "text": .string(text)])])])
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        let value: JSONValue
        if path.contains("/messages?") {
            reads += 1
            let user: JSONValue = .object(["id": .string("u"), "role": .string("user"), "createdAt": .number(0), "metadata": .object([:]), "status": .string("accepted"),
                                           "delivery": .string("queue"), "runId": .string("r"), "mode": TurnServer.userFields["mode"]!,
                                           "content": .array([.object(["type": .string("text"), "text": .string("go")])])])
            value = .object(["hasMore": .bool(false), "cursor": .string(cursor), "runs": .array([.object([
                "id": .string("r0"), "status": .string("running"), "startedAt": .number(0),
                "messages": .array([user, Self.message(historyText ?? text)]),
            ])])])
        } else if path.hasSuffix("/bootstrap") {
            value = .object(["agent": .object(["id": .string("s"), "workspaceId": .string("w"), "status": .string("working")]), "pending": .array([]),
                             "cursor": .string(cursor)])
        } else {
            value = .object([:])
        }
        return .init(status: 200, body: try JSONEncoder().encode(value))
    }

    func close() {}
}
