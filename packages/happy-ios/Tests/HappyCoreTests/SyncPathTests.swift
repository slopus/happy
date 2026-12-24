import HappyTestSupport
import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A computer with one conversation, "s", whose reads and stream can each be
/// held or made to fail, and which writes down what it was asked.
private actor PathServer: AgentTransport {
    var owner: JSONValue = .null
    var desktopReads = 0
    var holdDesktop = false
    var desktopWaiters: [CheckedContinuation<Void, Never>] = []
    var holdHello = false
    var heldHellos: [AsyncThrowingStream<Data, Error>.Continuation] = []
    var streams: [(headers: [String: String], continuation: AsyncThrowingStream<Data, Error>.Continuation)] = []
    var openStreams = 0
    var journal = 1
    var messageQueries: [String] = []
    var failMessages = 0
    var holdMessages = false
    var messageWaiters: [CheckedContinuation<Void, Never>] = []
    var sends = 0
    /// The conversation's runs, oldest first: each with its messages' ids.
    var runs: [(id: String, messages: [String], ended: Bool)] = [("r1", ["u1", "a1"], true), ("r2", ["u2", "a2"], true)]
    /// Messages changed in place since they were written.
    var edits: [String: String] = [:]
    var dropHeld = false
    /// Whether a read says older runs remain.
    var hasMore = false
    /// Whether every request fails, as with no way to the computer.
    var offline = false

    func setOwner(_ id: String) { owner = .string(id) }
    func holdDesktopReads(_ hold: Bool) {
        holdDesktop = hold
        if !hold { desktopWaiters.forEach { $0.resume() }; desktopWaiters.removeAll() }
    }
    func holdHellos(_ hold: Bool) {
        holdHello = hold
        if !hold { heldHellos.forEach { $0.yield(hello(resumed: false)) }; heldHellos.removeAll() }
    }
    func failNextMessageReads(_ count: Int) { failMessages = count }
    func holdMessageReads(_ hold: Bool) {
        holdMessages = hold
        if hold { dropHeld = false }
        if !hold { messageWaiters.forEach { $0.resume() }; messageWaiters.removeAll() }
    }
    /// A new run the phone hasn't seen, finished, and its event.
    func addRun(_ id: String) {
        runs.append((id, ["u-\(id)", "a-\(id)"], true))
        journal += 1
    }
    /// A finished message changed in place, as a resolved failure's card is.
    func edit(_ id: String, _ text: String) { edits[id] = text }
    /// The runs the computer holds now, replacing what it held.
    func setRuns(_ runs: [(id: String, messages: [String], ended: Bool)]) { self.runs = runs }
    func setHasMore(_ more: Bool) { hasMore = more }
    func setOffline(_ away: Bool) { offline = away }
    func lastStreamHeaders() -> [String: String]? { streams.last?.headers }
    func streamCount() -> Int { streams.count }
    func liveStreams() -> Int { openStreams }
    func reads() -> Int { desktopReads }
    func queries() -> [String] { messageQueries }
    func sent() -> Int { sends }
    func emit(_ event: JSONValue) {
        journal += 1
        let json = String(data: try! JSONEncoder().encode(event), encoding: .utf8)!
        for stream in streams { stream.continuation.yield(Data("id: \(cursor)\nevent: message\ndata: \(json)\n\n".utf8)) }
    }
    func dropStreams() { streams.forEach { $0.continuation.finish() } }
    /// `event` again under `id`, as a replay brings it.
    func replay(_ event: JSONValue, id: String) {
        let json = String(data: try! JSONEncoder().encode(event), encoding: .utf8)!
        for stream in streams { stream.continuation.yield(Data("id: \(id)\nevent: message\ndata: \(json)\n\n".utf8)) }
    }
    func journalCursor() -> String { cursor }

    private var cursor: String { String(format: "c%04d", journal) }

    private func hello(resumed: Bool) -> Data {
        Data("event: hello\ndata: {\"cursor\":\"\(cursor)\",\"resumed\":\(resumed),\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8)
    }

    /// `-` is a message that came without an ID, and broken.
    private func message(_ id: String) -> JSONValue {
        if id == "-" { return .object(["role": .string("agent"), "createdAt": .number(1), "metadata": .object([:]), "content": .null]) }
        return MessageSchema.withUserFields(.object(["id": .string(id), "role": .string(id.hasPrefix("u") ? "user" : "agent"), "createdAt": .number(1), "metadata": .object([:]),
                 "content": .array([.object(["type": .string("text"), "text": .string(edits[id] ?? "text of \(id)")])])]))
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if offline { throw URLError(.notConnectedToInternet) }
        let value: JSONValue
        if path == "/v0/bootstrap/desktop" {
            desktopReads += 1
            let at = cursor
            if holdDesktop { await withCheckedContinuation { desktopWaiters.append($0) } }
            value = .object(["cursor": .string(at), "profile": .object(["userId": owner]), "userSettings": .array([]),
                             "projects": .array([.object(["id": .string("p"), "name": .string("App"), "status": .string("active"), "orderKey": .string("a"),
                                                          "agents": .array([.object(["id": .string("s"), "workspaceId": .string("p"), "title": .string("Chat"), "status": .string("idle"), "version": .string("v0001")])])])]),
                             "workspaces": .array([])])
        } else if path.hasPrefix("/v0/agents/s/messages?") {
            messageQueries.append(path)
            if failMessages > 0 { failMessages -= 1; throw URLError(.timedOut) }
            if holdMessages {
                await withCheckedContinuation { messageWaiters.append($0) }
                if dropHeld { throw URLError(.networkConnectionLost) }
            }
            var selected = runs
            if let after = URLComponents(string: path)?.queryItems?.first(where: { $0.name == "after" })?.value {
                guard let index = runs.firstIndex(where: { $0.messages.contains(after) }) else { return .init(status: 404, body: Data("{}".utf8)) }
                selected = Array(runs[(index + 1)...])
            }
            value = .object(["cursor": .string(cursor), "hasMore": .bool(hasMore), "runs": .array(selected.map { run in
                .object(["id": .string(run.id), "status": .string(run.ended ? "completed" : "running"), "startedAt": .number(1),
                         "endedAt": run.ended ? .number(2) : .null, "messages": .array(run.messages.map(message))])
            })])
        } else if path == "/v0/agents/s/bootstrap" {
            value = .object(["agent": .object(["id": .string("s"), "workspaceId": .string("p"), "status": .string("idle")]), "pending": .array([]), "cursor": .string(cursor)])
        } else if method == "POST", path.hasSuffix("/send") {
            sends += 1
            return .init(status: 200, body: Data("{}".utf8))
        } else {
            return .init(status: 404, body: Data("{}".utf8))
        }
        return .init(status: 200, body: try JSONEncoder().encode(value))
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        if offline { throw URLError(.notConnectedToInternet) }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append((headers, continuation))
        openStreams += 1
        continuation.onTermination = { _ in Task { await self.closed() } }
        if holdHello { heldHellos.append(continuation) }
        else { continuation.yield(hello(resumed: headers["Last-Event-ID"] != nil)) }
        return .init(status: 200, body: body)
    }
    private func closed() { openStreams -= 1 }
    /// The shared client let go: the reads held on it die with it.
    func reset(_ category: RequestCategory) {
        dropHeld = true
        holdMessageReads(false)
    }
    func close() { dropStreams() }
}

/// One way back to the computer, on a cold start and on every return to
/// the foreground: the stream opens at once, home and the chat on screen
/// are read beside it, and none of them waits on another.
final class SyncPathTests: XCTestCase {
    private func folder() -> URL { TestScratch.directory.appendingPathComponent("sync-path-\(UUID().uuidString)") }

    private func eventually(_ what: String = "", file: StaticString = #filePath, line: UInt = #line, _ condition: @escaping @Sendable () async -> Bool) async throws {
        for _ in 0..<200 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("not in time: \(what)", file: file, line: line)
    }

    private static func home(_ engine: SyncEngine) async -> HomeSnapshot {
        var iterator = await engine.snapshots().makeAsyncIterator()
        return await iterator.next()!
    }

    private final class Shown: @unchecked Sendable {
        private let lock = NSLock()
        private var value = ChatSnapshot()
        private var failed = false
        var snapshot: ChatSnapshot { lock.withLock { value } }
        /// Whether any snapshot said a read failed.
        var saidFailure: Bool { lock.withLock { failed } }
        func set(_ snapshot: ChatSnapshot) { lock.withLock { value = snapshot; failed = failed || snapshot.error != nil } }
        var texts: [String] { snapshot.items.map(\.text) }
        var placeholders: Int { snapshot.items.filter { if case .unreadable = $0.role { true } else { false } }.count }
    }

    private func open(_ engine: SyncEngine, _ client: AgentClient) async -> (Conversation, Shown) {
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await conversation.start()
        await conversation.setVisible(true)
        return (conversation, shown)
    }

    /// Home's read hangs: the stream is live, and a chat opened from a
    /// push shows its newest message, while home says it is still syncing
    /// and nothing is sent until the computer's owner is checked.
    func testNeitherTheStreamNorAChatWaitsForHome() async throws {
        let server = PathServer()
        await server.holdDesktopReads(true)
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("live while home is read") { await Self.home(engine).live }
        try await eventually("the chat's newest message") { shown.texts.contains("text of a2") }
        let held = await Self.home(engine)
        XCTAssertTrue(held.syncing)
        let allowed = await engine.deliveryAllowed
        XCTAssertFalse(allowed, "delivered before the owner was checked")
        // Words come on the stream meanwhile.
        await server.emit(.object(["type": .string("message.created"), "payload": .object(["agentId": .string("s"), "runId": .string("r2"),
            "message": .object(["id": .string("a3"), "role": .string("agent"), "createdAt": .number(3), "metadata": .object([:]),
                                "content": .array([.object(["type": .string("text"), "text": .string("live")])])])])]))
        try await eventually("a live word") { shown.texts.contains("live") }

        await server.holdDesktopReads(false)
        try await eventually("home caught up") { let home = await Self.home(engine); return home.loaded && !home.syncing }
        try await eventually("delivery once checked") { await engine.deliveryAllowed }
        await conversation.stop()
        await engine.stop()
    }

    /// The stream hangs before its hello: home is read and drawn anyway,
    /// and says it is connecting rather than live.
    func testHomeDoesNotWaitForTheStream() async throws {
        let server = PathServer()
        await server.holdHellos(true)
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("home drawn") { await !Self.home(engine).rows.isEmpty }
        try await eventually("chat drawn") { shown.texts.contains("text of a2") }
        let before = await Self.home(engine)
        XCTAssertFalse(before.live)
        XCTAssertTrue(before.syncing)
        await server.holdHellos(false)
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        await conversation.stop()
        await engine.stop()
    }

    /// A chat's read that fails says so, and is asked again by itself
    /// until it lands.
    func testAFailedChatReadIsAskedAgain() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        await server.failNextMessageReads(1)
        let (conversation, shown) = await open(engine, client)
        try await eventually("the failure said") { shown.snapshot.error != nil && shown.snapshot.loaded }
        try await eventually("read again") { shown.texts.contains("text of a2") && shown.snapshot.error == nil && shown.snapshot.synced }
        await conversation.stop()
        await engine.stop()
    }

    /// A failed read is posted as an error seen only from an empty chat on
    /// screen: not over the rows it keeps, and not off screen, as on
    /// Android. Each is still asked again until it lands.
    func testOnlyAnEmptyChatOnScreenPostsItsFailedRead() async throws {
        let posted = Posted()
        Happenings.observe { if case .errorShown(.conversationLoad, let problem) = $0 { posted.add(problem) } }
        defer { Happenings.observe(nil) }

        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        // Off screen, with nothing to show.
        await server.failNextMessageReads(1)
        let away = Conversation(client: client, store: engine.spaces, agentId: "s", persistence: engine)
        let awayShown = Shown()
        let awayUpdates = away.updates
        Task { for await snapshot in awayUpdates { awayShown.set(snapshot) } }
        await away.start()
        try await eventually("the failure said") { awayShown.snapshot.error != nil }
        try await eventually("read again") { awayShown.snapshot.synced && awayShown.texts.contains("text of a2") }
        await away.stop()
        XCTAssertEqual(posted.problems, [], "off screen")

        // On screen, with nothing to show: the one a person sees.
        await engine.stop()
        let again = AgentClient(transport: server, token: "t")
        let fresh = SyncEngine(client: again, directory: folder())
        await fresh.start()
        try await eventually("live") { let home = await Self.home(fresh); return home.live && !home.syncing }
        await server.failNextMessageReads(1)
        let conversation = Conversation(client: again, store: fresh.spaces, agentId: "s", persistence: fresh)
        let shown = Shown()
        let updates = conversation.updates
        Task { for await snapshot in updates { shown.set(snapshot) } }
        await conversation.setVisible(true)
        await conversation.start()
        try await eventually("the failure said") { shown.snapshot.error != nil }
        try await eventually("read again") { shown.snapshot.synced && shown.texts.contains("text of a2") }
        XCTAssertEqual(posted.problems, [.timeout])

        // On screen over the rows it keeps.
        await fresh.pause()
        await server.failNextMessageReads(1)
        await fresh.start()
        try await eventually("the failure said") { shown.snapshot.error != nil }
        try await eventually("read again") { shown.snapshot.synced && shown.snapshot.error == nil }
        XCTAssertTrue(shown.texts.contains("text of a2"))
        XCTAssertEqual(posted.problems, [.timeout], "over kept rows")
        await conversation.stop()
        await fresh.stop()
    }

    private final class Posted: @unchecked Sendable {
        private let lock = NSLock()
        private var value: [Problem] = []
        var problems: [Problem] { lock.withLock { value } }
        func add(_ problem: Problem) { lock.withLock { value.append(problem) } }
    }

    /// Away briefly, the stream picks up where it left off, home isn't read
    /// again, and the chat reads only the runs after the newest it holds;
    /// away longer, it opens from now, home is read, and the chat reads its
    /// newest runs whole.
    func testShortAwayPicksUpAndLongAwayReadsOnlyWhatIsNew() async throws {
        for long in [false, true] {
            let server = PathServer()
            let client = AgentClient(transport: server, token: "t")
            let engine = SyncEngine(client: client, directory: folder(), resumeWindow: long ? .zero : .seconds(30))
            await engine.start()
            let (conversation, shown) = await open(engine, client)
            try await eventually("settled") { let home = await Self.home(engine); return home.live && !home.syncing && shown.snapshot.synced }
            await server.emit(.object(["type": .string("git.updated"), "payload": .object([:])]))
            try await Task.sleep(for: .milliseconds(100))
            let reads = await server.reads()
            let queries = await server.queries().count

            await engine.pause()
            await server.addRun("r3")
            await engine.start()
            try await eventually("live again") { let home = await Self.home(engine); return home.live && !home.syncing }
            let from = await server.lastStreamHeaders()?["Last-Event-ID"]
            if long {
                XCTAssertNil(from, "a long absence replayed the journal")
                try await eventually("home read") { await server.reads() == reads + 1 }
                try await eventually("the new run") { shown.texts.contains("text of a-r3") }
                let asked = await server.queries().dropFirst(queries)
                XCTAssertEqual(asked.count, 1, "\(asked)")
                XCTAssertTrue(asked.first?.contains("after=") == false, "\(asked)")
                XCTAssertTrue(shown.texts.contains("text of a1"), "the runs held were let go")
            } else {
                XCTAssertNotNil(from)
                // The chat on screen reads only what is new, beside the replay.
                try await eventually("the new run") { shown.texts.contains("text of a-r3") }
                try await Task.sleep(for: .milliseconds(200))
                let again = await server.reads()
                XCTAssertEqual(again, reads)
                let asked = await server.queries().dropFirst(queries)
                XCTAssertEqual(asked.count, 1, "\(asked)")
                XCTAssertTrue(asked.first?.contains("after=a2") == true, "\(asked)")
            }
            await conversation.stop()
            await engine.stop()
        }
    }

    /// A finished run changed while away longer than the window (a failure
    /// resolved on the desktop): with no replay to bring its
    /// `message.updated`, the chat still shows it changed.
    func testAFinishedRunChangedDuringALongAbsenceShowsChanged() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder(), resumeWindow: .zero)
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("settled") { let home = await Self.home(engine); return home.live && shown.snapshot.synced && shown.texts.contains("text of a2") }
        await engine.pause()
        await server.edit("a2", "resolved")
        await engine.start()
        try await eventually("the change") { shown.texts.contains("resolved") && !shown.texts.contains("text of a2") }
        await conversation.stop()
        await engine.stop()
    }

    /// A short absence whose newest finished message the computer no longer
    /// holds: the newest runs are read at once, and no failure is said.
    func testAnAnchorTheComputerNoLongerHoldsReadsTheNewestRunsAtOnce() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("settled") { let home = await Self.home(engine); return home.live && !home.syncing && shown.snapshot.synced }
        let queries = await server.queries().count
        await engine.pause()
        await server.setRuns([("r1", ["u1", "a1"], true), ("r9", ["u9", "a9"], true)])
        let back = ContinuousClock.now
        await engine.start()
        try await eventually("the newest runs") { shown.texts.contains("text of a9") && shown.snapshot.synced }
        XCTAssertLessThan(ContinuousClock.now - back, .milliseconds(900), "waited out a backoff")
        let asked = await server.queries().dropFirst(queries)
        XCTAssertEqual(asked.count, 2, "\(asked)")
        XCTAssertTrue(asked.first?.contains("after=a2") == true, "\(asked)")
        XCTAssertTrue(asked.last?.contains("after=") == false, "\(asked)")
        XCTAssertFalse(shown.saidFailure)
        await conversation.stop()
        await engine.stop()
    }

    /// The phone's way out moves while the open chat's read is on its way:
    /// the read dies with the client let go, is asked again on a new one,
    /// and no failure is said.
    func testAReadLetGoWithItsClientOnAMoveSaysNoFailure() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        await server.holdMessageReads(true)
        let (conversation, shown) = await open(engine, client)
        try await eventually("the chat's read") { await server.queries().count == 1 }
        await engine.moved()
        try await eventually("read again") { shown.snapshot.synced && shown.texts.contains("text of a2") }
        XCTAssertFalse(shown.saidFailure)
        await conversation.stop()
        await engine.stop()
    }

    /// A stream picked up where it left off verifies its process too: the
    /// next short absence picks up again, with nothing read.
    func testEveryShortAbsencePicksUp() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("settled") { let home = await Self.home(engine); return home.live && !home.syncing }
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.reads()
        for away in 1...2 {
            await engine.pause()
            await engine.start()
            try await eventually("live again") { let home = await Self.home(engine); return home.live && !home.syncing }
            let from = await server.lastStreamHeaders()?["Last-Event-ID"]
            XCTAssertNotNil(from, "absence \(away) opened from now")
        }
        try await Task.sleep(for: .milliseconds(200))
        let again = await server.reads()
        XCTAssertEqual(again, reads)
        await engine.stop()
    }

    /// A launch straight into a chat from a push: the chat's read, on its
    /// way before the stream opens, is let land rather than asked again.
    func testALaunchIntoAChatKeepsTheChatsReadOnItsWay() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await server.holdMessageReads(true)
        let (conversation, shown) = await open(engine, client)
        try await eventually("the chat's read") { await server.queries().count == 1 }
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live }
        try await Task.sleep(for: .milliseconds(200))
        let asked = await server.queries().count
        XCTAssertEqual(asked, 1, "the read on its way was asked again")
        await server.holdMessageReads(false)
        try await eventually("shown") { shown.snapshot.synced && shown.texts.contains("text of a2") }
        await conversation.stop()
        await engine.stop()
    }

    /// Back in the foreground into an open chat, within the window: the
    /// chat reads what is new at once, while the stream's replay, however
    /// slow, has yet to bring it.
    func testAForegroundIntoAnOpenChatReadsItWithoutWaitingForTheReplay() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("settled") { let home = await Self.home(engine); return home.live && !home.syncing && shown.snapshot.synced }
        await engine.pause()
        await server.addRun("r3")
        await server.holdHellos(true)
        await engine.start()
        // The stream hasn't said a word; the chat has what is new.
        try await eventually("the new run") { shown.texts.contains("text of a-r3") }
        let from = await server.lastStreamHeaders()?["Last-Event-ID"]
        XCTAssertNotNil(from)
        await server.holdHellos(false)
        await conversation.stop()
        await engine.stop()
    }

    /// Back in the foreground with no chat on screen, within the window:
    /// the chats still followed are left to the replay, and none is read.
    func testAResumeWithNoChatOnScreenReadsNoChat() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("settled") { let home = await Self.home(engine); return home.live && !home.syncing && shown.snapshot.synced }
        await conversation.setVisible(false)
        let queries = await server.queries().count
        await engine.pause()
        await engine.start()
        try await eventually("live again") { let home = await Self.home(engine); return home.live && !home.syncing }
        let from = await server.lastStreamHeaders()?["Last-Event-ID"]
        XCTAssertNotNil(from)
        try await Task.sleep(for: .milliseconds(300))
        let asked = await server.queries().dropFirst(queries)
        XCTAssertEqual(asked.count, 0, "\(asked)")
        await conversation.stop()
        await engine.stop()
    }

    /// News a read of home already has asks for no read: a replay's, once
    /// the read beside it has landed, and one that came during a read
    /// whose cursor is past it.
    func testNewsAReadAlreadyHasReadsNothing() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder(), rereadInterval: .zero)
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.reads()
        let news: JSONValue = .object(["type": .string("project.updated"), "payload": .object(["projectId": .string("p")])])
        await server.replay(news, id: await server.journalCursor())
        try await Task.sleep(for: .milliseconds(300))
        let replayed = await server.reads()
        XCTAssertEqual(replayed, reads, "a replay's news read home again")

        await server.holdDesktopReads(true)
        await server.emit(news)
        try await eventually("the read") { await server.reads() == reads + 1 }
        let at = await server.journalCursor()
        for _ in 0..<5 { await server.replay(news, id: at) }
        try await Task.sleep(for: .milliseconds(100))
        await server.holdDesktopReads(false)
        try await Task.sleep(for: .milliseconds(400))
        let after = await server.reads()
        XCTAssertEqual(after, reads + 1, "news the read had read home again")
        await engine.stop()
    }

    /// An agent removed reads home again, once.
    func testAnAgentRemovedReadsHomeOnce() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder(), rereadInterval: .zero)
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.reads()
        await server.emit(.object(["type": .string("agent.removed"), "payload": .object(["agentId": .string("s"), "previousVersion": .string("v0001")])]))
        try await eventually("home read") { await server.reads() == reads + 1 }
        try await Task.sleep(for: .milliseconds(400))
        let after = await server.reads()
        XCTAssertEqual(after, reads + 1)
        await engine.stop()
    }

    /// Back twice in quick succession: one stream stays open, and the
    /// account delivers.
    func testForegroundTwiceQuickly() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder(), resumeWindow: .zero)
        await engine.start()
        try await eventually("live") { await Self.home(engine).live }
        await engine.pause()
        await engine.start()
        await engine.pause()
        await engine.start()
        try await eventually("live again") { let home = await Self.home(engine); return home.live && !home.syncing }
        try await eventually("one stream") { await server.liveStreams() == 1 }
        try await eventually("delivers") { await engine.deliveryAllowed }
        await engine.stop()
    }

    /// Sent to the background while home is being read: nothing is
    /// delivered while away, and back again it reads and delivers.
    func testBackgroundDuringTheReads() async throws {
        let server = PathServer()
        await server.holdDesktopReads(true)
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder(), resumeWindow: .zero)
        await engine.start()
        try await eventually("reading") { await server.reads() == 1 }
        let pausing = Task { await engine.pause() }
        await server.holdDesktopReads(false)
        await pausing.value
        let away = await Self.home(engine)
        XCTAssertFalse(away.live)
        let allowed = await engine.deliveryAllowed
        XCTAssertFalse(allowed)
        await engine.start()
        try await eventually("back") { let home = await Self.home(engine); return home.live && !home.syncing }
        try await eventually("delivers") { await engine.deliveryAllowed }
        await engine.stop()
    }

    /// Agents at work while live: their updates, words, context and runs
    /// are laid over what is held and read nothing; news home must read
    /// for comes together into one read, `rereadInterval` after the last.
    func testABurstOfAgentEventsReadsHomeAtMostOnce() async throws {
        let server = PathServer()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        let reads = await server.reads()
        func event(_ type: String, _ payload: [String: JSONValue]) -> JSONValue {
            var payload = payload
            payload["agentId"] = .string("s")
            return .object(["type": .string(type), "payload": .object(payload)])
        }
        for step in 1...200 {
            await server.emit(event("agent.updated", ["version": .string(String(format: "v%04d", step + 1)), "previousVersion": .string(String(format: "v%04d", step)),
                                                      "changes": .object(["status": .string(step % 2 == 0 ? "working" : "idle"), "updatedAt": .number(Double(step))])]))
            await server.emit(event("agent.context.updated", ["context": .object([:])]))
            await server.emit(event("message.delta", ["messageId": .string("a2"), "blockIndex": .number(0), "offset": .number(0), "append": .string("")]))
            await server.emit(event("run.started", ["run": .object(["id": .string("r\(step)")])]))
        }
        try await eventually("the last update drawn") { await Self.home(engine).rows.contains { $0.agentId == "s" && $0.status == .working } }
        try await Task.sleep(for: .milliseconds(500))
        let afterAgents = await server.reads()
        XCTAssertEqual(afterAgents, reads, "agents' work read home again")

        for _ in 0..<20 { await server.emit(.object(["type": .string("project.updated"), "payload": .object(["projectId": .string("p")])])) }
        try await Task.sleep(for: .seconds(1))
        let soon = await server.reads()
        XCTAssertEqual(soon, reads, "read again within the interval")
        await engine.stop()
    }

    /// Another person answers on the computer's address: what was kept is
    /// not sent to them, and home says why.
    func testAnotherOwnerStopsDelivery() async throws {
        let server = PathServer()
        await server.setOwner("first")
        let directory = folder()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: directory, resumeWindow: .zero)
        await engine.start()
        try await eventually("live") { let home = await Self.home(engine); return home.live && !home.syncing }
        await engine.pause()
        await server.setOwner("second")
        try await engine.enqueueMessage(QueuedMessage(id: "m1", agentID: "s", text: "hi", pictures: [], mode: nil))
        await engine.start()
        try await eventually("refused") { await Self.home(engine).error != nil }
        try await Task.sleep(for: .milliseconds(200))
        let sent = await server.sent()
        XCTAssertEqual(sent, 0)
        let allowed = await engine.deliveryAllowed
        XCTAssertFalse(allowed)
        await engine.stop()
    }

    // MARK: Placeholders

    /// The newest finished run ends in a message that came without an ID:
    /// its placeholder's ID is the phone's own, so a short absence reads
    /// after the run before it, never after that ID.
    func testAPlaceholderWithoutAnIdIsNeverACursor() async throws {
        let server = PathServer()
        await server.setRuns([("r1", ["u1", "a1"], true), ("r2", ["u2", "-"], true)])
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: folder())
        await engine.start()
        let (conversation, shown) = await open(engine, client)
        try await eventually("settled") { let home = await Self.home(engine); return home.live && !home.syncing && shown.snapshot.synced && shown.placeholders == 1 }
        let queries = await server.queries().count
        await engine.pause()
        await server.addRun("r3")
        await engine.start()
        try await eventually("the new run") { shown.texts.contains("text of a-r3") }
        let asked = await server.queries().dropFirst(queries)
        XCTAssertEqual(asked.count, 1, "\(asked)")
        XCTAssertTrue(asked.first?.contains("after=a1") == true, "\(asked)")
        XCTAssertFalse(asked.contains { $0.contains("local") }, "\(asked)")
        XCTAssertEqual(shown.placeholders, 1)
        await conversation.stop()
        await engine.stop()
    }

    /// What the phone kept is read back as it was written, unchecked: the
    /// person's messages (kept without the `mode` and `delivery` the
    /// schema asks of the server's) open offline as they were, and a
    /// short absence after catches up with no placeholder among them.
    func testAKeptChatOpensOfflineAndCatchesUpAsItWas() async throws {
        let server = PathServer()
        let directory = folder()
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: directory)
        await engine.start()
        let (first, firstShown) = await open(engine, client)
        try await eventually("settled") { firstShown.snapshot.synced && firstShown.texts.contains("text of u2") }
        await first.stop()
        await engine.stop()

        await server.setOffline(true)
        let away = SyncEngine(client: client, directory: directory)
        await away.start()
        let (offline, offlineShown) = await open(away, client)
        try await eventually("kept") { offlineShown.texts.contains("text of u1") && offlineShown.texts.contains("text of a2") }
        XCTAssertEqual(offlineShown.placeholders, 0, "\(offlineShown.snapshot.items.map(\.role))")
        await offline.stop()
        await away.stop()

        await server.setOffline(false)
        let back = SyncEngine(client: client, directory: directory)
        await back.start()
        let (again, shown) = await open(back, client)
        try await eventually("settled") { let home = await Self.home(back); return home.live && !home.syncing && shown.snapshot.synced }
        let queries = await server.queries().count
        await back.pause()
        await server.addRun("r3")
        await back.start()
        try await eventually("the new run") { shown.texts.contains("text of a-r3") }
        let asked = await server.queries().dropFirst(queries)
        XCTAssertTrue(asked.first?.contains("after=a2") == true, "\(asked)")
        XCTAssertTrue(shown.texts.contains("text of u1"))
        XCTAssertEqual(shown.placeholders, 0, "\(shown.snapshot.items.map(\.role))")
        await again.stop()
        await back.stop()
    }

    /// A chat kept by a build that read history unchecked is read again
    /// whole once: the newest page alone, the older runs it kept let go
    /// (read again, checked, as one scrolls back). One kept by this build
    /// keeps them.
    func testAChatKeptBeforeMessagesWereCheckedIsReadAgainWhole() async throws {
        for old in [true, false] {
            let server = PathServer()
            await server.setHasMore(true)
            let directory = folder()
            let client = AgentClient(transport: server, token: "t")
            let engine = SyncEngine(client: client, directory: directory)
            await engine.start()
            let (first, firstShown) = await open(engine, client)
            try await eventually("settled") { firstShown.snapshot.synced && firstShown.texts.contains("text of a2") }
            await first.stop()
            await engine.stop()

            // An older run, kept beside them, from before.
            let writer = SyncEngine(client: client, directory: directory)
            let key = "conversation:s"
            let read = try await writer.keptConversation(key)
            let kept = try XCTUnwrap(read)
            guard case .object(var root) = try JSONValue.decode(kept), case .array(let runs)? = root["runs"], case .object(var messages)? = root["messages"] else { return XCTFail("kept") }
            root["runs"] = .array([.object(["id": .string("r0"), "messageIds": .array([.string("x0")])])] + runs)
            messages["x0"] = .object(["id": .string("x0"), "role": .string("agent"), "createdAt": .number(0), "content": .array([.object(["type": .string("text"), "text": .string("kept before")])])])
            root["messages"] = .object(messages)
            if old { root["schema"] = nil }
            let owner = SyncStorage.ConversationOwner()
            try await writer.claimConversation(key, owner: owner)
            _ = try await writer.keepConversation(key, value: JSONEncoder().encode(JSONValue.object(root)), owner: owner)
            await writer.stop()

            let reopened = SyncEngine(client: client, directory: directory)
            await reopened.start()
            let (second, shown) = await open(reopened, client)
            try await eventually("read") { shown.snapshot.synced && shown.texts.contains("text of a2") }
            XCTAssertEqual(shown.texts.contains("kept before"), !old, "old: \(old)")
            await second.stop()
            await reopened.stop()
        }
    }
}
