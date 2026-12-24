import Foundation
import HappyTestSupport
import XCTest
@testable import HappyCore
import HappyWire

/// The three routes as happy-cluster's `docs/client-tools.md` has them,
/// with each call's own state: any result ends an open call, and a call
/// that is over answers 409.
private actor FakeToolServer: ClientToolRoutes {
    enum Failure { case none, dropped, lostAnswer }
    struct Held { var state: String; var call: ClientToolCall; var outcome: ClientToolOutcome? }

    private(set) var registrations: [(stream: String, body: ClientToolRegistration)] = []
    private(set) var heard: [String] = []
    private(set) var held: [String: Held] = [:]
    private var registerStatus: Int?
    private var endOnRunning = false
    private var resultFailures: (Failure, Int) = (.none, 0)
    private var losesRunning = false
    /// Held `running` answers, to put something between the ask and its answer.
    private var holdsRunning = false
    private var runningWaiters: [CheckedContinuation<Void, Never>] = []

    func refuseRegistrations(_ status: Int?) { registerStatus = status }
    func endWhenRunning() { endOnRunning = true }
    func failResults(_ failure: Failure, _ count: Int) { resultFailures = (failure, count) }
    func loseRunning() { losesRunning = true }
    func holdRunning() { holdsRunning = true }
    func releaseRunning() { holdsRunning = false; runningWaiters.forEach { $0.resume() }; runningWaiters = [] }
    var isHoldingRunning: Bool { !runningWaiters.isEmpty }

    /// Routes a call: the frame's data.
    func send(_ call: ClientToolCall, createdAt: Double = Date().timeIntervalSince1970 * 1_000) -> String {
        held[call.id] = Held(state: call.confirm ? "confirming" : "running", call: call)
        return Self.frame(call, createdAt: createdAt)
    }
    func cancel(_ id: String) -> String {
        held[id]?.state = "ended"
        return #"{"callId":"\#(id)","reason":"aborted"}"#
    }
    static func frame(_ call: ClientToolCall, createdAt: Double = Date().timeIntervalSince1970 * 1_000) -> String {
        let json: JSONValue = .object(["call": .object([
            "id": .string(call.id), "agentId": .string(call.agentId), "tool": .string(call.tool), "arguments": call.arguments,
            "confirm": .bool(call.confirm), "attended": .bool(call.attended), "confirmMs": .number(Double(call.confirmTime / .milliseconds(1))), "timeoutMs": .number(Double(call.timeout / .milliseconds(1))), "createdAt": .number(createdAt),
        ])])
        return String(decoding: try! JSONEncoder().encode(json), as: UTF8.self)
    }

    func state(_ id: String) -> String? { held[id]?.state }
    func outcome(_ id: String) -> ClientToolOutcome? { held[id]?.outcome }
    var tools: [[String]] { registrations.map { $0.body.tools.compactMap { $0["name"]?.stringValue } } }

    func registerClientTools(streamId: String, _ registration: ClientToolRegistration) async throws -> [ClientToolCall] {
        registrations.append((streamId, registration))
        if let registerStatus { throw AgentClientError.status(registerStatus, code: nil, message: nil) }
        return held.values.filter { $0.state != "ended" }.map(\.call)
    }

    func reportClientTool(_ callId: String, clientId: String, status: ClientToolStatus) async throws {
        heard.append("\(callId):\(status.rawValue)")
        if losesRunning { throw URLError(.networkConnectionLost) }
        if holdsRunning { await withCheckedContinuation { runningWaiters.append($0) } }
        if endOnRunning { held[callId]?.state = "ended" }
        guard let call = held[callId] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        guard call.state != "ended" || call.outcome != nil else { throw AgentClientError.status(409, code: "call_ended", message: nil) }
        if call.state == "confirming" { held[callId]?.state = "running" }
    }

    func finishClientTool(_ callId: String, clientId: String, outcome: ClientToolOutcome) async throws {
        heard.append("\(callId):\(outcome.word)")
        let failure = take(&resultFailures)
        if failure == .dropped { throw URLError(.networkConnectionLost) }
        guard let call = held[callId] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        if call.state == "ended" {
            if call.outcome == outcome { return }
            throw AgentClientError.status(409, code: "call_ended", message: nil)
        }
        held[callId]?.state = "ended"
        held[callId]?.outcome = outcome
        if failure == .lostAnswer { throw URLError(.networkConnectionLost) }
    }

    private func take(_ failures: inout (Failure, Int)) -> Failure {
        guard failures.1 > 0 else { return .none }
        failures.1 -= 1
        return failures.0
    }
}

private extension ClientToolOutcome {
    var word: String {
        switch self {
        case .completed: "completed"
        case .denied: "denied"
        case .failed: "failed"
        }
    }
}

/// The app's screens: what was done on them, and the prompt the person sees.
@MainActor
private final class FakeScreens: ClientToolHost {
    let prompts = ClientToolPrompts()
    private(set) var done: [String] = []
    var refusal: ClientToolError?

    func confirm(_ prompt: ClientToolPrompt) async -> ClientToolAnswer? { await prompts.ask(prompt) }
    func currentView() throws -> ClientToolView { done.append("view"); return ClientToolView(url: "happy://agents/a1", kind: "conversation", title: "Fix login") }
    func open(link: HappyLink) async throws { if let refusal { throw refusal }; done.append("link") }
    /// Moves begun and not finished until `finish`, or stopped.
    var isSlow = false
    private(set) var stopped = false
    private var finishing: CheckedContinuation<Void, Never>?
    func select(tab: String) async throws {
        done.append("tab:\(tab)")
        guard isSlow else { return }
        await withTaskCancellationHandler { await withCheckedContinuation { finishing = $0 } } onCancel: { Task { @MainActor in self.stopped = true; self.finish() } }
        try Task.checkCancellation()
    }
    func finish() { finishing?.resume(); finishing = nil }
    var showsDrafts = true
    func draft(_ text: String, agentId: String?) async throws -> Bool { done.append("draft:\(agentId ?? "new"):\(text)"); return showsDrafts }
    func open(page: URL) async throws { done.append("page:\(page.absoluteString)") }

    var shown: ClientToolPrompt? { prompts.shown }
    func answer(_ answer: ClientToolAnswer) { if let shown { prompts.answer(shown.callId, answer) } }
}

final class ClientToolsStoreTests: XCTestCase {
    private let suite = "ClientToolsTests.\(UUID().uuidString)"
    private lazy var permissions = ClientToolPermissions(defaults: UserDefaults(suiteName: suite)!)
    private let scope = ClientToolScope(tabs: [.init(id: "home", label: "Home"), .init(id: "inbox", label: "Inbox")])
    private let device = ClientToolDevice(id: "device-1", kind: .phone, name: "iPhone", appVersion: "1.0")

    override func tearDown() { UserDefaults().removePersistentDomain(forName: suite) }

    private func makeStore(_ server: FakeToolServer, connection: String = "server-1", refresh: Duration = .seconds(60), patience: Duration = .seconds(10)) -> ClientToolsStore {
        ClientToolsStore(routes: server, connection: connection, clientId: "client-1", permissions: permissions, refresh: refresh, retry: .milliseconds(10), patience: patience)
    }

    /// A store with screens in front, its tools registered on stream `s1`.
    private func ready(_ server: FakeToolServer, _ screens: FakeScreens, refresh: Duration = .seconds(60), patience: Duration = .seconds(10)) async -> ClientToolsStore {
        let store = makeStore(server, refresh: refresh, patience: patience)
        let device = device
        await store.serve(true)
        await store.attach(screens, scope: scope) { device }
        await store.opened(hello("s1"))
        await eventually("registered") { await server.registrations.count == 1 }
        return store
    }

    private func hello(_ stream: String) -> JSONValue { .object(["streamId": .string(stream), "cursor": .string("c1")]) }

    private func eventually(_ what: String, timeout: TimeInterval = 5, line: UInt = #line, _ check: () async -> Bool) async {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(5))
        }
        XCTFail("never: \(what)", line: line)
    }
    private func pause(_ milliseconds: Int = 80) async { try? await Task.sleep(for: .milliseconds(milliseconds)) }

    private func page(_ id: String, attended: Bool = true) -> ClientToolCall {
        ClientToolCall(id: id, agentId: "a1", tool: "open_web_page", arguments: .object(["url": .string("https://example.com/\(id)")]), confirm: true, attended: attended)
    }
    private func tab(_ id: String, confirm: Bool = false) -> ClientToolCall {
        ClientToolCall(id: id, agentId: "a1", tool: "switch_tab", arguments: .object(["tab": .string("inbox")]), confirm: confirm)
    }

    // MARK: Registering

    func testNothingIsSaidWithoutTheCapabilityScreensAndAStream() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = makeStore(server), device = device
        await store.opened(hello("s1"))
        await store.attach(screens, scope: scope) { device }
        await pause()
        let before = await server.registrations.count
        XCTAssertEqual(before, 0, "the server never said it has client tools")
        // The bootstrap's health lands after the stream's hello.
        await store.serve(true)
        await eventually("registered") { await server.registrations.count == 1 }
        let body = await server.registrations[0].body
        XCTAssertEqual(body.clientId, "client-1")
        XCTAssertEqual(body.deviceId, "device-1")
        XCTAssertEqual(body.deviceKind, "phone")
        XCTAssertTrue(body.active)
        XCTAssertEqual(body.json["platform"], .string("ios"))
        let tools = await server.tools[0]
        XCTAssertEqual(tools, ["get_current_view", "open_link", "switch_tab", "create_draft", "open_web_page"])
    }

    func testItIsSaidAgainAtEachRefreshOnChangesAndOnEveryStream() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens, refresh: .milliseconds(60))
        await eventually("refreshed") { await server.registrations.count >= 3 }
        await store.update(ClientToolScope(tabs: [], writes: false), for: screens)
        await eventually("fewer tools") { await server.tools.last == ["get_current_view", "open_link", "open_web_page"] }
        await store.closed()
        await store.opened(hello("s2"))
        await eventually("the next stream") { await server.registrations.last?.stream == "s2" }
    }

    func testAPhoneAwayRegistersNothingAndComesBackOnTheHeldStreamWithoutAHello() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens, refresh: .milliseconds(60))
        await store.setForeground(false)
        await eventually("emptied") { await server.tools.last == [] }
        let away = await server.registrations.last?.body.active
        XCTAssertEqual(away, false)
        let count = await server.registrations.count
        await pause(150)
        let later = await server.registrations.count
        XCTAssertEqual(later, count, "nothing more is said while away")
        await store.setForeground(true)
        await eventually("back") { await server.tools.last?.count == 5 }
        let stream = await server.registrations.last?.stream
        XCTAssertEqual(stream, "s1")
    }

    func testAServerNoLongerOnScreenOffersNothing() async {
        let server = FakeToolServer(), screens = await FakeScreens(), others = await FakeScreens()
        let store = await ready(server, screens)
        await store.detach(others)
        await pause(30)
        let kept = await server.registrations.count
        XCTAssertEqual(kept, 1, "another server's screens leaving is not news")
        await store.detach(screens)
        await eventually("emptied") { await server.tools.last == [] }
    }

    func testARefusedListWaitsForTheNextTickAChangeOrAStream() async {
        for status in [404, 409, 400, 429] {
            let server = FakeToolServer(), screens = await FakeScreens(), device = device
            await server.refuseRegistrations(status)
            let store = makeStore(server, refresh: .milliseconds(200))
            await store.serve(true)
            await store.attach(screens, scope: scope) { device }
            await store.opened(hello("s1"))
            await eventually("asked") { await server.registrations.count == 1 }
            // The same list again is refused again: nothing until the tick.
            await store.attach(screens, scope: scope) { device }
            await pause(60)
            var count = await server.registrations.count
            XCTAssertEqual(count, 1, "\(status)")
            await eventually("the next tick") { await server.registrations.count == 2 }
            // Another list may be taken: said at once.
            await store.update(ClientToolScope(tabs: []), for: screens)
            await pause(60)
            count = await server.registrations.count
            XCTAssertEqual(count, 3, "\(status)")
            await store.closed()
            await server.refuseRegistrations(nil)
            await store.opened(hello("s2"))
            await pause(60)
            let last = await server.registrations.last?.stream
            XCTAssertEqual(last, "s2", "\(status)")
            await store.stop()
        }
    }

    func testAServerInTroubleIsAskedAgainWithGrowingGaps() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        await server.refuseRegistrations(503)
        let store = makeStore(server), device = device
        await store.serve(true)
        await store.attach(screens, scope: scope) { device }
        await store.opened(hello("s1"))
        // 10, 20, 40, 80, 160 ms…
        await pause(120)
        let count = await server.registrations.count
        XCTAssertTrue((2...5).contains(count), "\(count)")
        await server.refuseRegistrations(nil)
        await eventually("registered") { await server.registrations.count > count }
        await pause(400)
        let settled = await server.registrations.count
        await pause(100)
        let later = await server.registrations.count
        XCTAssertEqual(later, settled)
    }

    func testAPromptWhoseCancelWasMissedGoesOnceTheServerNoLongerListsIt() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await store.closed()
        _ = await server.cancel("c1")
        let still = await screens.shown?.callId
        XCTAssertEqual(still, "c1")
        await store.opened(hello("s2"))
        await eventually("gone") { await screens.shown == nil }
        let done = await screens.done
        XCTAssertEqual(done, [])
    }

    func testADraftSaysWhetherItIsOnScreen() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        for (id, shown) in [("c1", true), ("c2", false)] {
            await MainActor.run { screens.showsDrafts = shown }
            await store.frame("client_tool.call", data: await server.send(ClientToolCall(id: id, agentId: "a1", tool: "create_draft", arguments: .object(["text": .string("Hi")]))))
            await eventually("answered") { await server.outcome(id) != nil }
            let outcome = await server.outcome(id)
            XCTAssertEqual(outcome, .completed(.object(["saved": .bool(true), "shown": .bool(shown), "sent": .bool(false)])))
        }
    }

    // MARK: A call's life

    func testACallThatNeedsNoAnswerIsDoneAtOnceAndOnlyItsResultIsSaid() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await MainActor.run { screens.isSlow = true }
        await store.frame("client_tool.call", data: await server.send(tab("c1")))
        await eventually("begun") { await screens.done == ["tab:inbox"] }
        var heard = await server.heard
        XCTAssertEqual(heard, [], "nothing is said before it is done")
        await screens.finish()
        await eventually("completed") { await server.state("c1") == "ended" }
        heard = await server.heard
        XCTAssertEqual(heard, ["c1:completed"])
        let outcome = await server.outcome("c1")
        XCTAssertEqual(outcome, .completed(.object(["done": .bool(true)])))
    }

    func testTheCurrentViewIsAnswered() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(ClientToolCall(id: "c1", agentId: "a1", tool: "get_current_view")))
        await eventually("completed") { await server.outcome("c1") != nil }
        let outcome = await server.outcome("c1")
        XCTAssertEqual(outcome, .completed(.object(["url": .string("happy://agents/a1"), "kind": .string("conversation"), "title": .string("Fix login")])))
    }

    func testAnAllowedCallIsAskedAboutAndThenRuns() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        let prompt = await screens.shown
        XCTAssertEqual(prompt?.agentId, "a1")
        XCTAssertEqual(prompt?.details, [.address("https://example.com/c1")])
        var heard = await server.heard
        XCTAssertEqual(heard, [], "nothing is said while they decide")
        await screens.answer(.allowOnce)
        await eventually("completed") { await server.outcome("c1")?.word == "completed" }
        await eventually("told they allowed it") { await server.heard.count == 2 }
        heard = await server.heard
        let done = await screens.done
        XCTAssertEqual(Set(heard), ["c1:running", "c1:completed"])
        XCTAssertEqual(done, ["page:https://example.com/c1"])
        XCTAssertEqual(permissions.allowed(on: "server-1"), [])
    }

    func testADeniedCallDoesNothing() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.deny)
        await eventually("denied") { await server.outcome("c1") == .denied }
        let heard = await server.heard, done = await screens.done
        XCTAssertEqual(heard, ["c1:denied"])
        XCTAssertEqual(done, [])
    }

    func testACallCancelledWhilePromptingTakesItsPromptAwayAndNeverActs() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await store.frame("client_tool.cancel", data: await server.cancel("c1"))
        await eventually("gone") { await screens.shown == nil }
        await pause()
        let heard = await server.heard, done = await screens.done
        XCTAssertEqual(heard, [], "nothing is said of it")
        XCTAssertEqual(done, [])
    }

    func testAnAllowedCallIsDoneWithoutWaitingForItsRunning() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await server.holdRunning()
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.allowOnce)
        await eventually("completed") { await server.outcome("c1")?.word == "completed" }
        await eventually("still unanswered") { await server.isHoldingRunning }
        await server.releaseRunning()
        await pause()
        // Taken after the result, it changes nothing: the call listed again is not done again.
        await store.frame("client_tool.call", data: FakeToolServer.frame(page("c1")))
        await pause()
        let done = await screens.done
        XCTAssertEqual(done, ["page:https://example.com/c1"])
    }

    func testACallOverWhenItsRunningIsSaidIsStoppedAsByACancel() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await MainActor.run { screens.isSlow = true }
        await server.endWhenRunning()
        await store.frame("client_tool.call", data: await server.send(tab("c1", confirm: true)))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.allowOnce)
        await eventually("stopped") { await screens.stopped }
        await pause()
        let heard = await server.heard
        XCTAssertEqual(heard, ["c1:running"], "nothing is said of it after")
    }

    func testALostRunningIsNotSaidAgainAndTheResultStands() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await server.loseRunning()
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.allowOnce)
        await eventually("completed") { await server.outcome("c1")?.word == "completed" }
        await pause()
        let heard = await server.heard
        XCTAssertEqual(heard.filter { $0 == "c1:running" }.count, 1)
    }

    func testACancelStopsAnUnfinishedActAndNothingIsSaid() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await MainActor.run { screens.isSlow = true }
        await store.frame("client_tool.call", data: await server.send(tab("c1")))
        await eventually("begun") { await !screens.done.isEmpty }
        await store.frame("client_tool.cancel", data: await server.cancel("c1"))
        await eventually("stopped") { await screens.stopped }
        await pause()
        let heard = await server.heard
        XCTAssertEqual(heard, [])
    }

    func testACancelBeforeItsCallIsRemembered() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        let call = await server.send(tab("c1")), prompt = await server.send(page("c2"))
        await store.frame("client_tool.cancel", data: await server.cancel("c1"))
        await store.frame("client_tool.cancel", data: await server.cancel("c2"))
        await store.frame("client_tool.call", data: call)
        await store.frame("client_tool.call", data: prompt)
        await pause()
        let heard = await server.heard, done = await screens.done, shown = await screens.shown
        XCTAssertEqual(heard, [])
        XCTAssertEqual(done, [])
        XCTAssertNil(shown)
    }

    func testAPromptClosesWhenItsTimeRanOutAndAnActStopsAtItsOwn() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        var asked = page("c1")
        asked.confirmTime = .milliseconds(150)
        await store.frame("client_tool.call", data: await server.send(asked))
        await eventually("asked") { await screens.shown != nil }
        await eventually("closed") { await screens.shown == nil }
        await MainActor.run { screens.isSlow = true }
        var slow = tab("c2")
        slow.timeout = .milliseconds(100)
        await store.frame("client_tool.call", data: await server.send(slow))
        await eventually("begun") { await !screens.done.isEmpty }
        await eventually("stopped") { await screens.stopped }
        // One with no time left is not begun.
        slow.id = "c3"
        slow.timeout = .zero
        await store.frame("client_tool.call", data: await server.send(slow))
        await pause()
        let heard = await server.heard, done = await screens.done
        XCTAssertEqual(heard, [], "the server's own time says so")
        XCTAssertEqual(done, ["tab:inbox"])
    }

    func testTheSameCallTwiceActsOnce() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        let data = await server.send(tab("c1"))
        await store.frame("client_tool.call", data: data)
        await store.frame("client_tool.call", data: data)
        await eventually("completed") { await server.outcome("c1") != nil }
        await store.frame("client_tool.cancel", data: await server.cancel("c1"))
        await store.frame("client_tool.call", data: data)
        await pause()
        let done = await screens.done
        XCTAssertEqual(done, ["tab:inbox"])
    }

    // MARK: Reconnecting

    func testAnOpenCallGoesOnAcrossStreamsAndOneMissedIsTakenUp() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await store.closed()
        // Sent while no stream was open: only the next registration lists it.
        _ = await server.send(tab("c2"))
        await store.opened(hello("s2"))
        await eventually("the missed one is done") { await server.outcome("c2") != nil }
        let shown = await screens.shown?.callId
        XCTAssertEqual(shown, "c1", "the one asked about, listed again, is asked about once")
        await screens.answer(.allowOnce)
        await eventually("completed") { await server.outcome("c1") != nil }
        let heard = await server.heard.filter { $0.hasPrefix("c1") }
        XCTAssertEqual(Set(heard), ["c1:running", "c1:completed"])
    }

    func testAnAnswerThatWasLostIsSentAgainWhenTheCallIsListedAgain() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens, patience: .milliseconds(40))
        await server.failResults(.dropped, 100)
        await store.frame("client_tool.call", data: await server.send(tab("c1")))
        await eventually("answers lost") { await server.heard.filter { $0 == "c1:completed" }.count >= 2 }
        await pause(120)
        let state = await server.state("c1")
        XCTAssertEqual(state, "running", "the server never heard")
        await server.failResults(.none, 0)
        await store.closed()
        await store.opened(hello("s2"))
        await eventually("the same answer again") { await server.outcome("c1") == .completed(.object(["done": .bool(true)])) }
        let done = await screens.done
        XCTAssertEqual(done, ["tab:inbox"], "said again, not done again")
    }

    func testADenialThatWasLostIsSentAgainAndNotAskedAgain() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens, patience: .milliseconds(40))
        await server.failResults(.dropped, 100)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.deny)
        await eventually("answers lost") { await server.heard.contains("c1:denied") }
        await pause(120)
        await server.failResults(.none, 0)
        await store.closed()
        await store.opened(hello("s2"))
        await eventually("denied") { await server.outcome("c1") == .denied }
        let shown = await screens.shown
        XCTAssertNil(shown)
    }

    // MARK: Suspended

    /// Frames read long after the server made their calls, as by an app that slept.
    func testCallsThatWaitedUnreadAreNotDoneButAskedFor() async {
        let server = FakeToolServer(), screens = await FakeScreens(), device = device
        let store = makeStore(server)
        await store.serve(true)
        await store.attach(screens, scope: scope) { device }
        // The server's clock is nothing like the phone's.
        await store.opened(.object(["streamId": .string("s1"), "connectedAt": .number(1_000_000)]))
        await eventually("registered") { await server.registrations.count == 1 }
        await store.frame("client_tool.call", data: await server.send(tab("c1"), createdAt: 1_000_010))
        await eventually("fresh: done") { await screens.done.count == 1 }
        let asked = await server.registrations.count
        XCTAssertEqual(asked, 1)

        // Over by now: the server lists it no more.
        let over = await server.send(tab("c2"), createdAt: 990_000)
        _ = await server.cancel("c2")
        await store.frame("client_tool.call", data: over)
        await eventually("asked for") { await server.registrations.count == 2 }
        await pause()
        var done = await screens.done
        XCTAssertEqual(done, ["tab:inbox"])

        // Open still: done, once, by the list.
        await store.frame("client_tool.call", data: await server.send(tab("c3"), createdAt: 990_000))
        await eventually("listed and done") { await server.outcome("c3") != nil }
        done = await screens.done
        XCTAssertEqual(done, ["tab:inbox", "tab:inbox"])
        let heard = await server.heard
        XCTAssertEqual(heard, ["c1:completed", "c3:completed"])
    }

    /// The hello itself was read late: the calls say what the time is.
    func testTheServersClockIsReadOffItsCallsToo() async {
        let server = FakeToolServer(), screens = await FakeScreens(), device = device
        let store = makeStore(server)
        await store.serve(true)
        await store.attach(screens, scope: scope) { device }
        await store.opened(.object(["streamId": .string("s1"), "connectedAt": .number(1_000_000)]))
        await eventually("registered") { await server.registrations.count == 1 }
        await store.frame("client_tool.call", data: await server.send(tab("c1"), createdAt: 1_020_000))
        await eventually("fresh") { await screens.done.count == 1 }
        let late = await server.send(tab("c2"), createdAt: 1_010_000)
        _ = await server.cancel("c2")
        await store.frame("client_tool.call", data: late)
        await eventually("asked for") { await server.registrations.count == 2 }
        await pause()
        let done = await screens.done
        XCTAssertEqual(done.count, 1)
    }

    func testBackInFrontItAlwaysAsksWhatIsStillOpen() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        // Away and back before the empty list could be said.
        await server.refuseRegistrations(503)
        await store.setForeground(false)
        _ = await server.send(tab("c1"))
        await server.refuseRegistrations(nil)
        await store.setForeground(true)
        await eventually("done") { await server.outcome("c1")?.word == "completed" }
    }

    func testACallListedInAnAnswerThatTookLongHasThatMuchLessTime() {
        var call = tab("c1").after(.seconds(5))
        XCTAssertEqual(call.timeout, .seconds(10))
        call = page("c2").after(.seconds(5))
        XCTAssertEqual(call.confirmTime, .seconds(115))
        XCTAssertEqual(call.timeout, .seconds(15), "the act's time begins when they allow it")
    }

    // MARK: Asking

    func testPromptsComeOneAtATime() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        for id in ["c1", "c2", "c3"] {
            await store.frame("client_tool.call", data: await server.send(page(id)))
            await pause(20)
        }
        var shown = await screens.shown?.callId
        XCTAssertEqual(shown, "c1")
        // One waiting its turn is cancelled: it never shows.
        await store.frame("client_tool.cancel", data: await server.cancel("c2"))
        await pause(30)
        await screens.answer(.deny)
        await eventually("the next") { await screens.shown?.callId == "c3" }
        await screens.answer(.allowOnce)
        await eventually("completed") { await server.outcome("c3") != nil }
        shown = await screens.shown?.callId
        XCTAssertNil(shown)
        let done = await screens.done
        XCTAssertEqual(done, ["page:https://example.com/c3"])
    }

    func testAlwaysAllowCoversOnlyThatServerToolAndAttendedRuns() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.frame("client_tool.call", data: await server.send(page("c1")))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.alwaysAllow)
        await eventually("completed") { await server.outcome("c1") != nil }
        XCTAssertEqual(permissions.allowed(on: "server-1"), ["open_web_page"])
        XCTAssertEqual(permissions.allowed(on: "server-2"), [])

        await store.frame("client_tool.call", data: await server.send(page("c2")))
        await eventually("not asked") { await server.outcome("c2") != nil }
        let heard = await server.heard.filter { $0.hasPrefix("c2") }
        XCTAssertEqual(Set(heard), ["c2:running", "c2:completed"])

        await store.frame("client_tool.call", data: await server.send(page("c3", attended: false)))
        await eventually("an unattended run asks all the same") { await screens.shown?.callId == "c3" }
        await screens.answer(.deny)

        permissions.revoke("open_web_page", on: "server-1")
        await store.frame("client_tool.call", data: await server.send(page("c4")))
        await eventually("asked again once revoked") { await screens.shown?.callId == "c4" }
    }

    func testAlwaysAllowIsNeverKeptFromAnUnattendedRun() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        // An unattended read asks too: `confirm` is the server's word.
        await store.frame("client_tool.call", data: await server.send(ClientToolCall(id: "c1", agentId: "a1", tool: "get_current_view", confirm: true, attended: false)))
        await eventually("asked") { await screens.shown != nil }
        await screens.answer(.alwaysAllow)
        await eventually("completed") { await server.outcome("c1") != nil }
        XCTAssertEqual(permissions.allowed(on: "server-1"), [])
    }

    func testAlwaysAllowAnswersTheOnesWaitingItCovers() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        for (id, attended) in [("c1", true), ("c2", true), ("c3", false)] {
            await store.frame("client_tool.call", data: await server.send(page(id, attended: attended)))
            await pause(20)
        }
        await screens.answer(.alwaysAllow)
        await eventually("both done") { let a = await server.outcome("c1"), b = await server.outcome("c2"); return a != nil && b != nil }
        let shown = await screens.shown?.callId
        XCTAssertEqual(shown, "c3")
    }

    // MARK: What cannot be done

    func testBadArgumentsFailBeforeAnyoneIsAsked() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        let bad: [(String, JSONValue)] = [
            ("open_web_page", .object(["url": .string("http://example.com")])),
            ("open_web_page", .object(["url": .string("https://bank.com@evil.com/")])),
            ("open_web_page", .object([:])),
            ("open_web_page", .object(["url": .string("https://\(HappyCloud.join)/#token")])),
            ("open_link", .object(["url": .string("https://example.com")])),
            ("create_draft", .object(["text": .string("  ")])),
            ("open_window", .object([:])),
        ]
        for (index, (tool, arguments)) in bad.enumerated() {
            let id = "c\(index)"
            await store.frame("client_tool.call", data: await server.send(ClientToolCall(id: id, agentId: "a1", tool: tool, arguments: arguments, confirm: true)))
            await eventually("\(tool) failed") { await server.outcome(id)?.word == "failed" }
        }
        let done = await screens.done, heard = await server.heard
        XCTAssertEqual(done, [])
        XCTAssertFalse(heard.contains { $0.hasSuffix("running") })
    }

    func testAwayOrRefusedByTheScreensItFailsWithTheReason() async {
        let server = FakeToolServer(), screens = await FakeScreens()
        let store = await ready(server, screens)
        await store.setForeground(false)
        await store.frame("client_tool.call", data: await server.send(tab("c1")))
        await eventually("failed") { await server.outcome("c1") == .failed(ClientToolError.away.message) }
        await store.setForeground(true)
        await MainActor.run { screens.refusal = ClientToolError("That link is another server's.") }
        await store.frame("client_tool.call", data: await server.send(ClientToolCall(id: "c2", agentId: "a1", tool: "open_link", arguments: .object(["url": .string("happy://agents/a2")]))))
        await eventually("failed") { await server.outcome("c2") == .failed("That link is another server's.") }
        let done = await screens.done
        XCTAssertEqual(done, [])
    }
}

final class ClientToolRegistryTests: XCTestCase {
    /// The address shown is the one opened, in ASCII.
    func testAWebPagesAddressHidesNothing() throws {
        XCTAssertEqual(try ClientTools.page("https://example.com/a?b=c#d").absoluteString, "https://example.com/a?b=c#d")
        // A Cyrillic "a": in its ASCII form, or not at all.
        if let page = try? ClientTools.page("https://\u{0430}pple.com/") { XCTAssertTrue(page.absoluteString.hasPrefix("https://xn--"), page.absoluteString) }
        for bad in ["http://example.com", "https://a@example.com", "https://a:b@example.com", "https://", "example.com", "https://exa%6Dple.com/", "javascript:alert(1)",
                    "https://\(HappyCloud.join)/#abc", "https://\(HappyCloud.web)/join#abc"] {
            XCTAssertThrowsError(try ClientTools.page(bad), bad)
        }
    }

    func testADraftSavedForAConversationNotReadyIsAddedOnce() async {
        let drafts = Drafts(offline: nil), prefill = ChatPrefill(prefix: "Ship it.", appends: true)
        await drafts.keep("a1", Draft(text: "Mine", updatedAt: 50, synced: true))
        await drafts.append(prefill, toAgent: "a1", at: 10)
        let kept = await drafts.draft("a1")
        XCTAssertEqual(kept?.text, prefill.applied(to: "Mine").text)
        XCTAssertEqual(kept?.updatedAt, 51)
        XCTAssertEqual(kept?.synced, false)
        // The composer, ready at last, finds it there and adds nothing.
        XCTAssertEqual(prefill.applied(to: kept?.text ?? "").text, kept?.text)
    }

    /// The server refuses the whole list for one bad tool.
    func testEveryToolFitsTheContract() throws {
        let scope = ClientToolScope(tabs: ["home", "inbox", "feed", "artifacts", "automations", "plugins", "pipelines", "widgets", "handbook", "memory", "files", "settings"]
            .map { .init(id: $0, label: String(repeating: "Section ", count: 3)) })
        var names = Set<String>(), size = 0
        for tool in ClientTools.offered(scope) {
            let json = tool.json(scope)
            XCTAssertNotNil(tool.name.range(of: "^[a-z][a-z0-9_]{0,63}$", options: .regularExpression))
            XCTAssertTrue(names.insert(tool.name).inserted)
            XCTAssertLessThanOrEqual(json["description"]?.stringValue?.count ?? .max, 1_024, tool.name)
            let schema = try XCTUnwrap(json["inputSchema"])
            XCTAssertEqual(schema["type"], .string("object"))
            let bytes = try schema.encoded()
            XCTAssertLessThanOrEqual(bytes.count, 8 * 1_024)
            let text = String(decoding: bytes, as: UTF8.self)
            for word in ["$ref", "$dynamicRef", "$recursiveRef", "unevaluatedProperties", "unevaluatedItems", "pattern"] { XCTAssertFalse(text.contains(word), "\(tool.name): \(word)") }
            XCTAssertTrue((1_000...120_000).contains(json["timeoutMs"]?.numberValue ?? 0))
            XCTAssertFalse(tool.question().isEmpty)
            XCTAssertFalse(tool.title().isEmpty)
            size += try json.encoded().count
        }
        XCTAssertEqual(names, ["get_current_view", "open_link", "switch_tab", "create_draft", "open_web_page"])
        XCTAssertLessThanOrEqual(size, 64 * 1_024)
        XCTAssertEqual(ClientTools.all.map(\.effect), [.read, .view, .view, .write, .view])
        XCTAssertEqual(ClientTools.all.filter { $0.confirmation == .always }.map(\.name), ["open_web_page"])
    }

    func testTheSectionsAreHomesPlacesInTheDrawersOrder() {
        func row(_ kind: String, _ label: String, depth: Int = 0) -> Row {
            var row = Row(id: kind, nodeId: kind, kind: .space, label: label, mark: .none, targetKind: kind)
            row.depth = depth
            return row
        }
        let rows = [row("files", "Files"), row("bot", "Happy"), row("inbox", "Activity"), row("artifacts", "Nested", depth: 1)]
        XCTAssertEqual(Drawer.sections(rows, home: "Home", settings: "Settings"), [
            .init(id: "home", label: "Home"), .init(id: "inbox", label: "Activity"), .init(id: "files", label: "Files"), .init(id: "settings", label: "Settings"),
        ])
    }

    func testOutcomesKeepToTheirLimits() {
        let long = ClientToolOutcome.failed(String(repeating: "x", count: 5_000)).json(clientId: "c")
        XCTAssertEqual(long["error"]?.stringValue?.count, 1_024)
        let huge = ClientToolOutcome.completed(.string(String(repeating: "x", count: 70_000))).json(clientId: "c")
        XCTAssertEqual(huge["outcome"], .string("failed"))
        XCTAssertNil(huge["result"])
    }

    func testACallMissingItsFlagsIsAskedAbout() throws {
        let call = try XCTUnwrap(ClientToolCall(.object(["id": .string("c1"), "tool": .string("open_link")])))
        XCTAssertTrue(call.confirm)
        XCTAssertFalse(call.attended)
    }
}

/// The engine's side: the real client, stream and frames over a transport of the test's own.
final class ClientToolsEngineTests: XCTestCase {
    private actor Transport: AgentTransport {
        let capable: Bool
        private(set) var asked: [(method: String, path: String, body: JSONValue?)] = []
        private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
        init(capable: Bool) { self.capable = capable }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            asked.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
            if path == "/v0/bootstrap/desktop" {
                return .init(status: 200, body: Data(#"""
                {"cursor":"c1","profile":{"userId":null},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[],
                 "health":{"ready":true,"capabilities":{"clientTools":\#(capable)}}}
                """#.utf8))
            }
            if path.hasPrefix("/v0/client-tools/streams/") { return .init(status: 200, body: Data(#"{"handle":"ios-3f2a","calls":[]}"#.utf8)) }
            if path.hasPrefix("/v0/client-tools/calls/") { return .init(status: 204, body: Data()) }
            return .init(status: 404, body: Data("{}".utf8))
        }
        func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
            let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
            streams.append(continuation)
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"streamId\":\"s\(streams.count)\",\"resumed\":true,\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8))
            return .init(status: 200, body: body)
        }
        func emit(_ event: String, _ data: String) { streams.last?.yield(Data("event: \(event)\ndata: \(data)\n\n".utf8)) }
        func close() { streams.forEach { $0.finish() }; streams = [] }
        var tools: [(method: String, path: String, body: JSONValue?)] { asked.filter { $0.path.hasPrefix("/v0/client-tools/") } }
    }

    private func eventually(_ what: String, line: UInt = #line, _ check: () async -> Bool) async {
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(5))
        }
        XCTFail("never: \(what)", line: line)
    }

    func testACallTravelsFromTheStreamToTheScreensAndBack() async {
        let transport = Transport(capable: true), screens = await FakeScreens()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, connectionID: "server-1", streamHold: { _ in { } })
        await engine.clientTools.attach(screens, scope: ClientToolScope(tabs: [.init(id: "inbox", label: "Inbox")])) { ClientToolDevice(id: "device-1", kind: .phone) }
        await engine.start()
        await eventually("registered") { await transport.tools.count == 1 }
        let registered = await transport.tools[0]
        XCTAssertEqual(registered.method, "PUT")
        XCTAssertEqual(registered.path, "/v0/client-tools/streams/s1")
        let clientId = registered.body?["clientId"]
        XCTAssertEqual(clientId, .string(ClientToolsStore.processClientId))
        XCTAssertEqual(registered.body?["tools"]?.arrayValue?.count, 5)

        await transport.emit("client_tool.call", #"{"call":{"id":"c1","agentId":"a1","tool":"switch_tab","arguments":{"tab":"inbox"},"confirm":false,"attended":true,"confirmMs":120000,"timeoutMs":15000,"createdAt":1}}"#)
        await eventually("answered") { await transport.tools.count == 2 }
        let answered = await transport.tools.dropFirst()
        XCTAssertEqual(answered.map(\.path), ["/v0/client-tools/calls/c1/result"])
        XCTAssertEqual(answered.last?.body, .object(["clientId": clientId!, "outcome": .string("completed"), "result": .object(["done": .bool(true)])]))
        let done = await screens.done
        XCTAssertEqual(done, ["tab:inbox"])

        // Held in the background, the stream says it offers nothing.
        await engine.background()
        await eventually("emptied") { await transport.tools.last?.body?["tools"] == .array([]) }
        let away = await transport.tools.last?.path
        XCTAssertEqual(away, "/v0/client-tools/streams/s1")
        await engine.foreground()
        await eventually("offered again") { await transport.tools.last?.body?["tools"]?.arrayValue?.count == 5 }
        await engine.stop()
    }

    func testAServerWithoutTheCapabilityHearsNothing() async {
        let transport = Transport(capable: false), screens = await FakeScreens()
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, connectionID: "server-1")
        await engine.clientTools.attach(screens, scope: ClientToolScope()) { ClientToolDevice(id: "device-1", kind: .phone) }
        await engine.start()
        await eventually("home read") { await transport.asked.contains { $0.path == "/v0/bootstrap/desktop" } }
        try? await Task.sleep(for: .milliseconds(200))
        let heard = await transport.tools.count
        XCTAssertEqual(heard, 0)
        await engine.stop()
    }
}
