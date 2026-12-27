import HappyTestSupport
import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A link or a mention opens a conversation with the window around its
/// message (`?around=`), however far back, and the newer runs are read
/// after it page by page until it is followed from its newest again.
final class ConversationWindowTests: XCTestCase {
    func testAWindowFarBackOpensAtOnceAndReadsOnToTheNewest() async throws {
        let server = WindowServer(runs: 300)
        let (engine, conversation, latest) = await open(server)
        _ = try await settled(latest) { $0.items.contains { $0.id == "a299" } }

        let opening = await conversation.openAround("a110")
        guard case .opened = opening else { return XCTFail("not opened: \(opening)") }
        var shown = try await settled(latest) { $0.windowAround == "a110" }
        XCTAssertTrue(shown.items.contains { $0.id == "a110" })
        XCTAssertFalse(shown.items.contains { $0.id == "a299" }, "the newest runs aren't in a window far back")
        XCTAssertTrue(shown.hasNewer)
        XCTAssertTrue(shown.hasMore)
        XCTAssertEqual(shown.items.last?.id, ChatItem.newerDividerId, "the window ends on the divider over the newer messages")
        let reads = await server.reads
        XCTAssertEqual(reads.filter { $0.contains("around=a110") }.count, 1, "one read, not page after page: \(reads)")

        // A message past the window waits for its newer pages.
        await engine.spaces.externalEvent(server.created("u900", run: "r900"))
        shown = try await settled(latest) { $0.windowAround == "a110" }
        XCTAssertFalse(shown.items.contains { $0.id == "u900" })

        for _ in 0..<20 where (await latest.snapshot?.hasNewer) == true { await conversation.loadNewer() }
        shown = try await settled(latest) { !$0.hasNewer && $0.windowAround == nil && $0.items.contains { $0.id == "a299" } }
        let ids = shown.items.map(\.id)
        XCTAssertFalse(ids.contains(ChatItem.newerDividerId))
        XCTAssertEqual(ids.firstIndex(of: "a110").map { $0 < ids.firstIndex(of: "a299")! }, true)
        await conversation.stop()
    }

    func testAMessageNotThereIsMissing() async throws {
        let server = WindowServer(runs: 10)
        let (_, conversation, latest) = await open(server)
        _ = try await settled(latest) { $0.items.contains { $0.id == "a9" } }
        let opening = await conversation.openAround("gone")
        guard case .missing = opening else { return XCTFail("\(opening)") }
        let shown = try await settled(latest) { $0.items.contains { $0.id == "a9" } }
        XCTAssertNil(shown.windowAround)
        await conversation.stop()
    }

    /// A push's tap opens a chat kept on the phone at once, on a message
    /// since deleted, while its first read is still on its way: the window
    /// stops that read, and the newest must be read all the same.
    func testAMissingMessageLeavesAKeptConversationReadToItsNewest() async throws {
        let server = WindowServer(runs: 10)
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        func chat() async -> (Conversation, Latest) {
            let conversation = Conversation(client: engine.client, store: engine.spaces, agentId: "s", persistence: engine)
            let latest = Latest()
            let updates = conversation.updates
            Task { for await snapshot in updates where snapshot.loaded { await latest.set(snapshot) } }
            await conversation.start()
            await conversation.setVisible(true)
            return (conversation, latest)
        }
        let (first, seen) = await chat()
        _ = try await settled(seen) { $0.synced && $0.items.contains { $0.id == "a9" } }
        await first.stop()

        await server.grow(to: 11)
        await server.hold(true)
        let (conversation, latest) = await chat()
        let kept = try await settled(latest) { $0.items.contains { $0.id == "a9" } }
        XCTAssertFalse(kept.synced)
        let opening = await conversation.openAround("gone")
        guard case .missing = opening else { return XCTFail("\(opening)") }
        await server.hold(false)
        _ = try await settled(latest) { $0.synced && $0.items.contains { $0.id == "a10" } }
        await conversation.stop()
    }

    /// The stream opens again while a window far back is on screen (the app
    /// just came to the front from a push), and the newest runs it asks for
    /// land after the window: they are not joined to it past a gap.
    func testTheNewestReadLandingAfterAWindowLeavesNoGap() async throws {
        for kept in [true, false] {
            let server = WindowServer(runs: 300)
            let (engine, conversation, latest) = await open(server, kept: kept)
            _ = try await settled(latest) { $0.synced && $0.items.contains { $0.id == "a299" } }
            await server.hold(true)
            await engine.spaces.externalResync(loadSidebar: false)
            try await reached { await server.waiting > 0 }
            // The window stops the read on its way; the next one begins after it.
            _ = await conversation.openAround("a110")
            try await reached { await server.waiting == 0 }
            await engine.spaces.externalResync(loadSidebar: false)
            try await reached { await server.waiting > 0 }
            await server.hold(false)
            try await reached { await server.waiting == 0 }
            try await Task.sleep(for: .milliseconds(100))
            var shown = try await settled(latest) { $0.synced }
            XCTAssertEqual(shown.windowAround, "a110", "kept: \(kept)")
            XCTAssertTrue(shown.hasNewer)
            XCTAssertTrue(shown.hasMore)
            XCTAssertEqual(shown.items.last?.id, ChatItem.newerDividerId)
            assertUnbroken(shown)

            // Read on to the newest, nothing between left out.
            for _ in 0..<20 where (await latest.snapshot?.hasNewer) == true { await conversation.loadNewer() }
            shown = try await settled(latest) { !$0.hasNewer && $0.windowAround == nil && $0.items.contains { $0.id == "a299" } }
            assertUnbroken(shown)
            await conversation.stop()
        }
    }

    /// A window the newest runs reach joins them, and is followed again.
    func testTheNewestReadThatMeetsTheWindowJoinsIt() async throws {
        let server = WindowServer(runs: 300)
        let (engine, conversation, latest) = await open(server, kept: true)
        _ = try await settled(latest) { $0.synced && $0.items.contains { $0.id == "a299" } }
        _ = await conversation.openAround("a240")
        _ = try await settled(latest) { $0.windowAround == "a240" && $0.hasNewer }
        await engine.spaces.externalResync(loadSidebar: false)
        let shown = try await settled(latest) { !$0.hasNewer && $0.windowAround == nil && $0.items.contains { $0.id == "a299" } }
        XCTAssertTrue(shown.items.contains { $0.id == "a240" })
        assertUnbroken(shown)
        await conversation.stop()
    }

    private func assertUnbroken(_ shown: ChatSnapshot, file: StaticString = #filePath, line: UInt = #line) {
        let runs = shown.items.compactMap { $0.id.first == "a" ? Int($0.id.dropFirst()) : nil }
        XCTAssertEqual(runs, runs.first.map { Array($0..<($0 + runs.count)) }, "a gap in the conversation", file: file, line: line)
    }

    private func reached(file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        for _ in 0..<300 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never came true", file: file, line: line)
    }

    func testLettingTheWindowGoReadsTheNewestAgain() async throws {
        let server = WindowServer(runs: 300)
        let (_, conversation, latest) = await open(server)
        _ = try await settled(latest) { $0.items.contains { $0.id == "a299" } }
        _ = await conversation.openAround("a110")
        _ = try await settled(latest) { $0.windowAround == "a110" }
        await conversation.returnToNewest()
        let shown = try await settled(latest) { $0.windowAround == nil && $0.items.contains { $0.id == "a299" } }
        XCTAssertFalse(shown.hasNewer)
        XCTAssertFalse(shown.items.contains { $0.id == "a110" })
        await conversation.stop()
    }

    private func open(_ server: WindowServer, kept: Bool = false) async -> (SyncEngine, Conversation, Latest) {
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: kept ? engine : nil)
        let latest = Latest()
        let updates = conversation.updates
        Task { for await snapshot in updates where snapshot.loaded { await latest.set(snapshot) } }
        await conversation.start()
        await conversation.setVisible(true)
        return (engine, conversation, latest)
    }

    private func settled(_ latest: Latest, until done: @escaping (ChatSnapshot) -> Bool) async throws -> ChatSnapshot {
        for _ in 0..<300 {
            if let snapshot = await latest.snapshot, done(snapshot) { return snapshot }
            try await Task.sleep(for: .milliseconds(10))
        }
        let last = await latest.snapshot?.items.map(\.id).suffix(4)
        return try XCTUnwrap(nil as ChatSnapshot?, "never settled: \(String(describing: last))")
    }
}

private actor Latest {
    var snapshot: ChatSnapshot?
    func set(_ snapshot: ChatSnapshot) { self.snapshot = snapshot }
}

/// Runs `r0`… each a person's `u<n>` and the agent's `a<n>`, paged as the
/// server pages them: newest, `before`, `after` and `around`.
private actor WindowServer: AgentTransport {
    private var count: Int
    private var holding = false
    private(set) var reads: [String] = []

    init(runs: Int) { count = runs }
    func grow(to runs: Int) { count = runs }
    /// Every read but a window's waits until let go.
    func hold(_ holding: Bool) { self.holding = holding }
    /// The history reads held back now.
    private(set) var waiting = 0

    nonisolated func created(_ id: String, run: String) -> JSONValue {
        .object(["type": .string("message.created"), "payload": .object([
            "agentId": .string("s"), "runId": .string(run),
            "message": .object(["id": .string(id), "role": .string("agent"), "createdAt": .number(9_999_999), "content": .array([.object(["type": .string("text"), "text": .string("late")])])]),
        ])])
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        reads.append(path)
        if holding, !path.contains("around=") {
            let history = path.contains("/messages?")
            if history { waiting += 1 }
            defer { if history { waiting -= 1 } }
            while holding { try await Task.sleep(for: .milliseconds(10)) }
        }
        let value: JSONValue
        if path.contains("/messages?") {
            let query = Dictionary(uniqueKeysWithValues: (URLComponents(string: "http://x" + path)?.queryItems ?? []).map { ($0.name, $0.value ?? "") })
            let limit = Int(query["limit"] ?? "") ?? 100
            let perSide = max(1, limit / 4)
            var range: Range<Int>
            var extra: [String: JSONValue] = [:]
            if let around = query["around"] {
                guard let n = index(around) else { return .init(status: 404, body: Data(#"{"error":"nope"}"#.utf8)) }
                range = max(0, n - perSide)..<min(count, n + perSide + 1)
                extra = ["hasMoreBefore": .bool(range.lowerBound > 0), "hasMoreAfter": .bool(range.upperBound < count)]
            } else if let after = query["after"], let n = index(after) {
                range = (n + 1)..<min(count, n + 1 + limit / 2)
            } else if let before = query["before"], let n = Int(before.dropFirst()) {
                range = max(0, n - limit / 2)..<n
            } else {
                range = max(0, count - limit / 2)..<count
            }
            let hasMore = query["after"] != nil ? range.upperBound < count : range.lowerBound > 0
            var object: [String: JSONValue] = ["hasMore": .bool(hasMore), "runs": .array(range.map(run))]
            object.merge(extra) { $1 }
            value = .object(object)
        } else if path.hasSuffix("/bootstrap") {
            value = .object(["agent": .object(["id": .string("s"), "workspaceId": .string("w"), "status": .string("idle")]), "pending": .array([])])
        } else {
            value = .object([:])
        }
        return .init(status: 200, body: try JSONEncoder().encode(value))
    }

    func close() {}

    private func index(_ messageId: String) -> Int? {
        guard let first = messageId.first, first == "a" || first == "u", let n = Int(messageId.dropFirst()), (0..<count).contains(n) else { return nil }
        return n
    }

    private func run(_ n: Int) -> JSONValue {
        let at = Double(n * 10)
        func message(_ id: String, _ role: String) -> JSONValue {
            var object: [String: JSONValue] = ["id": .string(id), "role": .string(role), "createdAt": .number(at),
                                               "content": .array([.object(["type": .string("text"), "text": .string("\(id) words")])])]
            if role == "user" { object.merge(TurnServer.userFields) { kept, _ in kept } }
            return .object(object)
        }
        return .object(["id": .string("r\(n)"), "status": .string("completed"), "startedAt": .number(at), "endedAt": .number(at + 1),
                        "reason": .string("completed"), "messages": .array([message("u\(n)", "user"), message("a\(n)", "agent")])])
    }
}
