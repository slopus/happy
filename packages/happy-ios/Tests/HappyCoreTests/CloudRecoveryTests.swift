import Foundation
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

/// Exercise the signed-in Cloud transport, real engine and account database.
/// Faults are per route so a healthy stream can coexist with a bad read.
private actor CloudComputer: AgentTransport {
    var offline = false
    var allowHello = false
    var drafts = false
    var owner = "person"
    var historyDown = false
    var refuseCreation = false
    var creations: [JSONValue] = []
    var sends: [String] = []
    var targets: [String] = []
    var completed: [String] = []
    var reads = 0
    var desktopReads = 0
    var desktopDown = false
    var cursors: [String?] = []
    var gap = false
    var wrongCursor = false
    func mismatch() { wrongCursor = true }
    func loseCursor() { gap = true }
    var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    var responses: [String: [Int]] = [:]
    var active = 0
    var peak = 0

    func drop(hello: Bool = false) { offline = true; allowHello = hello; close() }
    func restore() { offline = false }
    func setDesktopDown(_ value: Bool) { desktopDown = value }
    func setDrafts(_ value: Bool) { drafts = value }
    func setOwner(_ value: String) { owner = value }
    func setHistoryDown(_ value: Bool) { historyDown = value }
    func setRefuseCreation(_ value: Bool) { refuseCreation = value }
    func respond(_ id: String, _ statuses: [Int]) { responses[id] = statuses }
    func emit(_ frame: String) { streams.forEach { $0.yield(Data(frame.utf8)) } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let json = try? JSONDecoder().decode(JSONValue.self, from: body ?? Data())
        if path == "/v0/tasks", let json { creations.append(json) }
        if offline { throw URLError(.timedOut) }
        var answer = "{}"
        if path == "/v0/bootstrap/desktop" {
            desktopReads += 1
            if desktopDown { throw URLError(.timedOut) }
            answer = #"{"health":{"capabilities":{"taskDrafts":\#(drafts)}},"cursor":"c1","profile":{"userId":"\#(owner)"},"userSettings":[],"projects":[],"workspaces":[]}"#
        } else if path == "/v0/tasks", let id = json?["agentId"]?.stringValue {
            if refuseCreation { return .init(status: 409) }
            answer = #"{"task":{"agent":{"id":"\#(id)"}}}"#
        } else if path.hasSuffix("/send"), let id = json?["id"]?.stringValue {
            sends.append(id)
            targets.append(String(path.split(separator: "/")[2]))
            active += 1; peak = max(peak, active)
            defer { active -= 1 }
            if var statuses = responses[id], !statuses.isEmpty {
                let status = statuses.removeFirst()
                responses[id] = statuses
                if status == -1 { try await Task.sleep(for: .seconds(60)) }
                if status == 0 { throw URLError(.networkConnectionLost) }
                if status == 403 {
                    return .init(status: 403, headers: ["content-type": "application/json"], body: Data(#"{"error":"Forbidden","code":"forbidden"}"#.utf8))
                }
                return .init(status: status, headers: ["Retry-After": "2"])
            }
            completed.append(id)
        } else if path.hasPrefix("/v0/agents/"), path.contains("/messages") {
            reads += 1
            if historyDown { throw URLError(.timedOut) }
            answer = #"{"cursor":"c1","hasMore":false,"runs":[]}"#
        } else if path.hasPrefix("/v0/agents/"), path.hasSuffix("/bootstrap") {
            let id = path.split(separator: "/")[2]
            answer = #"{"agent":{"id":"\#(id)","workspaceId":"p","status":"idle"},"pending":[],"cursor":"c1"}"#
        } else { return .init(status: 404) }
        return .init(status: 200, body: Data(answer.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        guard !offline || allowHello else { throw URLError(.timedOut) }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        cursors.append(headers["Last-Event-ID"])
        streams.append(continuation)
        // Cluster shares one journal across pods. Each stream gets a new ID
        // and no daemonId, even after successful replay on another pod.
        let after = headers["Last-Event-ID"]
        let resumed = after != nil && !gap
        let hello = #"{"cursor":"\#(wrongCursor ? "c2" : (after ?? "c1"))","resumed":\#(resumed),"gap":\#(gap),"streamId":"s\#(cursors.count)","draining":false}"#
        continuation.yield(Data("event: hello\ndata: \(hello)\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func close() { streams.forEach { $0.finish() }; streams.removeAll() }
}

final class CloudRecoveryTests: XCTestCase {
    private let mode = AgentWire.Mode(providerId: "codex", modelId: "model", effort: "medium", serviceTier: nil, permissionMode: "default")

    private func folder() -> URL {
        let url = TestScratch.directory.appendingPathComponent("cloud-recovery-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func makeEngine(_ computer: CloudComputer, _ directory: URL, connectionID: String? = nil, liveness: AgentClient.EventLiveness = .cloud, resumeWindow: Duration = .seconds(30)) -> SyncEngine {
        let auth = ServerAuthorization(grant: OAuthGrant(clientId: "ios"), access: OAuthAccess(token: "fake", expiresAt: nil)) { _ in }
        let signed = SignedInTransport(base: computer, authorization: auth, cloud: true) { _ in throw URLError(.badServerResponse) }
        let credentials = AgentConnectionCredentials(address: "", port: 0, deviceID: "", deviceToken: "", publicUrl: HappyCloud.server(named: "fixture"))
        let wrapped = AgentEndpointTransport(endpoint: AgentEndpoint(credentials) { _ in }, metrics: ConnectionMetrics()) { _ in signed }
        let client = AgentClient(transport: wrapped, token: "", signsIn: true, eventLiveness: liveness)
        return SyncEngine(client: client, directory: directory, cloud: true, connectionID: connectionID, resumeWindow: resumeWindow, rereadInterval: .zero)
    }

    private func eventually(_ description: String, file: StaticString = #filePath, line: UInt = #line, _ check: @Sendable () async throws -> Bool) async throws {
        for _ in 0..<250 {
            if try await check() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail(description, file: file, line: line)
    }

    private func open(_ engine: SyncEngine, task: NewTask? = nil) async -> Conversation {
        let chat = Conversation(client: engine.client, store: engine.spaces, agentId: task?.agentId ?? "s", newTask: task, mode: mode, persistence: engine)
        await chat.start()
        await chat.setVisible(true)
        return chat
    }

    private func send(_ id: String, _ agent: String, to engine: SyncEngine) async throws {
        try await engine.enqueueMessage(.init(id: id, agentID: agent, text: "message", pictures: [], mode: mode))
    }

    func testFirstSendDuringFailedBootstrapSurvivesRestartWithAndWithoutDraft() async throws {
        for drafts in [false, true] {
            let directory = folder(), computer = CloudComputer()
            await computer.setDrafts(drafts)
            let engine = makeEngine(computer, directory)
            await engine.start()
            try await eventually("initial sync") { await engine.deliveryAllowed }
            await computer.drop(hello: true)
            try await eventually("dropped link") { !(await engine.deliveryAllowed) }
            let task = await engine.spaces.newTask()
            XCTAssertEqual(task.isDraft, drafts)
            let chat = await open(engine, task: task)
            let accepted = await chat.send(id: "first", text: "hello")
            XCTAssertTrue(accepted)
            let queued = try await engine.queuedMessages(for: task.agentId)
            let creation = try XCTUnwrap(queued.first?.creation)
            XCTAssertEqual(creation.identity, task.identity)
            XCTAssertEqual(creation.draft, drafts)
            await chat.stop()
            await engine.stop()
            await computer.restore()
            let restarted = makeEngine(computer, directory)
            await restarted.start()
            try await eventually("delivered without opening chat") { await computer.completed == ["first"] }
            let creations = await computer.creations, targets = await computer.targets
            XCTAssertFalse(creations.isEmpty)
            XCTAssertTrue(creations.allSatisfy { $0["mutationId"] == .string(creation.mutationId) && $0["id"] == .string(task.identity.taskId) })
            XCTAssertEqual(targets, [task.agentId])
            await restarted.stop()
        }
    }

    func testFailureBeforeCreationCanRetryTheSameRequest() async throws {
        let computer = CloudComputer(), directory = folder()
        let engine = makeEngine(computer, directory)
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        await computer.setRefuseCreation(true)
        let task = await engine.spaces.newTask()
        let chat = await open(engine, task: task)
        let accepted = await chat.send(id: "first", text: "hello")
        XCTAssertTrue(accepted)
        try await eventually("failed creation") { try await engine.queuedMessages(for: task.agentId).first?.failure != nil }
        await computer.setRefuseCreation(false)
        try await engine.retryMessage("first")
        try await eventually("retried") { await computer.completed == ["first"] }
        let creations = await computer.creations
        XCTAssertEqual(creations.count, 2)
        XCTAssertEqual(creations.first, creations.last)
        await chat.stop()
        await engine.stop()
    }

    func testUnpreparedPhotoIsNotAcceptedAndNeverSendsItsCaptionAlone() async throws {
        let computer = CloudComputer(), directory = folder()
        let engine = makeEngine(computer, directory)
        let chat = await open(engine)
        let accepted = await chat.send(id: "photo", text: "caption", previews: [.init(id: "asset", thumbnail: directory)])
        XCTAssertFalse(accepted)
        let queued = try await engine.queuedMessages(for: "s")
        XCTAssertTrue(queued.isEmpty)
        await chat.stop()
        await engine.stop()
    }

    func testSlowChatDoesNotBlockAnotherAndOnlyMatchingEchoUnblocksNext() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder())
        await computer.respond("slow", [-1])
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        try await send("slow", "s", to: engine)
        try await send("later", "s", to: engine)
        try await send("fast", "t", to: engine)
        try await eventually("other chat sent") { await computer.completed == ["fast"] }
        await engine.confirmMessage("slow", for: "t")
        let held = try await engine.queuedMessages(for: "s").map(\.id)
        XCTAssertEqual(held, ["slow", "later"])
        await computer.emit("id: c2\nevent: event\ndata: {\"type\":\"message.created\",\"payload\":{\"agentId\":\"s\",\"message\":{\"id\":\"slow\",\"role\":\"user\"}}}\n\n")
        try await eventually("matching echo") { await computer.completed == ["fast", "later"] }
        await engine.stop()
    }

    func testTransientResponsesRespectRetryAfterAndOrderAcrossRestart() async throws {
        let computer = CloudComputer(), directory = folder()
        let engine = makeEngine(computer, directory)
        await computer.respond("limited", [429])
        await computer.respond("timeout", [408])
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        for id in ["limited", "timeout"] { try await send(id, id, to: engine) }
        try await send("last", "limited", to: engine)
        for id in ["limited", "timeout"] {
            try await eventually("deadline") { try await engine.queuedMessages(for: id).first?.retryAfter != nil }
        }
        await engine.stop()
        let restarted = makeEngine(computer, directory)
        await restarted.start()
        try await send("other", "healthy", to: restarted)
        try await eventually("healthy chat") { await computer.completed == ["other"] }
        try await eventually("retry") { await computer.completed.count == 4 }
        let completed = await computer.completed
        XCTAssertEqual(completed.filter { $0 != "timeout" }, ["other", "limited", "last"])
        await restarted.stop()
    }

    private actor ChatState {
        var value = ChatSnapshot()
        func set(_ snapshot: ChatSnapshot) { value = snapshot }
    }

    private func watch(_ chat: Conversation) -> ChatState {
        let state = ChatState()
        Task { for await snapshot in chat.updates { await state.set(snapshot) } }
        return state
    }

    private static func home(_ engine: SyncEngine) async -> HomeSnapshot {
        var iterator = await engine.snapshots().makeAsyncIterator()
        return await iterator.next() ?? HomeSnapshot()
    }

    func testStaleCheckpointCannotResendAnAcknowledgedMessageEvenIfHistoryIsUnavailable() async throws {
        let computer = CloudComputer(), directory = folder()
        let engine = makeEngine(computer, directory)
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        await computer.respond("accepted", [-1])
        let chat = await open(engine)
        let shown = watch(chat)
        try await eventually("loaded") { await shown.value.synced }
        let accepted = await chat.send(id: "accepted", text: "hello")
        XCTAssertTrue(accepted)
        try await eventually("sent") { await computer.sends == ["accepted"] }
        // Close before confirmation. The disk checkpoint says 'sending'.
        await chat.stop()
        let value = try await engine.keptConversation("conversation:s")
        let checkpoint = try JSONValue.decode(XCTUnwrap(value))
        XCTAssertEqual(checkpoint["outgoing"]?.arrayValue?.first?["accepted"], .bool(false))
        await engine.confirmMessage("accepted", for: "s")
        await engine.stop()

        await computer.setHistoryDown(true)
        let reopened = makeEngine(computer, directory)
        await reopened.start()
        try await eventually("reconnected") { await reopened.deliveryAllowed }
        let restored = await open(reopened)
        let visible = watch(restored)
        try await eventually("cached history and accepted message stay visible") {
            let snapshot = await visible.value
            return snapshot.loaded && !snapshot.synced && snapshot.error != nil && snapshot.items.contains { $0.id == "accepted" && $0.delivery == .pending }
        }
        await computer.setHistoryDown(false)
        try await eventually("history recovered") { await visible.value.synced }
        let sent = await computer.sends, pending = try await reopened.queuedMessages(for: "s")
        XCTAssertEqual(sent, ["accepted"])
        XCTAssertTrue(pending.isEmpty)
        await restored.stop()
        await reopened.stop()
    }

    func testInterruptedChatSendRetriesSameIDAfterNetworkChangeWithoutOpenChat() async throws {
        let computer = CloudComputer(), directory = folder()
        let engine = makeEngine(computer, directory)
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        let chat = await open(engine)
        let shown = watch(chat)
        try await eventually("loaded") { await shown.value.synced }
        await computer.respond("original", [0])
        let accepted = await chat.send(id: "original", text: "hello")
        XCTAssertTrue(accepted)
        try await eventually("interrupted") { await computer.sends == ["original"] }
        await chat.stop()
        await engine.moved()
        try await eventually("retried") { await computer.completed == ["original"] }
        let attempts = await computer.sends
        XCTAssertEqual(attempts, ["original", "original"])
        await engine.stop()
    }

    func testStoppedWrongOwnerAndOtherAccountCannotDeliverStoredSend() async throws {
        let computer = CloudComputer(), directory = folder()
        let engine = makeEngine(computer, directory)
        await engine.start()
        try await eventually("owner verified") { await engine.deliveryAllowed }
        await engine.pause()
        try await send("private", "s", to: engine)
        await engine.stop()
        do { try await send("late", "s", to: engine); XCTFail("accepted after stop") }
        catch is CancellationError {}
        await computer.setOwner("other")
        let other = makeEngine(computer, folder())
        await other.start()
        try await eventually("independent account") { await other.deliveryAllowed }
        let otherQueue = try await other.queuedMessages(for: "s")
        XCTAssertTrue(otherQueue.isEmpty)
        await other.stop()
        let wrong = makeEngine(computer, directory)
        await wrong.start()
        try await eventually("wrong owner refused") { await Self.home(wrong).error != nil }
        let attempts = await computer.sends
        XCTAssertTrue(attempts.isEmpty)
        await wrong.stop()
        await computer.setOwner("person")
        let original = makeEngine(computer, directory)
        await original.start()
        try await eventually("right account recovered") { await computer.completed == ["private"] }
        await original.stop()
    }

    func testDiagnosticProtocolNamesAreClosed() {
        XCTAssertEqual(CloudRecoveryTiming.protocolName("h2"), "h2")
        XCTAssertEqual(CloudRecoveryTiming.protocolName("h3"), "h3")
        XCTAssertEqual(CloudRecoveryTiming.protocolName("http/1.1"), "http/1.1")
        XCTAssertEqual(CloudRecoveryTiming.protocolName(nil), "unknown")
        XCTAssertEqual(CloudRecoveryTiming.protocolName("unexpected server text"), "unknown")
    }

    func testCloudDropResumesAcrossPodsWithoutDownloadingHome() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder())
        await engine.start()
        try await eventually("verified") { await LinkState.home(Self.home(engine)) == .online }
        await computer.close()
        try await eventually("reopened") { await computer.cursors.count >= 2 }
        try await eventually("usable") { await LinkState.home(Self.home(engine)) == .online }
        let cursors = await computer.cursors, reads = await computer.desktopReads
        XCTAssertEqual(cursors, [nil, "c1"])
        XCTAssertEqual(reads, 1, "a verified Cloud replay must not redownload home")
        await engine.stop()
    }

    func testSilentCloudStreamRacesFromCommittedCursorBeforeHardDeadline() async throws {
        let computer = CloudComputer()
        let engine = makeEngine(computer, folder(), liveness: .init(probeAfter: .milliseconds(250), silence: .seconds(10)))
        await engine.start()
        try await eventually("connected") { await LinkState.home(Self.home(engine)) == .online }
        try await eventually("active probe") { await computer.cursors.count > 1 }
        let cursors = await computer.cursors, reads = await computer.desktopReads
        XCTAssertEqual(cursors, [nil, "c1"])
        XCTAssertEqual(reads, 1)
        await engine.stop()
    }

    func testIdleCloudCommentsKeepTheCursorRecentWithoutPublishingEvents() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder(), resumeWindow: .seconds(1))
        await engine.start()
        try await eventually("connected") { await LinkState.home(Self.home(engine)) == .online }
        try await Task.sleep(for: .milliseconds(1100))
        let before = await engine.streamHeard
        await computer.emit(": keep-")
        await computer.emit("alive\n\n")
        // It is noted beside the stream, which must not end before that.
        try await eventually("the comment is heard") { await engine.streamHeard != before }
        await computer.close()
        try await eventually("resumed") { await computer.cursors.count > 1 }
        let cursors = await computer.cursors
        XCTAssertEqual(cursors, [nil, "c1"])
        await engine.stop()
    }

    func testMismatchedCloudCursorCannotConfirmAnOwner() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder())
        await engine.start()
        try await eventually("connected") { await LinkState.home(Self.home(engine)) == .online }
        await engine.pause()
        await computer.mismatch()
        await computer.setOwner("other")
        try await send("private", "s", to: engine)
        await engine.start()
        try await eventually("checked again") { await Self.home(engine).error != nil }
        let sends = await computer.sends
        XCTAssertTrue(sends.isEmpty)
        await engine.stop()
    }

    func testCloudGapRequiresOwnerCheckBeforeQueuedSend() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder())
        await engine.start()
        try await eventually("verified") { await LinkState.home(Self.home(engine)) == .online }
        await engine.pause()
        await computer.loseCursor()
        await computer.setOwner("other")
        try await send("private", "s", to: engine)
        await engine.start()
        try await eventually("owner changed") { await Self.home(engine).error != nil }
        let sends = await computer.sends, reads = await computer.desktopReads
        XCTAssertTrue(sends.isEmpty)
        XCTAssertEqual(reads, 2)
        await engine.stop()
    }

    func testFailedHomeRepairKeepsPriorResumeCursorUntilRecovery() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder())
        await engine.start()
        try await eventually("connected") { await LinkState.home(Self.home(engine)) == .online }
        await computer.setDesktopDown(true)
        await computer.emit("id: c2\nevent: event\ndata: {\"type\":\"agent.created\",\"payload\":{}}\n\n")
        try await eventually("repair failed") { await computer.desktopReads > 1 }
        try await eventually("stale with cached home") {
            let snapshot = await Self.home(engine)
            return snapshot.live && snapshot.loaded && snapshot.syncing
        }
        await computer.close()
        try await eventually("reopened stream") { await computer.cursors.count >= 2 }
        let cursors = await computer.cursors
        XCTAssertEqual(cursors[1], "c1")
        await computer.setDesktopDown(false)
        try await eventually("repaired") { await LinkState.home(Self.home(engine)) == .online }
        await engine.stop()
    }

    func testCloudDeliveryConcurrencyBoundAndCancellation() async throws {
        let computer = CloudComputer(), engine = makeEngine(computer, folder())
        for i in 0..<8 {
            let id = "work\(i)"
            await computer.respond(id, [-1])
            try await send(id, id, to: engine)
        }
        await engine.start()
        try await eventually("four workers") { await computer.active == 4 }
        await engine.stop()
        let active = await computer.active, peak = await computer.peak
        XCTAssertEqual(active, 0)
        XCTAssertEqual(peak, 4)
    }

    func testStreamOpeningAndUploadInactivityAreBounded() async throws {
        let race = EventStreamRace { _ in
            try await Task.sleep(for: .seconds(60))
            throw URLError(.timedOut)
        }
        await race.start(after: nil, openingLimit: .milliseconds(30))
        do { for try await _ in race.stream {}; XCTFail("stream ended without timeout") }
        catch { XCTAssertTrue(error is PairingError) }
        let progress = CloudProgress()
        do {
            try await progress.watch(limit: .milliseconds(30)) { try await Task.sleep(for: .seconds(60)) }
            XCTFail("stalled upload completed")
        } catch let error as URLError { XCTAssertEqual(error.code, .timedOut) }
        let moving = CloudProgress()
        try await moving.watch(limit: .milliseconds(500)) {
            for i in 1...4 { try await Task.sleep(for: .milliseconds(150)); moving.wrote(i) }
        }
    }

    private final class Recorded: @unchecked Sendable {
        private let lock = NSLock()
        private var values: [Happening] = []
        func receive(_ event: Happening) { lock.withLock { values.append(event) } }
        var events: [Happening] { lock.withLock { values } }
        var outcomes: [Happening.CloudDelivery] {
            events.compactMap { if case .cloudDelivery("account", let outcome, _) = $0 { outcome } else { nil } }
        }
    }

    func testDeliveryAnalyticsRespectConsentChangesAndOnlyReportTransitions() async throws {
        let recorded = Recorded()
        Happenings.observe { recorded.receive($0) }
        defer { Happenings.observe(nil) }
        let computer = CloudComputer(), engine = makeEngine(computer, folder(), connectionID: "account")
        try await send("before", "s", to: engine)
        XCTAssertEqual(recorded.outcomes, [.pending])
        Happenings.observe(nil)
        try await send("off", "s", to: engine)
        Happenings.observe { recorded.receive($0) }
        await engine.start()
        try await eventually("resumed") { await computer.completed == ["before", "off"] }
        await computer.respond("retry", [0, 0])
        try await send("retry", "s", to: engine)
        try await eventually("confirmed") { recorded.outcomes.last == .confirmed }
        XCTAssertEqual(recorded.outcomes, [.pending, .pending, .confirmed])
        await engine.stop()
    }

    func testManualRetriesKeepOriginalDurationAndReportEachOutcomeOnce() async throws {
        let recorded = Recorded()
        Happenings.observe { recorded.receive($0) }
        defer { Happenings.observe(nil) }
        let computer = CloudComputer(), engine = makeEngine(computer, folder(), connectionID: "account")
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        await computer.respond("first", [503, 403, 503, 403])
        try await send("first", "s", to: engine)
        for _ in 0..<2 {
            try await eventually("refused") { try await engine.queuedMessages(for: "s").first?.failure != nil }
            try await engine.retryMessage("first")
        }
        try await eventually("confirmed") { recorded.outcomes.last == .confirmed }
        XCTAssertEqual(recorded.outcomes, [.pending, .failed, .confirmed])
        let confirmed = recorded.events.compactMap { event -> Duration? in
            if case .cloudDelivery("account", .confirmed, let elapsed) = event { return elapsed }
            return nil
        }
        // Both one-second backoffs count, even across the manual retries.
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(confirmed.first), .seconds(2))
        await engine.stop()
    }

    func testManualRetryCannotStartMeasurementAfterConsentChangeOrRestart() async throws {
        let recorded = Recorded(), computer = CloudComputer(), directory = folder()
        Happenings.observe { recorded.receive($0) }
        defer { Happenings.observe(nil) }
        let engine = makeEngine(computer, directory, connectionID: "account")
        await engine.start()
        try await eventually("connected") { await engine.deliveryAllowed }
        await computer.respond("earlier", [403])
        try await send("earlier", "s", to: engine)
        try await eventually("refused") { recorded.outcomes == [.failed] }
        Happenings.observe(nil)
        await computer.respond("off", [403])
        try await send("off", "t", to: engine)
        try await eventually("off refused") { try await engine.queuedMessages(for: "t").first?.failure != nil }
        Happenings.observe { recorded.receive($0) }
        try await send("off", "t", to: engine) // Duplicate admission is not a new send.
        try await engine.retryMessage("earlier")
        try await eventually("first delivered") { try await engine.queuedMessages(for: "s").isEmpty }
        await engine.stop()
        let restarted = makeEngine(computer, directory, connectionID: "account")
        await restarted.start()
        try await eventually("connected") { await restarted.deliveryAllowed }
        try await restarted.retryMessage("off")
        try await eventually("second delivered") { try await restarted.queuedMessages(for: "t").isEmpty }
        await restarted.stop()
        XCTAssertEqual(recorded.outcomes, [.failed])
    }

    func testCloudRecoveryReportedOnceAndOnlyAfterUsableResync() async throws {
        let recorded = Recorded()
        Happenings.observe { recorded.receive($0) }
        defer { Happenings.observe(nil) }
        let computer = CloudComputer(), engine = makeEngine(computer, folder(), connectionID: "account")
        await engine.start()
        try await eventually("connected") { await LinkState.home(Self.home(engine)) == .online }
        await computer.loseCursor()
        await computer.setDesktopDown(true)
        await computer.close()
        try await eventually("two refresh failures") { await computer.desktopReads >= 3 }
        XCTAssertEqual(recorded.events.filter { $0 == .cloudSyncFailed("account", .home) }.count, 1)
        XCTAssertFalse(recorded.events.contains { if case .cloudRecovery = $0 { true } else { false } })
        await computer.setDesktopDown(false)
        try await eventually("resynced") { await LinkState.home(Self.home(engine)) == .online }
        XCTAssertEqual(recorded.events.filter { if case .cloudRecovery("account", _) = $0 { true } else { false } }.count, 1)
        await engine.stop()
    }
}
