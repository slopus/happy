import Foundation
import XCTest
import HappyWire
@testable import HappyCore

/// The daemon's side of one viewer stream, as `BrowserViewer.ts` keeps it:
/// at most two frames in flight, only the newest painted meanwhile waits,
/// and any message but `viewport` and `ack` makes the viewer the
/// controller. It records everything the viewer said.
private final class FakeViewerStream: PersonalBrowserChannel, @unchecked Sendable {
    let lock = NSLock()
    private let continuation: AsyncStream<PersonalBrowserSocketMessage?>.Continuation
    /// Read by the client's one reader only.
    private var incoming: AsyncStream<PersonalBrowserSocketMessage?>.Iterator
    private(set) var said: [JSONValue] = []
    private var inFlight: Set<Int> = []
    private(set) var mostInFlight = 0
    private var waiting: Int?
    private var nextFrameId = 1
    private(set) var closed = false
    let viewerId: String
    weak var daemon: FakeBrowserDaemon?

    init(viewerId: String, daemon: FakeBrowserDaemon) {
        self.viewerId = viewerId
        self.daemon = daemon
        let (stream, continuation) = AsyncStream<PersonalBrowserSocketMessage?>.makeStream()
        self.continuation = continuation
        incoming = stream.makeAsyncIterator()
    }

    func receive() async throws -> PersonalBrowserSocketMessage? {
        guard let message = await incoming.next() else { return nil }
        return message
    }

    func send(text: Data) async throws {
        let message = try JSONValue.decode(text)
        let ack: Int? = lock.withLock {
            said.append(message)
            guard message["type"]?.stringValue == "ack" else { return nil }
            return message["frameId"]?.numberValue.map { Int($0) }
        }
        if let ack { acknowledged(ack) }
        if message["type"]?.stringValue != "viewport", message["type"]?.stringValue != "ack" { daemon?.controlled(by: viewerId) }
    }

    func close() async {
        lock.withLock { closed = true }
        continuation.finish()
    }

    func say(_ json: String) { continuation.yield(.text(Data(json.utf8))) }

    /// The daemon ends the stream.
    func end() { continuation.yield(nil); continuation.finish() }

    /// Chrome painted: sent now if there is room, else it waits, replacing
    /// whatever waited.
    func paint() {
        let frameId: Int? = lock.withLock {
            let id = nextFrameId
            nextFrameId += 1
            guard inFlight.count < 2 else { waiting = id; return nil }
            inFlight.insert(id)
            mostInFlight = max(mostInFlight, inFlight.count)
            return id
        }
        if let frameId { sendFrame(frameId) }
    }

    /// Sends a frame whatever is in flight: a daemon that broke the rule.
    func pushFrame() {
        let id = lock.withLock { () -> Int in
            defer { nextFrameId += 1 }
            inFlight.insert(nextFrameId)
            return nextFrameId
        }
        sendFrame(id)
    }

    private func sendFrame(_ frameId: Int) {
        let header = PersonalBrowserFrame.Header(frameId: frameId, tabId: "T1", width: 1206, height: 2022, viewportWidth: 402, viewportHeight: 674)
        continuation.yield(.binary(PersonalBrowserFrame.encode(header, jpeg: Data([0xFF, 0xD8]))))
    }

    private func acknowledged(_ frameId: Int) {
        let next: Int? = lock.withLock {
            guard inFlight.remove(frameId) != nil, let waiting else { return nil }
            self.waiting = nil
            inFlight.insert(waiting)
            mostInFlight = max(mostInFlight, inFlight.count)
            return waiting
        }
        if let next { sendFrame(next) }
    }

    var messages: [JSONValue] { lock.withLock { said } }
    var types: [String] { messages.compactMap { $0["type"]?.stringValue } }
    var acks: [Int] { messages.filter { $0["type"]?.stringValue == "ack" }.compactMap { $0["frameId"]?.numberValue.map { Int($0) } } }
    var unacknowledged: Int { lock.withLock { inFlight.count } }
    var peak: Int { lock.withLock { mostInFlight } }
}

/// A daemon with one browser: it says hello to each stream, and broadcasts
/// the browser when control moves.
private final class FakeBrowserDaemon: PersonalBrowserService, @unchecked Sendable {
    let lock = NSLock()
    private var streams: [FakeViewerStream] = []
    private var refusals: [Int] = []
    private var revision = 1
    private var controllerId: String? = "mac"
    private(set) var routes: [PersonalBrowserRoute] = []
    var routeRefusal: PersonalBrowserRefusal?

    func refuseNext(_ status: Int) { lock.withLock { refusals.append(status) } }

    func attachPersonalBrowser(name: String) async throws -> any PersonalBrowserChannel {
        let refusal: Int? = lock.withLock { refusals.isEmpty ? nil : refusals.removeFirst() }
        if let refusal { throw TunnelRefusal(status: refusal, contentType: "application/json", body: Data()) }
        let stream = lock.withLock { () -> FakeViewerStream in
            let stream = FakeViewerStream(viewerId: "phone\(streams.count + 1)", daemon: self)
            streams.append(stream)
            return stream
        }
        stream.say(#"{"type":"hello","protocol":1,"viewerId":"\#(stream.viewerId)","browser":\#(browser(for: stream.viewerId))}"#)
        return stream
    }

    func personalBrowser(_ route: PersonalBrowserRoute) async throws -> PersonalBrowserState? {
        lock.withLock { routes.append(route) }
        if let routeRefusal { throw routeRefusal }
        return PersonalBrowserState(json: try JSONValue.decode(Data(browser(for: current.viewerId).utf8)))
    }

    func uploadToPersonalBrowser(name: String, data: Data) async throws -> String { "u-\(name)" }

    var current: FakeViewerStream { lock.withLock { streams.last! } }
    var streamCount: Int { lock.withLock { streams.count } }

    func browser(for viewerId: String) -> String {
        lock.withLock {
            let viewers = [("mac", "MacBook"), (viewerId, "iPhone")].map { #"{"id":"\#($0.0)","name":"\#($0.1)","controlling":\#($0.0 == controllerId)}"# }
            return #"{"status":"running","revision":\#(revision),"activeTabId":"T1","tabs":[{"id":"T1","url":"https://example.com/","title":"Example","loading":false,"canGoBack":false,"canGoForward":false}],"viewers":[\#(viewers.joined(separator: ","))],"controllerId":\#(controllerId.map { "\"\($0)\"" } ?? "null"),"prompts":[],"downloads":[],"crash":null}"#
        }
    }

    func controlled(by viewerId: String) {
        let changed = lock.withLock { () -> Bool in
            guard controllerId != viewerId else { return false }
            controllerId = viewerId; revision += 1
            return true
        }
        if changed { broadcast() }
    }

    /// Someone else takes the page, or control moves without input.
    func hand(to viewerId: String?) {
        lock.withLock { controllerId = viewerId; revision += 1 }
        broadcast()
    }

    func broadcast() {
        let stream = current
        stream.say(#"{"type":"browser","browser":\#(browser(for: stream.viewerId))}"#)
    }
}

/// What the screen heard.
private final class Screen: @unchecked Sendable {
    let lock = NSLock()
    private var snapshots: [PersonalBrowserClient.Snapshot] = []
    private var frames: [Int] = []
    private var clipboard: [String] = []

    var handlers: PersonalBrowserClient.Handlers {
        .init(snapshot: { snapshot in self.lock.withLock { self.snapshots.append(snapshot) } },
              frame: { frame in self.lock.withLock { self.frames.append(frame.header.frameId) } },
              clipboard: { text in self.lock.withLock { self.clipboard.append(text) } })
    }

    var last: PersonalBrowserClient.Snapshot? { lock.withLock { snapshots.last } }
    var drawn: [Int] { lock.withLock { frames } }
    var copied: [String] { lock.withLock { clipboard } }
}

private let quick = PersonalBrowserClient.Timing(reconnect: [.milliseconds(10)], unsupportedRetry: .milliseconds(30),
                                                 viewportSettle: .milliseconds(30), wheelInterval: .milliseconds(30))

private func until(_ what: String, timeout: TimeInterval = 3, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if await condition() { return }
        try? await Task.sleep(for: .milliseconds(5))
    }
    XCTFail("timed out waiting for \(what)", file: file, line: line)
}

final class PersonalBrowserClientTests: XCTestCase {
    private func started(_ daemon: FakeBrowserDaemon, viewport: Bool = true) async -> (PersonalBrowserClient, Screen) {
        let client = PersonalBrowserClient(name: "iPhone", service: daemon, timing: quick)
        let screen = Screen()
        await client.observe(screen.handlers)
        if viewport { await client.setViewport(.init(width: 402, height: 674, scale: 3)) }
        await client.start()
        await until("hello") { screen.last?.connection == .open }
        return (client, screen)
    }

    func testTheViewportIsSaidOnOpenAndFramesAreAcknowledgedOnceDrawn() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        let stream = daemon.current
        await until("the viewport") { stream.types == ["viewport"] }
        XCTAssertEqual(stream.messages.first, .object(["type": .string("viewport"), "width": .number(402), "height": .number(674), "deviceScaleFactor": .number(3)]))
        XCTAssertEqual(screen.last?.viewerId, "phone1")
        XCTAssertEqual(screen.last?.controlling, false)
        XCTAssertEqual(screen.last?.otherController?.name, "MacBook")

        // Chrome paints five times while the phone draws the first.
        for _ in 0..<5 { stream.paint() }
        await until("the first frame") { screen.drawn == [1] }
        XCTAssertEqual(stream.unacknowledged, 2)
        XCTAssertEqual(stream.acks, [], "nothing is acknowledged before it is drawn")

        await client.drawn(1)
        await until("the second frame") { screen.drawn == [1, 2] }
        await until("the newest painted") { stream.unacknowledged == 2 }
        await client.drawn(2)
        await until("the fifth frame") { screen.drawn == [1, 2, 5] }
        await client.drawn(5)
        await until("every ack") { stream.acks == [1, 2, 5] }
        XCTAssertEqual(stream.unacknowledged, 0)
        XCTAssertLessThanOrEqual(stream.peak, 2)
        XCTAssertEqual(stream.types.filter { $0 != "ack" }, ["viewport"], "acks never take control")
        await client.stop()
    }

    func testAFramePassedOverIsAcknowledgedAtOnce() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        let stream = daemon.current
        // A daemon that sends past its two: the phone still keeps two at most.
        stream.pushFrame(); stream.pushFrame(); stream.pushFrame()
        await until("the third passes the second over") { stream.acks == [2] }
        XCTAssertEqual(screen.drawn, [1])
        await client.drawn(1)
        await until("the newest drawn") { screen.drawn == [1, 3] }
        await client.drawn(3)
        await until("all acknowledged") { stream.acks == [2, 1, 3] }
        await client.stop()
    }

    func testTheFirstInputTakesControlAndTheViewportFollowsIt() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        let stream = daemon.current
        await until("the viewport") { stream.types == ["viewport"] }

        // A tap: the input lands on the Mac's layout, then the page takes the phone's size.
        await client.input([.mouse(.down, x: 0.5, y: 0.5, button: .left), .mouse(.up, x: 0.5, y: 0.5, button: .left)])
        await until("the tap and the viewport") { stream.types == ["viewport", "mouse", "mouse", "viewport"] }
        await until("control") { screen.last?.controlling == true }
        XCTAssertNil(screen.last?.otherController)

        // Typing while in control says nothing more.
        await client.input([.text("hi")])
        await until("the text") { stream.types.last == "text" }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(stream.types, ["viewport", "mouse", "mouse", "viewport", "text"])

        // The Mac takes the page back; the next input takes it again, with the size.
        daemon.hand(to: "mac")
        await until("the Mac in control") { screen.last?.otherController?.id == "mac" }
        await client.takeControl()
        await until("control and the viewport") { stream.types.suffix(2) == ["control", "viewport"] }
        await until("control") { screen.last?.controlling == true }

        // Control handed over by the daemon (the controller left): the size goes too.
        daemon.hand(to: nil)
        await until("nobody in control") { screen.last?.browser?.controllerId == nil }
        let before = stream.types.count
        daemon.hand(to: "phone1")
        await until("the viewport for control handed over") { stream.types.count == before + 1 }
        XCTAssertEqual(stream.types.last, "viewport")
        await client.stop()
    }

    func testAViewportChangeSettlesBeforeItIsSaid() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, _) = await started(daemon)
        let stream = daemon.current
        await until("the viewport") { stream.types == ["viewport"] }
        await client.setViewport(.init(width: 402, height: 400, scale: 3))
        await client.setViewport(.init(width: 874, height: 300, scale: 3))
        await client.setViewport(.init(width: 874, height: 300, scale: 3))
        await until("one settled viewport") { stream.types == ["viewport", "viewport"] }
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertEqual(stream.messages.last?["width"], .number(874))
        XCTAssertEqual(stream.types, ["viewport", "viewport"])
        await client.stop()
    }

    /// A hardware keyboard in the simulator brings the on-screen keyboard
    /// up and down around a key: the size it comes back to isn't said
    /// again, so the page isn't resized under the typing.
    func testASizeThatComesBackIsNotSaidAgain() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, _) = await started(daemon)
        let stream = daemon.current
        await until("the viewport") { stream.types == ["viewport"] }
        await client.setViewport(.init(width: 402, height: 450, scale: 3))
        await client.setViewport(.init(width: 402, height: 674, scale: 3))
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(stream.types, ["viewport"])
        // A size that stays is said; taking control says it again.
        await client.setViewport(.init(width: 402, height: 450, scale: 3))
        await until("the new size") { stream.types == ["viewport", "viewport"] }
        await client.takeControl()
        await until("the size with control") { stream.types == ["viewport", "viewport", "control", "viewport"] }
        await client.stop()
    }

    func testScrollsAreSummedAndGoBeforeTheNextInput() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, _) = await started(daemon)
        let stream = daemon.current
        await until("the viewport") { stream.types == ["viewport"] }
        await client.scroll(x: 0.5, y: 0.5, deltaX: 0, deltaY: 10)
        await client.scroll(x: 0.5, y: 0.6, deltaX: 1, deltaY: 15)
        await until("one wheel") { stream.types.contains("wheel") }
        XCTAssertEqual(stream.messages[1], .object(["type": .string("wheel"), "x": .number(0.5), "y": .number(0.6), "deltaX": .number(1), "deltaY": .number(25), "modifiers": .number(0)]))
        XCTAssertEqual(stream.types, ["viewport", "wheel", "viewport"], "a scroll takes control too")
        await client.scroll(x: 0.5, y: 0.5, deltaX: 0, deltaY: -5)
        await client.input([.key(.down, .backspace)])
        await until("the key") { stream.types.last == "key" }
        XCTAssertEqual(stream.types.suffix(2), ["wheel", "key"], "a pending scroll goes first")
        await client.stop()
    }

    func testFocusClipboardAndErrorsReachTheScreen() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        let stream = daemon.current
        stream.say(#"{"type":"focus","tabId":"T1","editable":true,"inputType":"password","inputMode":null,"autocomplete":null,"origin":"https://example.com"}"#)
        await until("focus") { screen.last?.focus?.secure == true }
        stream.say(#"{"type":"focus","tabId":"T1","editable":false,"inputType":null,"inputMode":null,"autocomplete":null,"origin":"https://example.com"}"#)
        await until("blur") { screen.last?.focus == nil }

        await client.copy(cut: false)
        await client.copy(cut: true)
        await until("the copies") { stream.types.contains("cut") }
        XCTAssertEqual(stream.types, ["viewport", "copy", "viewport", "cut"])
        XCTAssertEqual(stream.messages.first { $0["type"]?.stringValue == "cut" }?["requestId"], .string("c2"))
        stream.say(#"{"type":"clipboard","requestId":"c1","text":"copied"}"#)
        await until("the clipboard") { screen.copied == ["copied"] }

        stream.say(#"{"type":"error","code":"browser_in_window","message":"The browser is open in a window."}"#)
        await until("the failure") { screen.last?.failure?.code == "browser_in_window" }
        let serial = try XCTUnwrap(screen.last?.failure?.serial)
        await client.dismissFailure(serial + 1)
        XCTAssertNotNil(screen.last?.failure, "only the failure shown is dismissed")
        await client.dismissFailure(serial)
        await until("dismissed") { screen.last?.failure == nil }
        await client.stop()
    }

    func testAnOlderBrowserIsDroppedAndRoutesApplyTheirAnswer() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        let stream = daemon.current
        daemon.hand(to: "phone1")
        await until("revision 2") { screen.last?.browser?.revision == 2 }
        stream.say(#"{"type":"browser","browser":{"status":"stopped","revision":1,"tabs":[],"viewers":[],"prompts":[],"downloads":[]}}"#)
        stream.say(#"{"type":"ping"}"#)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(screen.last?.browser?.status, .running)

        await client.perform(.reload("T1"))
        XCTAssertEqual(daemon.routes, [.reload("T1")])
        daemon.routeRefusal = PersonalBrowserRefusal(status: 409, code: nil, message: nil)
        await client.perform(.navigate("T1", url: "example.org"))
        XCTAssertEqual(screen.last?.failure?.code, "browser_in_window")

        daemon.routeRefusal = nil
        await client.answer("p9", files: [(name: "a.txt", data: Data("a".utf8))])
        XCTAssertEqual(daemon.routes.last, .answer(promptId: "p9", .file(uploadIds: ["u-a.txt"])))
        await client.stop()
    }

    func testALostStreamIsReopenedAndSaysItsSizeAgain() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        let first = daemon.current
        await until("the viewport") { first.types == ["viewport"] }
        first.end()
        await until("a second stream") { daemon.streamCount == 2 }
        await until("open again") { screen.last?.connection == .open && screen.last?.viewerId == "phone2" }
        let second = daemon.current
        await until("the viewport again") { second.types == ["viewport"] }
        await client.stop()
        await until("closed") { second.lock.withLock { second.closed } }
    }

    func testRefusals() async throws {
        let missing = FakeBrowserDaemon()
        missing.refuseNext(404)
        let client = PersonalBrowserClient(name: "iPhone", service: missing, timing: quick)
        let screen = Screen()
        await client.observe(screen.handlers)
        await client.start()
        await until("unsupported") { screen.last?.connection == .unsupported }
        // Asked again later, in case the daemon was updated.
        await until("tried again") { screen.last?.connection == .open }
        await client.stop()

        let stranger = FakeBrowserDaemon()
        stranger.refuseNext(403)
        let refused = PersonalBrowserClient(name: "iPhone", service: stranger, timing: quick)
        let other = Screen()
        await refused.observe(other.handlers)
        await refused.start()
        await until("forbidden") { other.last?.connection == .forbidden }
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertEqual(stranger.streamCount, 0, "a refusal for this person isn't retried")
        await refused.stop()
    }

    func testStoppedAndStartedAgainTheOldStreamNeverClearsTheNew() async throws {
        let daemon = FakeBrowserDaemon()
        let (client, screen) = await started(daemon)
        await client.stop()
        await client.start()
        await until("the second stream") { daemon.streamCount == 2 && screen.last?.viewerId == "phone2" }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(screen.last?.connection, .open)
        XCTAssertEqual(screen.last?.viewerId, "phone2")
        await client.stop()
    }
}
