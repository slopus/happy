import HappyTestSupport
import Foundation
import XCTest
@testable import HappyCore
import HappyCrypto
import HappyWire

/// A computer that writes down every request in the order it arrives, and
/// when it answered home's bootstrap. It serves one chat, "s"; anything
/// else is a 404, written down all the same.
private actor OrderServer: AgentTransport {
    static let health: JSONValue = ["ready": .bool(true), "version": ["protocol": 37], "instanceId": "k3x9q2m7p0a4b8c1d5e6f7g2",
                                    "capabilities": ["feed": .bool(true)]]
    var log: [String] = []
    /// Whether the bootstrap carries `health` and `config`.
    var carries = true

    /// Home's bootstrap is held unanswered until `answer`.
    var holding = false
    var held: [CheckedContinuation<Void, Never>] = []

    /// The chat's history is held unanswered until `answerChat`.
    var holdingChat = false
    var heldChat: [CheckedContinuation<Void, Never>] = []

    func setCarries(_ carries: Bool) { self.carries = carries }
    /// The Feed's page is held unanswered until `answerFeed`.
    var holdingFeed = false
    var heldFeed: [CheckedContinuation<Void, Never>] = []
    func holdFeed() { holdingFeed = true }
    /// A Feed page, empty, rather than a 404.
    var servesFeed = false
    func serveFeed() { servesFeed = true }
    /// Home's bootstrap answers 500.
    var failsBootstrap = false
    func failBootstrap() { failsBootstrap = true }
    /// Every request and stream answers 401: the pairing was revoked.
    var revokes = false
    func revoke() { revokes = true }
    func answerFeed() { holdingFeed = false; heldFeed.forEach { $0.resume() }; heldFeed = [] }
    func holdChat() { holdingChat = true }
    func answerChat() { holdingChat = false; heldChat.forEach { $0.resume() }; heldChat = [] }
    func hold() { holding = true }
    func answer() { holding = false; held.forEach { $0.resume() }; held = [] }
    func requests() -> [String] { log }
    func clear() { log = [] }

    private var cursor = "c0001"
    /// A second message, written after the first read.
    private var answered = false
    func addMessage() { answered = true; cursor = "c0002" }
    /// The chat's title on home, changed after the first read.
    private var title = "Chat"
    func rename(_ title: String) { self.title = title; cursor = "c0002" }

    /// The stream is asked for and its hello held until `answerStream`.
    private var holdingStream = false
    private var heldStream: [CheckedContinuation<Void, Never>] = []
    func holdStream() { holdingStream = true }
    func answerStream() { holdingStream = false; heldStream.forEach { $0.resume() }; heldStream = [] }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await request(method: method, path: path, credential: credential, body: body, headers: headers, category: .query)
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String], category: RequestCategory) async throws -> HTTP1Response {
        let route = method + " " + (path.split(separator: "?").first.map(String.init) ?? path)
        log.append(category == .file ? route + " (file)" : route)
        if revokes { return .init(status: 401, body: Data("{}".utf8)) }
        let value: JSONValue
        switch route {
        case "GET /v0/bootstrap/desktop" where failsBootstrap:
            return .init(status: 500, body: Data("{}".utf8))
        case "GET /v0/bootstrap/desktop":
            var bootstrap: [String: JSONValue] = [
                "cursor": .string(cursor), "profile": ["userId": .null], "userSettings": [], "feedUnread": 0,
                "projects": [["id": "p", "name": "App", "status": "active", "orderKey": "a",
                              "agents": [["id": "s", "workspaceId": "p", "title": .string(title), "status": "idle", "version": "v0001"]]]],
                "workspaces": [],
            ]
            if holding { await withCheckedContinuation { held.append($0) } }
            if carries {
                bootstrap["health"] = Self.health
                bootstrap["config"] = ["node": ["name": "Studio", "avatar": ["thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI"]]]
            }
            value = .object(bootstrap)
            log.append("answered " + route)
        case "GET /v0/health":
            value = Self.health
        case "GET /v0/config":
            value = ["config": ["node": ["name": "Paired name", "avatar": ["thumbhash": "paired"]]]]
        case "GET /v0/node/avatar":
            return .init(status: 200, headers: ["content-type": "image/png", "etag": "\"v1\""], body: Data([1, 2, 3]))
        case "GET /v0/agents/s/bootstrap":
            value = ["agent": ["id": "s", "workspaceId": "p", "status": "idle"], "pending": [], "cursor": .string(cursor),
                     "mode": ["providerId": "claude", "modelId": "anthropic/sonnet-5", "effort": "medium", "permissionMode": "auto"]]
        case "GET /v0/feed":
            if holdingFeed { await withCheckedContinuation { heldFeed.append($0) } }
            log.append("answered " + route)
            guard servesFeed else { return .init(status: 404, body: Data("{}".utf8)) }
            value = ["items": [], "unread": 0, "hasMore": .bool(false)]
        case "GET /v0/artifacts", "POST /v0/git/watch":
            log.append("answered " + route)
            return .init(status: 404, body: Data("{}".utf8))
        case "GET /v0/agents/s/messages":
            var messages: [JSONValue] = [["id": "a1", "role": "agent", "createdAt": 1, "metadata": [:], "content": [["type": "text", "text": "hello"]]]]
            if answered { messages.append(["id": "a2", "role": "agent", "createdAt": 3, "metadata": [:], "content": [["type": "text", "text": "again"]]]) }
            value = ["cursor": .string(cursor), "hasMore": .bool(false), "runs": [[
                "id": "r1", "status": "completed", "startedAt": 1, "endedAt": 2, "messages": .array(messages),
            ]]]
            // Held with what it had when it was asked.
            if holdingChat { await withCheckedContinuation { heldChat.append($0) } }
        default:
            return .init(status: 404, body: Data("{}".utf8))
        }
        return .init(status: 200, body: try JSONEncoder().encode(value))
    }

    /// Flows opened ahead, and the tunnel under them: no request.
    func warm(_ count: Int) { log.append("warm \(count)") }

    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    /// Every stream open is lost, as a network change loses it.
    func dropStreams() { streams.forEach { $0.finish(throwing: URLError(.networkConnectionLost)) }; streams = [] }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        log.append("GET " + path)
        if holdingStream { await withCheckedContinuation { heldStream.append($0) } }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        if revokes { continuation.finish(); return .init(status: 401, body: body) }
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"\(cursor)\",\"resumed\":false,\"gap\":false,\"daemonId\":\"d1\",\"streamId\":\"s1\"}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func close() {}
}

/// The order a connect asks the computer in (the sync order contract):
/// the stream, the chat on screen and home's bootstrap side by side,
/// whichever reaches it first, with what a read missed before the stream
/// read again; what waits for the computer's owner to be checked only
/// after home's answer.
final class SyncOrderTests: XCTestCase {
    private func folder() -> URL { TestScratch.directory.appendingPathComponent("sync-order-\(UUID().uuidString)") }

    private func eventually(_ what: String, file: StaticString = #filePath, line: UInt = #line, _ condition: @escaping @Sendable () async -> Bool) async throws {
        for _ in 0..<250 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("not in time: \(what)", file: file, line: line)
    }

    /// Everything that waits for home has gone out, and a moment more
    /// for anything that shouldn't.
    private func settled(_ server: OrderServer, file: StaticString = #filePath, line: UInt = #line) async throws {
        try await eventually("what waits for home asked", file: file, line: line) {
            Self.waitsForHome.subtracting(["GET /v0/users"]).isSubset(of: Set(await server.requests()))
        }
        try await Task.sleep(for: .milliseconds(300))
    }

    /// What went before home's bootstrap was answered, and after it.
    private static func split(_ log: [String]) -> (before: [String], after: [String]) {
        guard let answered = log.firstIndex(of: "answered GET /v0/bootstrap/desktop") else { return (log, []) }
        return (Array(log[..<answered]), Array(log[(answered + 1)...]))
    }

    /// What the bootstrap already carries (`health`, `config.node`).
    private static let identity: Set<String> = ["GET /v0/health", "GET /v0/config"]

    /// What waits for home's owner to be checked (P2).
    private static let waitsForHome: Set<String> = ["GET /v0/artifacts", "GET /v0/feed", "POST /v0/git/watch", "GET /v0/users"]

    func testWhatWaitsForHomeIsAskedAfterItsBootstrap() async throws {
        let server = OrderServer()
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: folder(), resumeWindow: .zero)
        await server.hold()
        await engine.start()
        try await eventually("home asked") { await server.requests().contains("GET /v0/bootstrap/desktop") }
        try await Task.sleep(for: .milliseconds(300))
        let unanswered = await server.requests()
        XCTAssertEqual(unanswered.filter(Self.waitsForHome.contains), [], "asked before home was verified")
        await server.answer()
        try await settled(server)
        let log = await server.requests()
        print("SYNC_ORDER home cold launch: \(log)")
        let (before, after) = Self.split(log)
        XCTAssertEqual(before.filter(Self.waitsForHome.contains), [])
        XCTAssertEqual(after.filter(Self.waitsForHome.contains).sorted(), ["GET /v0/artifacts", "GET /v0/feed", "POST /v0/git/watch"])
        XCTAssertEqual(log.filter(Self.identity.contains), [], "health and identity come with the bootstrap")

        // Back after longer than the resume window: from now, the same order.
        await engine.pause()
        await server.clear()
        await server.hold()
        await engine.start()
        try await eventually("home asked again") { await server.requests().contains("GET /v0/bootstrap/desktop") }
        try await Task.sleep(for: .milliseconds(300))
        let unansweredAgain = await server.requests()
        XCTAssertEqual(unansweredAgain.filter(Self.waitsForHome.contains), [], "asked before home was verified again")
        await server.answer()
        try await settled(server)
        let again = await server.requests()
        print("SYNC_ORDER home reconnect: \(again)")
        let (beforeAgain, afterAgain) = Self.split(again)
        XCTAssertEqual(beforeAgain.filter(Self.waitsForHome.contains), [])
        XCTAssertEqual(afterAgain.filter(Self.waitsForHome.contains).sorted(), ["GET /v0/artifacts", "GET /v0/feed", "POST /v0/git/watch"])
        XCTAssertEqual(again.filter(Self.identity.contains), [], "health and identity come with the bootstrap again")
        await engine.stop()
    }

    /// A launch straight into a chat (a link, a push): the stream, the
    /// chat's two reads and home's bootstrap, each asked once.
    func testAColdLaunchIntoAChatAsksTheStreamTheChatAndHomeOnce() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        // Opened as the engine starts, before it has read what this phone keeps.
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await engine.start()
        await conversation.start()
        await conversation.setVisible(true)
        try await eventually("the chat read") { shown.snapshot.synced }
        try await settled(server)
        let log = await server.requests()
        print("SYNC_ORDER chat cold launch: \(log)")
        // They race to the computer, so their order is not asserted: what a
        // read that beat the stream missed is read again, which
        // `testHomeReadBeforeTheStreamBeganTakesWhatChangedBetween` and
        // `testAChatReadBeforeTheStreamBeganTakesWhatCameBetween` prove.
        let p0: Set = ["GET /v0/events/stream", "GET /v0/agents/s/bootstrap", "GET /v0/agents/s/messages", "GET /v0/bootstrap/desktop"]
        let asked = log.filter(p0.contains)
        XCTAssertEqual(asked.sorted(), p0.sorted(), "each once")
        XCTAssertEqual(log.filter { $0 == "GET /v0/agents/s/messages" }.count, 1)
        let (before, after) = Self.split(log)
        XCTAssertEqual(before.filter(Self.waitsForHome.contains), [])
        XCTAssertEqual(after.filter(Self.waitsForHome.contains).sorted(), ["GET /v0/artifacts", "GET /v0/feed", "POST /v0/git/watch"])
        XCTAssertEqual(log.filter(Self.identity.contains), [])
        await conversation.stop()
        await engine.stop()
    }

    /// What home calls the chat, in each row it has.
    private static func titles(_ engine: SyncEngine) async -> [String] { await home(engine).rows.filter { $0.agentId == "s" }.map(\.label) }
    private static func count(_ route: String, _ server: OrderServer) async -> Int { await server.requests().filter { $0 == route }.count }

    /// Home's read reaches the computer before the stream does, and home
    /// changes before the stream begins: no event will say so, so home is
    /// read again, whether the first read lands before the hello or after.
    func testHomeReadBeforeTheStreamBeganTakesWhatChangedBetween() async throws {
        for landsFirst in [true, false] {
            let server = OrderServer()
            let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: folder(), rereadInterval: .milliseconds(100))
            await server.holdStream()
            if !landsFirst { await server.hold() }
            await engine.start()
            try await eventually("home asked") { await server.requests().contains("GET /v0/bootstrap/desktop") }
            if landsFirst { try await eventually("the first read shown") { await Self.titles(engine) == ["Chat"] } }
            await server.rename("Renamed")
            await server.answerStream()
            try await eventually("hello") { await Self.home(engine).live }
            if !landsFirst { await server.answer() }
            try await eventually("what changed between, landing first: \(landsFirst)") { await Self.titles(engine) == ["Renamed"] }
            try await Task.sleep(for: .milliseconds(600))
            let reads = await Self.count("GET /v0/bootstrap/desktop", server)
            XCTAssertEqual(reads, 2, "read again once, landing first: \(landsFirst)")
            await engine.stop()
        }
    }

    /// The same with nothing changed between: the read that beat the stream
    /// covers it, and home is not read again.
    func testHomeReadBeforeTheStreamBeganIsNotReadAgainForNothing() async throws {
        for landsFirst in [true, false] {
            let server = OrderServer()
            let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: folder(), rereadInterval: .milliseconds(100))
            await server.holdStream()
            if !landsFirst { await server.hold() }
            await engine.start()
            try await eventually("home asked") { await server.requests().contains("GET /v0/bootstrap/desktop") }
            if landsFirst { try await eventually("the first read shown") { await Self.titles(engine) == ["Chat"] } }
            await server.answerStream()
            try await eventually("hello") { await Self.home(engine).live }
            if !landsFirst { await server.answer() }
            try await eventually("verified") { let home = await Self.home(engine); return home.live && !home.syncing }
            try await settled(server)
            try await Task.sleep(for: .milliseconds(600))
            let reads = await Self.count("GET /v0/bootstrap/desktop", server)
            XCTAssertEqual(reads, 1, "landing first: \(landsFirst)")
            await engine.stop()
        }
    }

    /// The chat on screen the same: its read beats the stream, a message is
    /// written before the stream begins, and the chat reads it.
    func testAChatReadBeforeTheStreamBeganTakesWhatCameBetween() async throws {
        for landsFirst in [true, false] {
            let server = OrderServer()
            let client = AgentClient(transport: server, token: "t")
            let engine = SyncEngine(client: client, directory: folder())
            await server.holdStream()
            if !landsFirst { await server.holdChat() }
            let (conversation, shown) = await chat(client, engine)
            await engine.start()
            await conversation.start()
            await conversation.setVisible(true)
            try await eventually("the chat asked") { await server.requests().contains("GET /v0/agents/s/messages") }
            if landsFirst { try await eventually("the first read shown") { shown.snapshot.items.contains { $0.text == "hello" } } }
            await server.addMessage()
            await server.answerStream()
            try await eventually("hello") { await Self.home(engine).live }
            if !landsFirst { await server.answerChat() }
            try await eventually("the message between, landing first: \(landsFirst)") { shown.snapshot.items.contains { $0.text == "again" } }
            try await eventually("the chat current") { shown.snapshot.synced }
            try await Task.sleep(for: .milliseconds(300))
            let reads = await Self.count("GET /v0/agents/s/messages", server)
            XCTAssertEqual(reads, 2, "read again once, landing first: \(landsFirst)")
            await conversation.stop()
            await engine.stop()
        }
    }

    /// Home verified while the chat on screen is still being read: what
    /// waits for home waits for the chat too, and the chat never waits for
    /// home.
    func testWhatWaitsForHomeWaitsForTheChatOnScreen() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let directory = folder()
        // Launched before, so its Feed is kept: a first launch reads it at hello.
        await server.serveFeed()
        try await launchedBefore(server, client, directory)
        let engine = SyncEngine(client: client, directory: directory)
        await server.holdChat()
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await engine.start()
        await conversation.start()
        await conversation.setVisible(true)
        try await eventually("home verified") { let home = await Self.home(engine); return home.live && !home.syncing }
        try await Task.sleep(for: .milliseconds(300))
        let reading = await server.requests()
        XCTAssertEqual(reading.filter(Self.waitsForHome.contains), [], "asked beside the chat's read")
        await server.answerChat()
        try await eventually("the chat read") { shown.snapshot.synced }
        try await settled(server)
        let log = await server.requests()
        let landed = log.firstIndex(of: "GET /v0/agents/s/messages")!
        XCTAssertEqual(log[..<landed].filter(Self.waitsForHome.contains), [])
        XCTAssertEqual(log.filter(Self.waitsForHome.contains).sorted(), ["GET /v0/artifacts", "GET /v0/feed", "POST /v0/git/watch"])
        await conversation.stop()
        await engine.stop()
    }

    /// A chat opened at verified, with the Feed's page (the first stage)
    /// on its way: no later stage starts while the chat's read is, and no
    /// two stages overlap (sync order rule 9).
    func testWhatWaitsForHomeGoesOneStageAtATimeBehindTheChat() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await server.holdFeed()
        await engine.start()
        try await eventually("the Feed asked") { await server.requests().contains("GET /v0/feed") }
        await server.holdChat()
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await conversation.start()
        await conversation.setVisible(true)
        try await eventually("the chat asked") { await server.requests().contains("GET /v0/agents/s/messages") }
        await server.answerFeed()
        try await Task.sleep(for: .milliseconds(300))
        let reading = await server.requests()
        XCTAssertEqual(reading.filter(Self.waitsForHome.contains), ["GET /v0/feed"], "a stage started beside the chat's read")
        await server.answerChat()
        try await eventually("the chat read") { shown.snapshot.synced }
        try await settled(server)
        let log = await server.requests()
        print("SYNC_ORDER P2 stages: \(log)")
        let stages = log.filter { Self.waitsForHome.contains($0) || $0.hasPrefix("answered GET /v0/feed") || $0.hasPrefix("answered GET /v0/artifacts") || $0.hasPrefix("answered POST /v0/git/watch") }
        XCTAssertEqual(stages, ["GET /v0/feed", "answered GET /v0/feed", "GET /v0/artifacts", "answered GET /v0/artifacts", "POST /v0/git/watch", "answered POST /v0/git/watch"])
        await conversation.stop()
        await engine.stop()
    }

    /// Home's header: connecting until the stream's hello, updating until
    /// home's bootstrap verifies the computer, online after.
    func testHomeIsUpdatingUntilItsBootstrapLands() async throws {
        let server = OrderServer()
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: folder())
        let unstarted = await Self.home(engine)
        XCTAssertEqual(LinkState.home(unstarted), .connecting)
        await server.hold()
        await engine.start()
        try await eventually("hello") { await Self.home(engine).live }
        let unverified = await Self.home(engine)
        XCTAssertEqual(LinkState.home(unverified), .syncing)
        await server.answer()
        try await eventually("verified") { LinkState.home(await Self.home(engine)) == .online }
        await engine.stop()
    }

    /// A chat's header: updating only until its own history read lands,
    /// with home's bootstrap still unanswered and nothing that waits for
    /// home sent.
    func testAChatIsUpdatingOnlyUntilItsHistoryLands() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await server.hold()
        await server.holdChat()
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await engine.start()
        await conversation.start()
        await conversation.setVisible(true)
        try await eventually("hello") { await Self.home(engine).live }
        let home = LinkState.home(await Self.home(engine))
        XCTAssertEqual(home, .syncing)
        XCTAssertEqual(LinkState.chat(home: home, historyRead: shown.snapshot.synced), .syncing)
        await server.answerChat()
        try await eventually("the chat read") { shown.snapshot.synced }
        let still = LinkState.home(await Self.home(engine))
        XCTAssertEqual(still, .syncing, "home's bootstrap is still unanswered")
        XCTAssertEqual(LinkState.chat(home: still, historyRead: shown.snapshot.synced), .online)
        XCTAssertEqual(LinkState.chat(home: .connecting, historyRead: true), .connecting, "before the hello, whatever the chat holds")
        await server.answer()
        await conversation.stop()
        await engine.stop()
    }

    /// The chat on screen is current with home's bootstrap still unanswered.
    func testTheChatIsCurrentWithHomesBootstrapHeld() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await server.hold()
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await engine.start()
        await conversation.start()
        await conversation.setVisible(true)
        try await eventually("the chat current") { shown.snapshot.synced && shown.snapshot.loaded }
        let log = await server.requests()
        XCTAssertFalse(log.contains("answered GET /v0/bootstrap/desktop"))
        XCTAssertEqual(log.filter { $0 == "GET /v0/agents/s/messages" }.count, 1)
        await server.answer()
        await conversation.stop()
        await engine.stop()
    }

    /// A chat on screen is held only while its own engine starts: in no
    /// other case is it left waiting for a stream nobody will ask for.
    private func chat(_ client: AgentClient, _ engine: SyncEngine, persistence: SyncEngine?? = .none) async -> (Conversation, Shown) {
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: persistence ?? engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        return (conversation, shown)
    }

    func testAChatWhoseEngineNeverStartedIsReadAtOnce() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await conversation.start()
        try await eventually("the chat read") { shown.snapshot.synced }
        await conversation.stop()
        await engine.stop()
    }

    func testAChatOpenedAsItsEnginePausesIsRead() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await engine.start()
        await conversation.start()
        await engine.pause()
        try await eventually("the chat read") { shown.snapshot.synced }
        await conversation.stop()
        await engine.stop()
    }

    /// Stopped (signed out) as it opens: the chat isn't left waiting, and
    /// asks a signed-out computer nothing; its read fails, as a closed
    /// client's did, rather than loading on.
    func testAChatOpenedAsItsEngineStopsAsksNothing() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await engine.start()
        await conversation.start()
        await engine.stop()
        try await eventually("the chat loaded") { shown.snapshot.loaded }
        try await Task.sleep(for: .milliseconds(200))
        let before = await server.requests().filter { $0.hasPrefix("GET /v0/agents/s/") }
        // Opened after the stop, too: its engine's storage is closed, and
        // one kept nowhere fails its read.
        let (later, shownLater) = await chat(client, engine)
        await later.start()
        try await eventually("the later chat failed") { shownLater.snapshot.error == "Could not open this conversation on this device." }
        let (unkept, shownUnkept) = await chat(client, engine, persistence: .some(nil))
        await unkept.start()
        try await eventually("the unkept chat failed") { shownUnkept.snapshot.loaded && !shownUnkept.snapshot.synced }
        try await Task.sleep(for: .milliseconds(200))
        let after = await server.requests().filter { $0.hasPrefix("GET /v0/agents/s/") }
        XCTAssertEqual(after, before, "nothing asked after the stop")
        await conversation.stop()
        await later.stop()
        await unkept.stop()
    }

    /// Revoked (its stream answers 401) as a chat opens: the chat's read
    /// fails rather than loading on, and home says to pair again.
    func testAChatOpenedAsItsPairingIsRevokedFails() async throws {
        let server = OrderServer()
        await server.revoke()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await engine.start()
        await conversation.start()
        try await eventually("the chat failed") { shown.snapshot.loaded && !shown.snapshot.synced }
        try await eventually("home said so") { await Self.home(engine).error == "This device was disconnected. Pair it again." }
        await conversation.stop()
        await engine.stop()
    }

    /// What this phone keeps can't be read: no stream is asked for.
    func testAChatOpenedAsItsEngineFailsToOpenIsRead() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let blocked = folder()
        try Data().write(to: blocked)
        let engine = SyncEngine(client: client, directory: blocked)
        // Kept nowhere: its engine's storage is what failed.
        let (conversation, shown) = await chat(client, engine, persistence: .some(nil))
        await engine.start()
        await conversation.start()
        try await eventually("the chat read") { shown.snapshot.synced }
        try await eventually("the error said") { await Self.home(engine).error != nil }
        await conversation.stop()
        await engine.stop()
    }

    /// Another account's engine starting holds no chat of this one's.
    func testAnotherAccountsEngineHoldsNoChat() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let other = SyncEngine(client: AgentClient(transport: OrderServer(), token: "t"), directory: folder())
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await other.start()
        await conversation.start()
        try await eventually("the chat read") { shown.snapshot.synced }
        let asked = await server.requests()
        XCTAssertFalse(asked.contains("GET /v0/events/stream"))
        await conversation.stop()
        await other.stop()
        await engine.stop()
    }

    /// Started twice as it opens, a chat still lets home be asked.
    func testAChatStartedTwiceLetsHomeAsk() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await engine.start()
        async let first: Void = conversation.start()
        async let second: Void = conversation.start()
        _ = await (first, second)
        try await eventually("the chat read") { shown.snapshot.synced }
        try await eventually("home read") { await server.requests().contains("answered GET /v0/bootstrap/desktop") }
        await conversation.stop()
        await engine.stop()
    }

    /// Read before its engine asked for the stream, with a message written
    /// in between: the stream's opening reads it again, as on main.
    func testAChatReadBeforeTheStreamIsAskedTakesWhatCameBetween() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await conversation.start()
        await conversation.setVisible(true)
        try await eventually("the chat read") { shown.snapshot.synced }
        await server.addMessage()
        await engine.start()
        try await eventually("the message between") { shown.snapshot.items.contains { $0.text == "again" } }
        try await eventually("the chat current") { shown.snapshot.synced }
        await conversation.stop()
        await engine.stop()
    }

    /// The same, with the gate let go by a pause before the stream was
    /// asked for: the next stream's hello says the read missed something.
    func testAChatReadAsItsEnginePausesTakesWhatCameBeforeTheNextStream() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let (conversation, shown) = await chat(client, engine)
        await engine.start()
        await conversation.start()
        await conversation.setVisible(true)
        await engine.pause()
        try await eventually("the chat read") { shown.snapshot.synced }
        await server.addMessage()
        await engine.start()
        try await eventually("the message between") { shown.snapshot.items.contains { $0.text == "again" } }
        try await eventually("the chat current") { shown.snapshot.synced }
        await conversation.stop()
        await engine.stop()
    }

    /// The tunnel comes up while the engine reads what this phone keeps,
    /// before its stream is asked for, and asks the computer nothing.
    func testTheTunnelIsBroughtUpBeforeTheStreamIsAskedFor() async throws {
        for _ in 0..<5 {
            let server = OrderServer()
            let client = AgentClient(transport: server, token: "t")
            let engine = SyncEngine(client: client, directory: folder())
            await engine.start()
            try await eventually("the stream asked") { await server.requests().contains("GET /v0/events/stream") }
            let log = await server.requests()
            XCTAssertEqual(log.first, "warm 2", "before anything is asked: \(log)")
            XCTAssertEqual(log.filter { $0.hasPrefix("warm") }, ["warm 2"], "once as it starts")
            await engine.stop()
        }
    }

    /// A later connect of the same run warms again, beside its stream.
    func testAReconnectWithinARunWarmsBesideItsStream() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("home verified") { let home = await Self.home(engine); return home.live && !home.syncing }
        await server.clear()
        await server.dropStreams()
        try await eventually("the stream asked again") { await server.requests().contains("GET /v0/events/stream") }
        try await eventually("warmed again") { await server.requests().contains("warm 2") }
        try await Task.sleep(for: .milliseconds(200))
        let log = await server.requests()
        XCTAssertEqual(log.filter { $0.hasPrefix("warm") }, ["warm 2"], "once for the reconnect")
        await engine.stop()
    }

    /// Health comes with home's bootstrap; with none coming, whoever asks
    /// what the computer serves asks it, as on main, never waiting on.
    func testHealthWithoutARunningEngineIsAskedOfTheComputer() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        let health = try await client.health()
        XCTAssertNotNil(health.capabilities)
        let asked = await server.requests()
        XCTAssertEqual(asked, ["GET /v0/health"])
        await engine.stop()
    }

    func testAFailedBootstrapEndsTheWaitForHealth() async throws {
        let server = OrderServer()
        await server.failBootstrap()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let health = try await client.health()
        XCTAssertNotNil(health.capabilities)
        let asked = await server.requests()
        XCTAssertTrue(asked.contains("GET /v0/health"))
        await engine.stop()
    }

    func testAPauseEndsTheWaitForHealth() async throws {
        let server = OrderServer()
        await server.hold()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("home asked") { await server.requests().contains("GET /v0/bootstrap/desktop") }
        let waiting = Task { try await client.health() }
        try await Task.sleep(for: .milliseconds(100))
        // The pause winds down once the held bootstrap is let go.
        let pausing = Task { await engine.pause() }
        let health = try await waiting.value
        XCTAssertNotNil(health.capabilities)
        await server.answer()
        _ = await pausing.value
        await engine.stop()
    }

    /// What this phone keeps can't be read: no bootstrap is coming, and
    /// whoever asks what the computer serves asks it.
    func testAnEngineThatFailsToOpenLetsHealthBeAsked() async throws {
        let server = OrderServer()
        let client = AgentClient(transport: server, token: "t")
        let blocked = folder()
        try Data().write(to: blocked)
        let engine = SyncEngine(client: client, directory: blocked)
        await engine.start()
        let waiting = Task { try await client.health() }
        try await eventually("the error said") { await Self.home(engine).error != nil }
        let health = try await waiting.value
        XCTAssertNotNil(health.capabilities)
        await engine.stop()
    }

    /// Stopped (signed out): those waiting are told so, and nothing is
    /// asked of the computer for them.
    func testAStopEndsTheWaitForHealthAskingNothing() async throws {
        let server = OrderServer()
        await server.hold()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("home asked") { await server.requests().contains("GET /v0/bootstrap/desktop") }
        let waiting = Task { try await client.health() }
        try await Task.sleep(for: .milliseconds(100))
        let stopping = Task { await engine.stop() }
        do {
            _ = try await waiting.value
            XCTFail("a stopped engine's health")
        } catch {}
        await server.answer()
        _ = await stopping.value
        // After it too: what is known, or an error, never a request.
        _ = try? await client.health()
        let asked = await server.requests()
        XCTAssertFalse(asked.contains("GET /v0/health"))
    }

    /// An open document links to the stream at its hello, as the chat on
    /// screen reads: home's bootstrap held or failing doesn't keep it
    /// waiting, and home verified later doesn't link it again.
    func testAnOpenDocumentLinksAtTheStreamsHello() async throws {
        for fails in [false, true] {
            let server = OrderServer()
            if fails { await server.failBootstrap() } else { await server.hold() }
            let engine = SyncEngine(client: AgentClient(transport: server, token: "t"), directory: folder())
            let heard = Heard()
            let events = await engine.documents.streams.events("doc")
            Task { for await event in events { heard.add(event) } }
            await engine.start()
            try await eventually("linked at hello") { heard.events == [.connected(streamId: "s1")] }
            let asked = await server.requests()
            XCTAssertFalse(asked.contains("answered GET /v0/bootstrap/desktop"))
            if !fails {
                await server.answer()
                try await settled(server)
            }
            XCTAssertEqual(heard.events, [.connected(streamId: "s1")], fails ? "home failing" : "linked once")
            await engine.stop()
        }
    }

    private final class Heard: @unchecked Sendable {
        private let lock = NSLock()
        private var value: [DocumentStreamEvent] = []
        var events: [DocumentStreamEvent] { lock.withLock { value } }
        func add(_ event: DocumentStreamEvent) { lock.withLock { value.append(event) } }
    }

    /// One launch to its end, in `directory`: what a phone keeps from it.
    private func launchedBefore(_ server: OrderServer, _ client: AgentClient, _ directory: URL) async throws {
        let engine = SyncEngine(client: client, directory: directory)
        await engine.start()
        try await settled(server)
        await engine.stop()
        await server.clear()
    }

    private static func home(_ engine: SyncEngine) async -> HomeSnapshot {
        var iterator = await engine.snapshots().makeAsyncIterator()
        return await iterator.next()!
    }

    private final class Shown: @unchecked Sendable {
        private let lock = NSLock()
        private var value = ChatSnapshot()
        var snapshot: ChatSnapshot { lock.withLock { value } }
        func set(_ snapshot: ChatSnapshot) { lock.withLock { value = snapshot } }
    }

    /// A bootstrap without `health` (Happy Cloud's, for now) serves
    /// nothing optional: no Feed, and nobody asks `/v0/health` instead.
    func testABootstrapWithoutHealthServesNothingOptional() async throws {
        let server = OrderServer()
        await server.setCarries(false)
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("home asked") { await server.requests().contains("GET /v0/artifacts") }
        let health = try await client.health()
        XCTAssertNil(health.capabilities)
        let search = try await client.servesSearch()
        XCTAssertFalse(search)
        try await Task.sleep(for: .milliseconds(300))
        let log = await server.requests()
        XCTAssertEqual(log.filter { $0 == "GET /v0/health" || $0 == "GET /v0/feed" }, [])
        await engine.stop()
    }

    /// A cold launch with a paired computer open: its connection's name
    /// and picture come from the bootstrap, never an identity check, and
    /// the picture's bytes are read once, after home, on a file client,
    /// because its ThumbHash changed.
    @MainActor
    func testTheOpenComputersIdentityComesWithItsBootstrap() async throws {
        let server = OrderServer()
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = TestScratch.directory.appendingPathComponent("sync-order-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let paired = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in server })
        await paired.setForeground(false)
        let credentials = AgentConnectionCredentials(address: "tcAddress", port: 24781, deviceID: "device", deviceToken: CanonicalBase64URL.encode(Data(repeating: 7, count: 32)))
        let account = try await paired.add(credentials, name: "Mac")
        XCTAssertEqual(account.name, "Paired name")

        await server.clear()
        let launched = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in server })
        try await launched.restore()
        let engine = try XCTUnwrap(launched.syncEngine(for: account.id))
        for _ in 0..<250 where launched.accounts.first?.name != "Studio" || launched.accounts.first?.avatar != Data([1, 2, 3]) {
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertEqual(launched.accounts.first?.name, "Studio")
        XCTAssertEqual(launched.accounts.first?.avatar, Data([1, 2, 3]))
        try await Task.sleep(for: .milliseconds(300))
        let log = await server.requests()
        print("SYNC_ORDER identity cold launch: \(log)")
        XCTAssertEqual(log.filter(Self.identity.contains), [])
        let (_, after) = Self.split(log)
        XCTAssertEqual(after.filter { $0.contains("/v0/node/avatar") }, ["GET /v0/node/avatar (file)"])
        XCTAssertEqual(launched.accounts.first?.status, .connected)
        XCTAssertEqual(launched.accounts.first?.thumbhash, "1QcSHQRnh493V4dIh4eXh1h4kJUI")
        XCTAssertEqual(launched.accounts.first?.instanceId, "k3x9q2m7p0a4b8c1d5e6f7g2")
        await engine.stop()
        await launched.setForeground(false)
    }
}
