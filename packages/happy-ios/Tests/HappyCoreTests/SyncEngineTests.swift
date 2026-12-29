import HappyTestSupport
import Foundation
import XCTest
@testable import HappyCore
import HappyWire

private actor SyncFixture: AgentTransport {
    static let fixture = #"""
    {"cursor":"cursor-1","profile":{"userId":null},"userSettings":[],
     "projects":[{"id":"p","name":"App","status":"active","orderKey":"a","agents":[{"id":"root","workspaceId":"p","title":"Root chat","status":"idle"}]}],
     "workspaces":[
       {"id":"work","projectId":"p","parentId":"p","name":"Feature","kind":"worktree","status":"active","orderKey":"b","agents":[]},
       {"id":"delegated","projectId":"p","parentId":"p","name":"Duplicated worktree","kind":"worktree","status":"active","orderKey":"a","agents":[]}],
     "bots":[{"id":"happy","name":"Happy","systemKey":"chief_of_staff","status":"active","agent":{"id":"bot-agent","workspaceId":"bot-work","status":"idle","subtasks":[{"id":"child","workspaceId":"delegated","parentAgentId":"bot-agent","title":"Delegated task","status":"running"}]}}],
     "tasks":[{"id":"unjoined","name":"Not joined","agent":{"id":"unjoined-agent","workspaceId":"x","status":"idle"}},
       {"id":"first","name":"First created","agent":{"id":"first-agent","workspaceId":"one","status":"idle"}},
       {"id":"last","name":"Last created","agent":{"id":"last-agent","workspaceId":"two","status":"idle"}}],
     "taskMemberships":[{"taskId":"last","orderKey":"a"},{"taskId":"first","orderKey":"b"}],
     "surfaces":[{"id":"other","name":"Other person's document","type":"document","members":[{"userId":"other-user","orderKey":"a"}]},
       {"id":"todo","name":"Groceries","type":"todo","members":[{"userId":null,"orderKey":"b"}]},
       {"id":"doc","name":"Notes","type":"document","members":[{"userId":null,"orderKey":"a"}]}]}
    """#
    var value = try! JSONDecoder().decode(JSONValue.self, from: Data(fixture.utf8))
    var online = true
    var writes: [JSONValue] = []
    var streamHeaders: [[String: String]] = []
    var continuations: [AsyncThrowingStream<Data, Error>.Continuation] = []
    var version = 0
    var bootstrapFailures = 0
    var sends: [JSONValue] = []
    var loseSendAck = false
    /// Intents heard: `read:<agent>`, `archive:<task>`.
    var acts: [String] = []
    var refuseArchive = false
    var closedStreams: Set<Int> = []
    func closedStreamCount() -> Int { closedStreams.count }
    func streamClosed(_ id: Int) { closedStreams.insert(id) }

    func heardActs() -> [String] { acts }
    func refuseArchives() { refuseArchive = true }
    /// The computer says the task's agent has something unread, as a
    /// bootstrap read that hasn't caught up with this phone would.
    func setUnread(task taskId: String, _ unread: Bool) {
        var object = value.objectValue!
        object["tasks"] = .array(object["tasks"]!.arrayValue!.map { task in
            guard task["id"]?.stringValue == taskId, var whole = task.objectValue, var agent = whole["agent"]?.objectValue else { return task }
            agent["unread"] = unread ? .object(["reason": .string("finished")]) : nil
            whole["agent"] = .object(agent)
            return .object(whole)
        })
        value = .object(object)
        emit(.object(["type": .string("agent.updated"), "payload": .object([:])]))
    }

    func configure(online: Bool) { self.online = online }
    func writeCount() -> Int { writes.count }
    func savedWrites() -> [JSONValue] { writes }
    func savedSends() -> [JSONValue] { sends }
    func loseNextSendAcknowledgement() { loseSendAck = true }
    /// The next `count` sends are refused as a draining daemon refuses
    /// every write, while its reads and stream go on.
    var refusedSends = 0
    func refuseSends(_ count: Int) { refusedSends = count }
    /// Each of the next `reads` bootstrap reads has news come while it is
    /// on its way, as when agents work.
    var newsDuringReads = 0
    /// The process every hello names; nil as an older daemon's.
    var daemonId: String?
    var nextHelloGap = false
    /// What every hello says of `draining`; nil leaves it out, as an older daemon does.
    var helloDraining: Bool?
    func setHelloDraining(_ draining: Bool?) { helloDraining = draining }
    /// The next bootstrap read waits, deaf to cancellation, until `release`.
    var holdNextRead = false
    var held: CheckedContinuation<Void, Never>?
    func holdNextBootstrap() { holdNextRead = true }
    func isHolding() -> Bool { held != nil }
    func streamsOpened() -> Int { streamHeaders.count }
    func release() { held?.resume(); held = nil }
    var resets: [RequestCategory] = []
    var wakes = 0
    /// The stream's tunnel let go of: it ends, as a closed tunnel's does.
    /// The next stream's hello waits until `releaseHello`.
    var holdHello = false
    var heldHello: AsyncThrowingStream<Data, Error>.Continuation?
    func holdNextHello() { holdHello = true }
    func releaseHello() {
        let process = daemonId.map { ",\"daemonId\":\"\($0)\"" } ?? ""
        heldHello?.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":true,\"gap\":false\(process)}\n\n".utf8))
        heldHello = nil
    }
    /// The next reset waits, as a tunnel slow to close, until `releaseReset`.
    var holdReset = false
    var heldReset: CheckedContinuation<Void, Never>?
    func holdNextReset() { holdReset = true }
    func isHoldingReset() -> Bool { heldReset != nil }
    func releaseReset() { heldReset?.resume(); heldReset = nil }
    func reset(_ category: RequestCategory) async {
        if holdReset { holdReset = false; await withCheckedContinuation { heldReset = $0 } }
        resets.append(category); if category == .realtime { drop() }
    }
    func resumed() { wakes += 1 }
    func heardResets() -> [RequestCategory] { resets }
    func heardWakes() -> Int { wakes }
    func setDaemon(_ id: String?) { daemonId = id }
    func gapNextHello() { nextHelloGap = true }
    func bootstrapReads() -> Int { requested.filter { $0 == "/v0/bootstrap/desktop" }.count }
    func lastStreamCursor() -> String? { streamHeaders.last?["Last-Event-ID"] }
    /// Ends the open streams, as a network that drops.
    func drop() { continuations.forEach { $0.finish() }; continuations.removeAll() }
    func emit(id: String, _ event: JSONValue) {
        let json = String(data: try! JSONEncoder().encode(event), encoding: .utf8)!
        continuations.forEach { $0.yield(Data("id: \(id)\nevent: message\ndata: \(json)\n\n".utf8)) }
    }
    func dropStreams() { continuations.forEach { $0.finish(throwing: URLError(.networkConnectionLost)) } }
    func emitHeld(id: String, _ event: JSONValue) {
        let json = String(data: try! JSONEncoder().encode(event), encoding: .utf8)!
        continuations.first?.yield(Data("id: \(id)\nevent: message\ndata: \(json)\n\n".utf8))
    }
    func renameProject(withNewsDuringReads reads: Int) {
        newsDuringReads = reads
        var object = value.objectValue!
        var project = object["projects"]!.arrayValue!.first!.objectValue!
        project["name"] = .string("Renamed while busy")
        object["projects"] = .array([.object(project)])
        value = .object(object)
        emit(.object(["type": .string("project.updated"), "payload": .object(["projectId": .string("p")])]))
    }
    func renameProjectAfterOneFailedRead() {
        bootstrapFailures = 1
        var object = value.objectValue!
        var project = object["projects"]!.arrayValue!.first!.objectValue!
        project["name"] = .string("Renamed remotely")
        object["projects"] = .array([.object(project)])
        value = .object(object)
        emit(.object(["type": .string("project.updated"), "payload": .object(["projectId": .string("p")])]))
    }
    func setProjectsHidden(_ hidden: Bool, stamp: Double = Date().timeIntervalSince1970 * 1000) {
        version += 1
        let setting: JSONValue = .object(["key": .string(DesktopSettingKeys.projectsVisibility), "value": .object(["projectsHidden": .bool(hidden)]), "version": .string(String(format: "%08d", version)), "updatedAt": .number(stamp)])
        var object = value.objectValue!
        object["userSettings"] = .array([setting])
        value = .object(object)
        emit(.object(["type": .string("user_settings.updated"), "payload": .object(["setting": setting])]))
    }
    var requested: [String] = []
    /// What health reports; nil answers it as an older daemon's missing route.
    var capabilities: JSONValue?
    func report(_ capabilities: JSONValue) { self.capabilities = capabilities }
    func requestedPaths() -> [String] { requested }
    /// The bootstrap's `userSettings` with this one alone, said by no event.
    func keepSetting(_ key: String, _ value: JSONValue) {
        var object = self.value.objectValue!
        object["userSettings"] = .array([.object(["key": .string(key), "value": value, "version": .string("00000001"), "updatedAt": .number(1)])])
        self.value = .object(object)
    }
    /// The retired Stem Cells experiment turned on from the computer.
    func turnOnStemCells() {
        version += 1
        let setting: JSONValue = .object(["key": .string("happy-desktop.experiments.stemCells"), "value": .bool(true), "version": .string(String(format: "%08d", version)), "updatedAt": .number(Date().timeIntervalSince1970 * 1000)])
        var object = value.objectValue!
        object["userSettings"] = .array([setting])
        value = .object(object)
        emit(.object(["type": .string("user_settings.updated"), "payload": .object(["setting": setting])]))
    }
    func emit(_ event: JSONValue) {
        let json = String(data: try! JSONEncoder().encode(event), encoding: .utf8)!
        continuations.forEach { $0.yield(Data("event: message\ndata: \(json)\n\n".utf8)) }
    }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard online else { throw URLError(.notConnectedToInternet) }
        requested.append(path)
        if path == "/v0/bootstrap/desktop" {
            if bootstrapFailures > 0 { bootstrapFailures -= 1; throw URLError(.timedOut) }
            if holdNextRead {
                holdNextRead = false
                await withCheckedContinuation { held = $0 }
            }
            var served = value
            if let capabilities, case .object(var fields) = served {
                fields["health"] = .object(["ready": .bool(true), "capabilities": capabilities])
                served = .object(fields)
            }
            let read = try JSONEncoder().encode(served)
            if newsDuringReads > 0 {
                newsDuringReads -= 1
                emit(.object(["type": .string("workspace.updated"), "payload": .object(["workspaceId": .string("work")])]))
                try await Task.sleep(for: .milliseconds(50))
            }
            return .init(status: 200, body: read)
        }
        if method == "PUT", path.hasPrefix("/v0/user-settings/") {
            let request = try JSONDecoder().decode(JSONValue.self, from: body!)
            writes.append(request)
            let held = value["userSettings"]?.arrayValue?.first
            if (held?["updatedAt"]?.numberValue ?? 0) <= (request["updatedAt"]?.numberValue ?? 0) {
                setProjectsHidden(request["value"]?["projectsHidden"] == .bool(true), stamp: request["updatedAt"]!.numberValue!)
            }
            return .init(status: 200, body: try JSONEncoder().encode(JSONValue.object(["setting": value["userSettings"]!.arrayValue!.first!])))
        }
        if method == "POST", path.hasPrefix("/v0/agents/"), path.hasSuffix("/read") {
            acts.append("read:" + path.split(separator: "/")[2])
            return .init(status: 200, body: Data("{}".utf8))
        }
        if method == "GET", path.hasPrefix("/v0/tasks/") {
            return .init(status: 200, body: Data(#"{"task":{"version":"v1"}}"#.utf8))
        }
        if method == "POST", path.hasPrefix("/v0/tasks/"), path.hasSuffix("/archive") {
            if refuseArchive { return .init(status: 403, body: Data(#"{"error":"Only its owner may archive it."}"#.utf8)) }
            acts.append("archive:" + path.split(separator: "/")[2])
            return .init(status: 200, body: Data("{}".utf8))
        }
        if method == "POST", path.hasPrefix("/v0/surfaces/"), path.hasSuffix("/join") {
            let id = String(path.split(separator: "/")[2])
            acts.append("join:" + id)
            var object = value.objectValue!
            object["surfaces"] = .array(object["surfaces"]!.arrayValue!.map { surface in
                guard surface["id"]?.stringValue == id, var whole = surface.objectValue else { return surface }
                whole["members"] = .array((whole["members"]?.arrayValue ?? []) + [.object(["userId": .null, "orderKey": .string("z")])])
                return .object(whole)
            })
            value = .object(object)
            emit(.object(["type": .string("surface.updated"), "payload": .object(["surfaceId": .string(id)])]))
            return .init(status: 200, body: Data("{}".utf8))
        }
        if method == "POST", path.hasSuffix("/send") {
            sends.append(try JSONDecoder().decode(JSONValue.self, from: body!))
            if loseSendAck { loseSendAck = false; throw URLError(.networkConnectionLost) }
            if refusedSends > 0 {
                refusedSends -= 1
                return .init(status: 503, body: Data(#"{"error":"Happy Agent is draining and no longer accepts mutations.","code":"draining"}"#.utf8))
            }
            return .init(status: 200, body: Data("{}".utf8))
        }
        return .init(status: 404, body: Data("{}".utf8))
    }
    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        guard online else { throw URLError(.notConnectedToInternet) }
        streamHeaders.append(headers)
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        let streamID = streamHeaders.count
        continuation.onTermination = { [weak self] _ in Task { await self?.streamClosed(streamID) } }
        continuations.append(continuation)
        let process = daemonId.map { ",\"daemonId\":\"\($0)\"" } ?? ""
        let gap = nextHelloGap ? "true" : "false"
        nextHelloGap = false
        let draining = helloDraining.map { ",\"draining\":\($0)" } ?? ""
        if holdHello { holdHello = false; heldHello = continuation; return .init(status: 200, body: body) }
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":true,\"gap\":\(gap)\(process)\(draining)}\n\n".utf8))
        return .init(status: 200, body: body)
    }
    func close() { continuations.forEach { $0.finish() }; continuations.removeAll() }
}

final class SyncEngineTests: XCTestCase {
    private actor StreamLease {
        var expired: (@Sendable () -> Void)?
        var releases = 0
        func acquire(_ expired: @escaping @Sendable () -> Void) -> (@Sendable () async -> Void)? {
            self.expired = expired
            return { await self.release() }
        }
        func release() { releases += 1 }
        func expire() { expired?() }
        func releaseCount() -> Int { releases }
    }

    func testShortBackgroundHoldsThenRacesFreshStream() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        await transport.setDaemon("d1")
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await engine.background()
        let closed = await transport.closedStreamCount()
        XCTAssertEqual(closed, 0)
        let delivering = await engine.deliveryAllowed
        XCTAssertFalse(delivering)
        await engine.foreground()
        try await eventually { await transport.streamsOpened() == 2 }
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let after = await transport.bootstrapReads()
        XCTAssertEqual(after, reads, "same daemon resumes without rereading bootstrap")
        try await eventually { await transport.closedStreamCount() == 1 }
        await engine.stop()
    }

    func testBackgroundLeaseExpirationClosesHeldStream() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.background()
        await lease.expire()
        try await eventually { await transport.closedStreamCount() == 1 }
        try await eventually { await lease.releaseCount() == 1 }
        await engine.foreground()
        try await eventually { await transport.streamsOpened() == 2 }
        await engine.stop()
    }

    func testHeldFrameWinsAndResumesQueuedDeliveryWithoutFreshHello() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        await transport.setDaemon("d1")
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await engine.background()
        await engine.markRead("last-agent")
        let before = await transport.heardActs()
        XCTAssertTrue(before.isEmpty)
        await transport.holdNextHello()
        await engine.foreground()
        try await eventually { await transport.streamsOpened() == 2 }
        let unproven = await engine.deliveryAllowed
        XCTAssertFalse(unproven)
        let reconnected = await transport.bootstrapReads()
        XCTAssertEqual(reconnected, reads)
        await transport.emitHeld(id: "held", .object(["type": .string("git.updated"), "payload": .object([:])]))
        try await eventually { await transport.heardActs().contains("read:last-agent") }
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.stop()
    }

    func testBackgroundDeadlineClosesHeldStreamWithoutExpirationCallback() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) }, streamHoldDuration: .milliseconds(30))
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.background()
        try await eventually { await transport.closedStreamCount() == 1 }
        _ = try await wait(engine) { !$0.live }
        await engine.foreground()
        try await eventually { await transport.streamsOpened() == 2 }
        await engine.stop()
    }

    func testMoveWhileBackgroundedDropsHeldFlowWithoutOpeningAnother() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.background()
        await engine.moved()
        let count = await transport.streamsOpened()
        XCTAssertEqual(count, 1)
        await engine.foreground()
        try await eventually { await transport.streamsOpened() == 2 }
        await engine.stop()
    }

    func testHeldFlowLostWhileBackgroundedReconnectsOnForeground() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.background()
        await transport.dropStreams()
        _ = try await wait(engine) { !$0.live }
        await engine.foreground()
        try await eventually { await transport.streamsOpened() == 2 }
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.stop()
    }

    func testSilentRaceClosesBothAndReconnects() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.background()
        await transport.configure(online: false)
        await engine.foreground()
        // Nothing wins within the race's few seconds: the held flow is
        // closed, the tunnel reset, and the stream opened as after any loss.
        for _ in 0..<200 where await !transport.heardResets().contains(.realtime) {
            try await Task.sleep(for: .milliseconds(50))
        }
        let closed = await transport.closedStreamCount()
        XCTAssertEqual(closed, 1)
        await transport.configure(online: true)
        _ = try await wait(engine) { $0.live && !$0.syncing && !$0.reconnecting }
        let delivering = await engine.deliveryAllowed
        XCTAssertTrue(delivering)
        await engine.stop()
    }

    func testFreshHelloAfterBackgroundDetectsDaemonRestart() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        await transport.setDaemon("d1")
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) })
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await engine.background()
        await transport.setDaemon("d2")
        await engine.foreground()
        try await eventually { await transport.bootstrapReads() > reads }
        await engine.stop()
    }

    func testRepeatedEventIDIsDeliveredOnlyOnce() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        let event: JSONValue = .object(["type": .string("workspace.updated"), "payload": .object([:])])
        await transport.emit(id: "once", event)
        try await eventually { await transport.bootstrapReads() > reads }
        _ = try await wait(engine) { !$0.syncing }
        let after = await transport.bootstrapReads()
        await transport.emit(id: "once", event)
        try await Task.sleep(for: .milliseconds(100))
        let duplicated = await transport.bootstrapReads()
        XCTAssertEqual(duplicated, after)
        await engine.stop()
    }

    private struct Timeout: Error {}
    private func wait(_ engine: SyncEngine, _ predicate: @escaping @Sendable (HomeSnapshot) -> Bool) async throws -> HomeSnapshot {
        try await withThrowingTaskGroup(of: HomeSnapshot.self) { group in
            group.addTask {
                for await snapshot in await engine.snapshots() where predicate(snapshot) { return snapshot }
                throw Timeout()
            }
            group.addTask { try await Task.sleep(for: .seconds(4)); throw Timeout() }
            defer { group.cancelAll() }
            return try await group.next()!
        }
    }
    private func folder() -> URL { TestScratch.directory.appendingPathComponent("direct-sync-\(UUID().uuidString)") }

    func testTransientReconcileFailureRetriesWithoutAnotherEvent() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live }
        await transport.renameProjectAfterOneFailedRead()
        let changed = try await wait(engine) { $0.rows.contains { $0.label == "Renamed remotely" } }
        XCTAssertTrue(changed.live)
        await engine.stop()
    }

    /// What a computer's health says it serves reaches the conversations
    /// with each read of home: Gen UI's secret and plugin actions.
    func testHealthSaysWhichGenUIActionsTheComputerRuns() async throws {
        let transport = SyncFixture()
        await transport.report(.object(["artifactSecretActions": .bool(true), "plugins": .bool(false)]))
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        let updates = engine.spaces.updates
        await engine.start()
        let served = try await withThrowingTaskGroup(of: GenUIServed.self) { group in
            group.addTask {
                for await snapshot in updates where snapshot.references.genUIServed != GenUIServed() { return snapshot.references.genUIServed }
                throw Timeout()
            }
            group.addTask { try await Task.sleep(for: .seconds(4)); throw Timeout() }
            defer { group.cancelAll() }
            return try await group.next()!
        }
        XCTAssertEqual(served, GenUIServed(secretActions: true, plugins: false))
        await engine.stop()
    }

    /// News during every read, as while agents work: each read is still
    /// taken, so home moves at once rather than when the news stops.
    func testNewsDuringEveryReadStillMovesHome() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live }
        await transport.renameProject(withNewsDuringReads: 1_000)
        let changed = try await wait(engine) { $0.rows.contains { $0.label == "Renamed while busy" } }
        XCTAssertTrue(changed.live)
        await engine.stop()
    }

    /// A dropped stream that comes back to the same process with nothing
    /// missed picks up after the last event and reads nothing again; a gap
    /// or another process reads home first.
    func testAReconnectReadsOnlyWhatItMissed() async throws {
        let transport = SyncFixture()
        await transport.setDaemon("d1")
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let first = await transport.bootstrapReads()
        await transport.emit(id: "cursor-2", .object(["type": .string("git.updated"), "payload": .object([:])]))
        try await Task.sleep(for: .milliseconds(100))

        await transport.drop()
        _ = try await wait(engine) { !$0.live }
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let resumed = await transport.bootstrapReads()
        XCTAssertEqual(resumed, first, "back on the same process with nothing stale: no read")
        let resumedFrom = await transport.lastStreamCursor()
        XCTAssertEqual(resumedFrom, "cursor-2", "picked up after the last event taken in")

        await transport.gapNextHello()
        await transport.drop()
        _ = try await wait(engine) { !$0.live }
        try await eventually { await transport.bootstrapReads() > resumed }

        let afterGap = await transport.bootstrapReads()
        await transport.setDaemon("d2")
        await transport.drop()
        _ = try await wait(engine) { !$0.live }
        try await eventually { await transport.bootstrapReads() > afterGap }
        await engine.stop()
    }

    /// A pause whose tasks wind down slowly, overtaken by a start that
    /// comes back live, leaves the outbox to that start: what the person
    /// does next still goes out.
    func testALatePauseDoesNotTakeALiveEngineOffline() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await transport.holdNextBootstrap()
        await transport.emit(.object(["type": .string("workspace.updated"), "payload": .object(["workspaceId": .string("work")])]))
        try await eventually { await transport.isHolding() }

        // The pause waits on that read; a start gets in once it let go of the run.
        let pausing = Task { await engine.pause() }
        try await eventually {
            await engine.start()
            return await transport.streamsOpened() == 2
        }
        await transport.release()
        await pausing.value

        await engine.markRead("last-agent")
        try await eventually { await transport.heardActs().contains("read:last-agent") }
        await engine.stop()
    }

    /// Wi-Fi to cellular: the stream, live over the old way, is opened
    /// again at once on a new tunnel, every tunnel woken, and home says it
    /// is reconnecting until the stream answers, then picks up where it was.
    func testAMoveOpensTheStreamAgainAtOnce() async throws {
        let transport = SyncFixture()
        await transport.setDaemon("d1")
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        // The new stream's hello waits, so the step between is seen.
        await transport.holdNextHello()

        await engine.moved()
        let between = try await wait(engine) { !$0.live && $0.reconnecting }
        XCTAssertNil(between.error, "the header's \"connecting…\" (`Session.headerState`)")
        try await eventually { await transport.streamsOpened() == 2 }
        await transport.releaseHello()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let resets = await transport.heardResets()
        XCTAssertEqual(resets, [.realtime])
        try await eventually { await transport.heardWakes() == 1 }
        let after = await transport.bootstrapReads()
        XCTAssertEqual(after, reads, "the same process with nothing missed: no read")
        await engine.stop()
    }

    /// The app goes to the background while a move closes the old tunnel:
    /// the move doesn't start the engine again behind the pause.
    func testAMoveDoesNotUndoAPauseThatCameMeanwhile() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await transport.holdNextReset()
        let moving = Task { await engine.moved() }
        try await eventually { await transport.isHoldingReset() }

        await engine.pause()
        await transport.releaseReset()
        await moving.value
        try await Task.sleep(for: .milliseconds(200))
        let streams = await transport.streamsOpened()
        XCTAssertEqual(streams, 1, "the paused engine opened its stream again")
        let delivering = await engine.deliveryAllowed
        XCTAssertFalse(delivering)
        await engine.stop()
    }

    private func eventually(_ condition: @escaping @Sendable () async -> Bool) async throws {
        for _ in 0..<80 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTFail("not in time")
    }

    func testAccountDrainsPersistedSendWithoutOpeningConversation() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let transport = SyncFixture()
        let mode = AgentWire.Mode(providerId: "test", modelId: "test-model", effort: "low", serviceTier: nil, permissionMode: "auto")
        let first = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
        try await first.enqueueMessage(.init(id: "stable-message", agentID: "never-opened", text: "Offline text", pictures: [], mode: mode))
        await first.stop()
        let reopened = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
        await reopened.start()
        _ = try await wait(reopened) { $0.live }
        for _ in 0..<100 {
            if !(await transport.savedSends()).isEmpty { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        let sends = await transport.savedSends()
        XCTAssertEqual(sends.count, 1)
        XCTAssertEqual(sends.first?["id"], .string("stable-message"))
        XCTAssertEqual(sends.first?["text"], .string("Offline text"))
        XCTAssertEqual(sends.first?["mode"]?["modelId"], .string("test-model"))
        let pending = try await reopened.queuedMessages(for: "never-opened")
        XCTAssertTrue(pending.isEmpty)
        await reopened.stop()
    }

    func testAmbiguousSendAcknowledgementRetainsExactPayloadAndPausesRetries() async throws {
        let transport = SyncFixture()
        await transport.loseNextSendAcknowledgement()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live }
        let mode = AgentWire.Mode(providerId: "test", modelId: "chosen-model", effort: "high", serviceTier: nil, permissionMode: "auto")
        try await engine.enqueueMessage(.init(id: "same-message", agentID: "chat", text: "Keep this exact text", pictures: [.init(mimeType: "image/png", data: Data([1, 2, 3]))], mode: mode))
        for _ in 0..<100 {
            if !(await transport.savedSends()).isEmpty { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        await engine.pause()
        try await Task.sleep(for: .milliseconds(1100))
        let pausedSends = await transport.savedSends()
        XCTAssertEqual(pausedSends.count, 1)
        await engine.start()
        _ = try await wait(engine) { $0.live }
        for _ in 0..<100 {
            if (await transport.savedSends()).count == 2 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        let retried = await transport.savedSends()
        XCTAssertEqual(retried.count, 2)
        XCTAssertEqual(retried.first, retried.last)
        await engine.stop()
    }

    func testEchoOnlyAcknowledgesTheMatchingConversationOnce() async throws {
        let storage = try SyncStorage()
        let queued = QueuedMessage(id: "photo", agentID: "chat", text: "Caption", pictures: [.init(mimeType: "image/png", data: Data([1, 2, 3]))], mode: nil)
        try await storage.enqueueMessage(queued)
        let unrelated = try await storage.acknowledgeMessage("photo", for: "another-chat")
        let remaining = try await storage.queuedMessages()
        XCTAssertFalse(unrelated)
        XCTAssertEqual(remaining, [queued])
        let matched = try await storage.acknowledgeMessage("photo", for: "chat")
        let repeated = try await storage.acknowledgeMessage("photo", for: "chat")
        XCTAssertTrue(matched)
        XCTAssertFalse(repeated)
        try await storage.close()
    }

    func testPhotoEchoWhileBackgroundedRetiresSendAfterLostReply() async throws {
        let transport = SyncFixture(), lease = StreamLease()
        await transport.loseNextSendAcknowledgement()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil,
                                streamHold: { await lease.acquire($0) }, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let mode = AgentWire.Mode(providerId: "test", modelId: "chosen-model", effort: "high", serviceTier: nil, permissionMode: "auto")
        try await engine.enqueueMessage(.init(id: "photo", agentID: "chat", text: "Caption", pictures: [.init(mimeType: "image/png", data: Data([1, 2, 3]))], mode: mode))
        try await eventually { await transport.savedSends().count == 1 }
        await engine.background()

        // The short background lease still receives the server's copy even
        // though the POST lost its reply. No chat screen needs to be open.
        let echo = try JSONValue.decode(Data(#"{"type":"message.created","payload":{"agentId":"chat","runId":null,"message":{"id":"photo","role":"user","content":[{"type":"text","text":"Caption"},{"type":"image","mimeType":"image/png","data":"AQID"}]}}}"#.utf8))
        await transport.emitHeld(id: "echo", echo)
        try await eventually { (try? await engine.queuedMessages(for: "chat").isEmpty) == true }
        await engine.foreground()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        try await eventually { (try? await engine.queuedMessages(for: "chat").isEmpty) == true }
        let sends = await transport.savedSends()
        XCTAssertEqual(sends.count, 1)
        await engine.stop()
    }

    /// A daemon draining for an update answers every send 503 while its
    /// stream and reads go on, so home stays online and the message waits
    /// in the outbox. Once the computer is verified again (here a new
    /// process after the restart), the message goes at once, not when the
    /// backoff the refusals built up next comes round.
    func testASendRefusedWhileTheDaemonDrainsGoesOnceTheComputerIsVerifiedAgain() async throws {
        let transport = SyncFixture()
        await transport.refuseSends(3)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let mode = AgentWire.Mode(providerId: "test", modelId: "test-model", effort: "low", serviceTier: nil, permissionMode: "auto")
        try await engine.enqueueMessage(.init(id: "while-draining", agentID: "chat", text: "Sent while draining", pictures: [], mode: mode))
        // Refused at once, then after one second and two more.
        for _ in 0..<100 {
            if (await transport.savedSends()).count == 3 { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        let refused = await transport.savedSends().count
        XCTAssertEqual(refused, 3)
        // Every refusal answered: home still says online, the send still waits.
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let waiting = try await engine.queuedMessages(for: "chat").map(\.id)
        XCTAssertEqual(waiting, ["while-draining"])
        // The drain ends and a new process answers; the next try would be four seconds off.
        await transport.setDaemon("restarted")
        await transport.dropStreams()
        let back = ContinuousClock.now
        for _ in 0..<80 {
            if (await transport.savedSends()).count == 4 { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        let sends = await transport.savedSends()
        XCTAssertEqual(sends.count, 4)
        XCTAssertLessThan(ContinuousClock.now - back, .milliseconds(2500), "the send waited out its backoff after the computer was verified again")
        XCTAssertEqual(Set(sends.map { $0["id"] }), [.string("while-draining")])
        for _ in 0..<40 {
            if (try await engine.queuedMessages(for: "chat")).isEmpty { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        let left = try await engine.queuedMessages(for: "chat")
        XCTAssertTrue(left.isEmpty)
        await engine.stop()
    }

    /// The daemon draining to restart says so on the stream: home's header
    /// says "agent restarting…" through the drop as the old process goes,
    /// and the new process's hello clears it. Another process's
    /// `daemon.draining`, replayed from a journal kept across a restart,
    /// doesn't bring it back.
    func testADrainingDaemonIsRestartingUntilANewProcessSaysHello() async throws {
        let transport = SyncFixture()
        await transport.setDaemon("old")
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await transport.emit(.object(["type": .string("daemon.draining"), "payload": .object(["daemonId": .string("old"), "draining": .bool(true)])]))
        let draining = try await wait(engine) { $0.draining }
        XCTAssertEqual(LinkState.home(draining), .restarting)
        XCTAssertEqual(LinkState.chat(home: LinkState.home(draining), historyRead: true), .restarting)
        XCTAssertEqual(LinkState.home(draining, network: false), .waitingForNetwork)
        // The old process goes; the stream drops and is opened again.
        await transport.setDaemon("new")
        await transport.setHelloDraining(true)
        await transport.dropStreams()
        let dropped = try await wait(engine) { !$0.live }
        XCTAssertEqual(LinkState.home(dropped), .restarting, "said through the reconnect")
        _ = try await wait(engine) { $0.live && $0.draining }
        // The drain's end: a process whose hello says it isn't draining.
        await transport.setHelloDraining(false)
        await transport.dropStreams()
        let back = try await wait(engine) { $0.live && !$0.draining && !$0.syncing }
        XCTAssertEqual(LinkState.home(back), .online)
        await transport.emit(.object(["type": .string("daemon.draining"), "payload": .object(["daemonId": .string("old"), "draining": .bool(true)])]))
        try await Task.sleep(for: .milliseconds(200))
        let replayed = try await wait(engine) { _ in true }
        XCTAssertFalse(replayed.draining, "an older process's drain, replayed")
        await engine.stop()
    }

    func testCanonicalDesktopOrderMembershipHierarchyAndVisibility() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(SyncFixture.fixture.utf8))
        let all = SidebarRows.make(desktop, settings: [:])
        XCTAssertEqual(all.map { $0.kind == .separator ? "—" : $0.label }, ["Artifacts", "Bots", "Happy", "Delegated task", "Tasks", "Last created", "First created", "Projects", "App", "Root chat", "Feature"])
        XCTAssertEqual(all.map(\.id).count, Set(all.map(\.id)).count)
        XCTAssertEqual(all.first { $0.label == "Delegated task" }?.depth, 1)
        // The task the person isn't in isn't listed, but search finds it, and it opens its conversation.
        XCTAssertEqual(SidebarRows.unjoinedTasks(desktop).map { [$0.label, $0.agentId ?? "", $0.targetKind ?? ""] }, [["Not joined", "unjoined-agent", "task"]])
        let settings: [String: JSONValue] = [DesktopSettingKeys.projectsVisibility: .object(["projectsHidden": .bool(true)]), "happy-desktop.bot.happy": .object(["hidden": .bool(true)])]
        let hidden = SidebarRows.make(desktop, settings: settings)
        XCTAssertEqual(hidden.map { $0.kind == .separator ? "—" : $0.label }, ["Artifacts", "Bots", "Tasks", "Last created", "First created"])
    }

    /// `sidebar.hideSubtasks`: home lists subtasks unless it is exactly `true`.
    func testSubtasksShowUnlessExplicitlyHidden() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(SyncFixture.fixture.utf8))
        func shows(_ settings: [String: JSONValue]) -> Bool { SidebarRows.make(desktop, settings: settings).contains { $0.label == "Delegated task" } }
        XCTAssertTrue(shows([:]))
        for value: JSONValue in [.null, .bool(false), .string("true"), .number(1), .object([:])] {
            XCTAssertTrue(shows([DesktopSettingKeys.hideSubtasks: value]), "\(value)")
        }
        XCTAssertFalse(shows([DesktopSettingKeys.hideSubtasks: .bool(true)]))
    }

    func testTheHideSubtasksSwitchStoresTrue() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        let shown = try await wait(engine) { $0.live && $0.loaded }
        XCTAssertTrue(shown.rows.contains { $0.label == "Delegated task" })
        await engine.pause()
        await transport.configure(online: false)
        try await engine.setSubtasksHidden(true)
        var settings = await engine.userSettings()
        XCTAssertEqual(settings[DesktopSettingKeys.hideSubtasks], .bool(true))
        _ = try await wait(engine) { !$0.rows.contains { $0.label == "Delegated task" } }
        try await engine.setSubtasksHidden(false)
        settings = await engine.userSettings()
        XCTAssertEqual(settings[DesktopSettingKeys.hideSubtasks], .bool(false))
        _ = try await wait(engine) { $0.rows.contains { $0.label == "Delegated task" } }
        await engine.stop()
    }

    /// Hidden subtasks never show for a moment: not as the first list comes,
    /// nor from what is kept on a start with no network.
    func testHiddenSubtasksNeverShowWhileHomeLoads() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let transport = SyncFixture()
        await transport.keepSetting(DesktopSettingKeys.hideSubtasks, .bool(true))
        await transport.report(.object(["feed": .bool(true), "hideSubtasksSetting": .bool(true)]))
        for online in [true, false] {
            await transport.configure(online: online)
            let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
            let snapshots = await engine.snapshots()
            let drawn = Task {
                var drawn: [[String]] = []
                for await snapshot in snapshots where snapshot.loaded { drawn.append(snapshot.rows.map(\.label)) }
                return drawn
            }
            await engine.start()
            _ = try await wait(engine) { $0.loaded && $0.live == online }
            try await Task.sleep(for: .milliseconds(100))
            await engine.stop()
            drawn.cancel()
            let lists = await drawn.value
            XCTAssertFalse(lists.isEmpty)
            XCTAssertTrue(lists.allSatisfy { $0.contains("Happy") && !$0.contains("Delegated task") }, "online: \(online), \(lists)")
        }
    }

    func testOfflineCacheAndSettingsSurviveAccountRelaunchThenReplay() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded }
        await engine.pause()
        await transport.configure(online: false)
        try await engine.setProjectsHidden(true)
        let optimistic = try await wait(engine) { DesktopSettingKeys.projectsHidden($0.settings) }
        XCTAssertFalse(optimistic.rows.contains { $0.targetKind == "project" })
        await engine.stop()

        let reopened = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
        await reopened.start()
        let offline = try await wait(reopened) { $0.loaded }
        XCTAssertFalse(offline.live)
        XCTAssertTrue(DesktopSettingKeys.projectsHidden(offline.settings))
        XCTAssertTrue(offline.rows.contains { $0.label == "Last created" })
        await reopened.pause()
        await transport.configure(online: true)
        await reopened.start()
        _ = try await wait(reopened) { $0.live }
        for _ in 0..<100 where await transport.writeCount() == 0 { try await Task.sleep(for: .milliseconds(10)) }
        let writes = await transport.savedWrites()
        XCTAssertEqual(writes.count, 1)
        XCTAssertNotNil(writes.first?["mutationId"]?.stringValue)
        XCTAssertNotNil(writes.first?["updatedAt"]?.numberValue)
        // A relaunch opens the stream from now, home read beside it: no replay.
        let headers = await transport.streamHeaders
        XCTAssertTrue(headers.allSatisfy { $0["Last-Event-ID"] == nil })
        await reopened.stop()
    }

    /// A session started is what the next one starts on: kept at once in
    /// the person's settings, offline too, under desktop's keys. On Default
    /// Model only the account and the model's memory move.
    func testAStartedSessionIsKeptInThePersonsSettings() async throws {
        typealias Key = ModelPreferences.Key
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded }
        await engine.pause()
        await transport.configure(online: false)
        let started = AgentWire.Mode(providerId: "codex", modelId: "openai/sol", effort: "high", serviceTier: "priority", permissionMode: "auto")
        try await engine.sessionStarted(started)
        var settings = await engine.userSettings()
        XCTAssertEqual(settings[Key.defaultModel], .object(["modelId": .string("openai/sol")]))
        XCTAssertEqual(settings[Key.effort], .string("high"))
        XCTAssertEqual(settings[Key.provider], .string("codex"))
        XCTAssertEqual(ModelPreferences(settings).memory, [.init(providerId: "codex", modelId: "openai/sol", effort: "high", serviceTier: "priority")])
        XCTAssertNil(settings[Key.start])

        try await engine.updateModelPreferences { $0.start = .defaultModel }
        try await engine.sessionStarted(AgentWire.Mode(providerId: "claude", modelId: "anthropic/opus-5", effort: "max", serviceTier: nil, permissionMode: "auto"))
        settings = await engine.userSettings()
        XCTAssertEqual(settings[Key.start], .string("default"))
        XCTAssertEqual(settings[Key.defaultModel], .object(["modelId": .string("openai/sol")]), "Default Model moved the default")
        XCTAssertEqual(settings[Key.effort], .string("high"))
        XCTAssertEqual(settings[Key.provider], .string("claude"))
        XCTAssertEqual(ModelPreferences(settings).memory.map(\.modelId), ["openai/sol", "anthropic/opus-5"])
        let snapshot = try await wait(engine) { $0.settings[Key.provider] == .string("claude") }
        XCTAssertEqual(snapshot.settings[Key.start], .string("default"))
        await engine.stop()
    }

    func testRemoteSettingChangesHomeAndAStaleOfflineEditAdoptsServerWinner() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live }
        await transport.setProjectsHidden(true)
        let remote = try await wait(engine) { DesktopSettingKeys.projectsHidden($0.settings) }
        XCTAssertFalse(remote.rows.contains { $0.label == "App" })
        await engine.pause()
        try await engine.setProjectsHidden(false)
        await transport.setProjectsHidden(true, stamp: Date().timeIntervalSince1970 * 1000 + 1000)
        await engine.start()
        _ = try await wait(engine) { $0.live && DesktopSettingKeys.projectsHidden($0.settings) }
        await engine.stop()
    }

    /// A chat opened offline is read at once; a task archived offline is
    /// gone at once. Both stay so through a kill and an offline relaunch,
    /// whatever the cached bootstrap says, and go to the computer once it
    /// is reachable, each once.
    func testPendingReadAndArchiveSurviveARelaunchOfflineThenFlush() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let transport = SyncFixture()
        await transport.setUnread(task: "last", true)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
        await engine.start()
        let first = try await wait(engine) { $0.live && $0.loaded }
        XCTAssertEqual(first.rows.first { $0.label == "Last created" }?.unread, true)
        await engine.pause()
        await transport.configure(online: false)

        await engine.markRead("last-agent")
        let read = try await wait(engine) { $0.rows.first { $0.label == "Last created" }?.unread == false }
        XCTAssertFalse(read.live)
        await engine.archive(kind: "task", id: "first")
        _ = try await wait(engine) { !$0.rows.contains { $0.label == "First created" } }
        await engine.stop()

        // Killed and opened again, still offline: as the person left it.
        let reopened = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: directory, rereadInterval: .zero)
        await reopened.start()
        let offline = try await wait(reopened) { $0.loaded }
        XCTAssertFalse(offline.live)
        XCTAssertEqual(offline.rows.first { $0.label == "Last created" }?.unread, false, "the dot came back from the cache")
        XCTAssertFalse(offline.rows.contains { $0.label == "First created" }, "the archived task came back from the cache")
        let pending = await reopened.intents.pending().map(\.kind)
        XCTAssertEqual(pending, [.read, .archive])
        let heardOffline = await transport.heardActs()
        XCTAssertEqual(heardOffline, [])

        await reopened.pause()
        await transport.configure(online: true)
        await reopened.start()
        _ = try await wait(reopened) { $0.live }
        for _ in 0..<200 where await !reopened.intents.pending().isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        let heard = await transport.heardActs()
        XCTAssertEqual(heard, ["read:last-agent", "archive:first"])
        await reopened.stop()
    }

    /// The computer still says unread (a bootstrap read before it heard):
    /// the dot stays off while the read waits.
    func testAStaleReadDoesNotBringTheDotBack() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded }
        await engine.pause()
        await engine.markRead("last-agent")
        await transport.setUnread(task: "last", true)
        await transport.configure(online: true)
        // A read of the computer that predates the read: offline delivery
        // is held so only the stale bootstrap lands.
        await engine.intents.setDeliver { _ in throw URLError(.notConnectedToInternet) }
        await engine.start()
        let stale = try await wait(engine) { $0.live && $0.loaded }
        XCTAssertEqual(stale.rows.first { $0.label == "Last created" }?.unread, false)
        await engine.stop()
    }

    /// Opening a Surface the person isn't in joins it, as desktop's
    /// opening does (de78af49); one already in their list, or one home
    /// doesn't know, sends nothing. A document is never a row of its own.
    func testOpeningASurfaceThePersonIsntInJoinsIt() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded }
        await engine.join(surfaceId: "doc")
        await engine.join(surfaceId: "missing")
        await engine.join(surfaceId: "other")
        for _ in 0..<300 where await transport.heardActs().isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        let heard = await transport.heardActs()
        XCTAssertEqual(heard, ["join:other"])
        let home = try await wait(engine) { $0.live && $0.loaded }
        XCTAssertFalse(home.allRows.contains { $0.targetKind == "surface" })
        await engine.stop()
    }

    /// A refused archive rolls back: the row is back, and the list says why.
    func testARefusedArchiveRollsBackWithANotice() async throws {
        let transport = SyncFixture()
        await transport.refuseArchives()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded }
        let kept = await engine.archive(kind: "task", id: "first")
        let intent = try XCTUnwrap(kept)
        let taken = await engine.intents.outcome(intent.id)
        XCTAssertFalse(taken)
        let back = try await wait(engine) { $0.notice != nil }
        XCTAssertEqual(back.notice, "Only its owner may archive it.")
        XCTAssertTrue(back.rows.contains { $0.label == "First created" })
        await engine.stop()
    }

    /// Home is the classic sidebar, whatever the computer holds of the
    /// retired Stem Cells experiment: the spaces sidebar is never read.
    func testStemCellsSettingLeavesHomeClassic() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        let classic = try await wait(engine) { $0.live && $0.loaded && !$0.syncing }
        await transport.turnOnStemCells()
        let after = try await wait(engine) { $0.settings["happy-desktop.experiments.stemCells"] == .bool(true) && !$0.syncing }
        XCTAssertEqual(after.rows, classic.rows)
        try await Task.sleep(for: .milliseconds(100))
        let requested = await transport.requestedPaths()
        XCTAssertFalse(requested.contains("/v0/spaces/sidebar?widgets=true"))
        await engine.stop()
    }

    /// A fresh stream (away past `resumeWindow`) paused before its read
    /// lands, then woken within the window: the wake asks for what came
    /// after the last event (`Last-Event-ID`) only when the stream came from
    /// the process an earlier read verified. Another process, or one that
    /// names none, opens from now and reads.
    private func wakeAfterAnUnreadStream(daemon first: String?, then second: String?) async throws -> String? {
        let transport = SyncFixture()
        await transport.setDaemon(first)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, resumeWindow: .milliseconds(400), rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await engine.pause()
        try await Task.sleep(for: .milliseconds(500))
        await transport.setDaemon(second)
        await transport.holdNextBootstrap()
        await engine.start()
        _ = try await wait(engine) { $0.live }
        try await eventually { await transport.isHolding() }
        // The read lands only after the pause has let go of it.
        let release = Task { try await Task.sleep(for: .milliseconds(100)); await transport.release() }
        await engine.pause()
        try await release.value
        let opened = await transport.streamsOpened()
        await engine.start()
        try await eventually { await transport.streamsOpened() > opened }
        let cursor = await transport.lastStreamCursor()
        await engine.stop()
        return cursor
    }

    func testAWakeAfterAnUnreadStreamFromTheSameProcessPicksUp() async throws {
        let cursor = try await wakeAfterAnUnreadStream(daemon: "d1", then: "d1")
        XCTAssertEqual(cursor, "cursor-1")
    }

    func testAWakeAfterAnUnreadStreamFromAnotherProcessOpensFromNow() async throws {
        let cursor = try await wakeAfterAnUnreadStream(daemon: "d1", then: "d2")
        XCTAssertNil(cursor)
    }

    func testAProcessThatNamesNoneNeverPicksUp() async throws {
        let cursor = try await wakeAfterAnUnreadStream(daemon: nil, then: nil)
        XCTAssertNil(cursor)
    }

    // MARK: Task events laid over home

    private static let newTask: JSONValue = .object(["type": .string("task.created"), "payload": .object(["task": .object([
        "id": .string("new"), "name": .string("Fresh task"), "status": .string("active"), "ownerUserId": .null,
        "agent": .object(["id": .string("new-agent"), "workspaceId": .string("new-work"), "status": .string("idle")]),
    ])])])
    private static let joinedNew: JSONValue = .object(["type": .string("task.joined"), "payload": .object(["membership": .object([
        "taskId": .string("new"), "orderKey": .string("0"), "userId": .null,
    ])])])
    private func taskLabels(_ snapshot: HomeSnapshot) -> [String] { snapshot.rows.filter { $0.targetKind == "task" }.map(\.label) }

    /// A task made on the computer is on home from its own events, first in
    /// the person's list, with no bootstrap read: reading the whole of it
    /// again took ten seconds on a poor network.
    func testANewTaskIsOnHomeFromItsEventsWithoutARead() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await transport.emit(id: "e2", Self.newTask)
        await transport.emit(id: "e3", Self.joinedNew)
        let shown = try await wait(engine) { $0.rows.contains { $0.label == "Fresh task" } }
        XCTAssertEqual(taskLabels(shown), ["Fresh task", "Last created", "First created"])
        XCTAssertEqual(shown.rows.first { $0.label == "Fresh task" }?.canArchive, true, "a standalone computer's person may archive it")
        try await Task.sleep(for: .milliseconds(100))
        let after = await transport.bootstrapReads()
        XCTAssertEqual(after, reads)
        await engine.stop()
    }

    /// The membership coming before the task it names: the row comes with the task.
    func testAJoinBeforeItsTaskStillShowsTheTask() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await transport.emit(id: "e2", Self.joinedNew)
        await transport.emit(id: "e3", Self.newTask)
        let shown = try await wait(engine) { $0.rows.contains { $0.label == "Fresh task" } }
        XCTAssertEqual(taskLabels(shown), ["Fresh task", "Last created", "First created"])
        let after = await transport.bootstrapReads()
        XCTAssertEqual(after, reads)
        await engine.stop()
    }

    /// A read on its way when the task's events come began before them and
    /// has none of it: the task stays on home when it lands.
    func testAReadBegunBeforeANewTaskKeepsItWhenItLands() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await transport.holdNextBootstrap()
        await transport.renameProject(withNewsDuringReads: 0)
        try await eventually { await transport.isHolding() }
        await transport.emit(id: "e2", Self.newTask)
        await transport.emit(id: "e3", Self.joinedNew)
        _ = try await wait(engine) { $0.rows.contains { $0.label == "Fresh task" } }
        await transport.release()
        let landed = try await wait(engine) { $0.rows.contains { $0.label == "Renamed while busy" } }
        XCTAssertEqual(taskLabels(landed), ["Fresh task", "Last created", "First created"])
        await engine.stop()
    }

    /// Leaving a task takes its row away at once, and reads nothing.
    func testLeavingATaskTakesItsRowAway() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await transport.emit(id: "e2", .object(["type": .string("task.left"), "payload": .object(["membership": .object(["taskId": .string("first"), "orderKey": .string("b")])])]))
        let left = try await wait(engine) { !$0.rows.contains { $0.label == "First created" } }
        XCTAssertEqual(taskLabels(left), ["Last created"])
        let after = await transport.bootstrapReads()
        XCTAssertEqual(after, reads)
        await engine.stop()
    }

    /// A task renamed, and one deleted for good, change home from their
    /// events, as a new one does, and read nothing.
    func testARenamedAndARemovedTaskChangeHomeWithoutARead() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await transport.emit(id: "e2", .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("last"), "previousVersion": .string("v1"), "version": .string("v2"), "changes": .object(["name": .string("Renamed")]),
        ])]))
        _ = try await wait(engine) { $0.rows.contains { $0.label == "Renamed" } }
        await transport.emit(id: "e3", .object(["type": .string("task.removed"), "payload": .object(["taskId": .string("first"), "previousVersion": .string("v1")])]))
        let removed = try await wait(engine) { !$0.rows.contains { $0.label == "First created" } }
        XCTAssertEqual(taskLabels(removed), ["Renamed"])
        try await Task.sleep(for: .milliseconds(100))
        let after = await transport.bootstrapReads()
        XCTAssertEqual(after, reads)
        await engine.stop()
    }

    /// What can't be laid over home is read: a task change beyond its own
    /// fields, and an agent made in a project, whose place the event doesn't
    /// carry. A task's own agent, which comes whole with its task, reads nothing.
    func testWhatCantBeLaidOverHomeIsRead() async throws {
        let transport = SyncFixture()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        let reads = await transport.bootstrapReads()
        await transport.emit(id: "e2", .object(["type": .string("agent.created"), "payload": .object(["agent": .object(["id": .string("first-agent"), "workspaceId": .string("one")])])]))
        try await Task.sleep(for: .milliseconds(100))
        let owned = await transport.bootstrapReads()
        XCTAssertEqual(owned, reads)
        await transport.emit(id: "e3", .object(["type": .string("task.updated"), "payload": .object(["taskId": .string("first"), "changes": .object(["compute": .object([:])])])]))
        try await eventually { await transport.bootstrapReads() > owned }
        let changed = await transport.bootstrapReads()
        await transport.emit(id: "e4", .object(["type": .string("agent.created"), "payload": .object(["agent": .object(["id": .string("session"), "workspaceId": .string("p")])])]))
        try await eventually { await transport.bootstrapReads() > changed }
        await engine.stop()
    }
}

extension SyncEngineTests {
    /// The person wrote in a chat (here or elsewhere): the stream's
    /// `push.notification.cleared` reaches the client's clears, for the
    /// app to take that chat's notifications away.
    func testTheStreamsNotificationClearReachesTheClient() async throws {
        let transport = SyncFixture()
        let client = AgentClient(transport: transport, token: "test")
        let heard = CloudPushClearTests.Heard()
        client.pushClears.listen { agent, ids in heard.add(agent, ids) }
        let engine = SyncEngine(client: client, directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && !$0.syncing }
        await transport.emit(.object(["type": .string("push.notification.cleared"),
                                      "payload": .object(["agentId": .string("chat"), "notificationIds": .array([.string("n-1")])])]))
        for _ in 0..<100 where heard.all.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(heard.all, [CloudPushClearTests.Heard.Clear(agent: "chat", ids: ["n-1"])])
        await engine.stop()
    }
}
