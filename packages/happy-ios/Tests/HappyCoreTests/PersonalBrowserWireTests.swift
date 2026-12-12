import Foundation
import XCTest
import HappyCrypto
import HappyWire
@testable import HappyCore

/// The browser object as API.md's example writes it.
let personalBrowserExample = """
{"status":"running","application":{"name":"Google Chrome","version":"158.0.8127.108"},"revision":42,
"activeTabId":"T1","tabs":[{"id":"T1","url":"https://mail.google.com/mail/u/0/","title":"Inbox","loading":false,
"faviconUrl":"https://ssl.gstatic.com/x.ico","canGoBack":true,"canGoForward":false,"openerId":null},
{"id":"T2","url":"about:blank","title":"","loading":true,"faviconUrl":null,"canGoBack":false,"canGoForward":false,"openerId":"T1"}],
"viewers":[{"id":"v1","name":"MacBook","controlling":true},{"id":"v2","name":"iPhone","controlling":false}],
"controllerId":"v1","prompts":[
{"id":"p1","tabId":"T1","type":"dialog","dialog":"prompt","message":"name?","defaultPrompt":"def","url":"https://a.example/"},
{"id":"p2","tabId":"T1","type":"select","options":[{"index":0,"label":"zero","value":"0","disabled":false,"group":null},
{"index":1,"label":"one","value":"1","disabled":true,"group":"G"}],"selectedIndex":-1},
{"id":"p3","tabId":"T1","type":"file","multiple":true,"accept":"image/*"},
{"id":"p4","tabId":"T1","type":"permission"}],
"downloads":[{"id":"d1","tabId":"T1","fileName":"a.txt","url":"https://a.example/a.txt","state":"completed","receivedBytes":3,"totalBytes":null}],
"crash":null}
"""

final class PersonalBrowserWireTests: XCTestCase {
    func testTheBrowserObjectReadsWhole() throws {
        let hello = try PersonalBrowserDaemonMessage.decode(Data(#"{"type":"hello","protocol":1,"viewerId":"v2","browser":\#(personalBrowserExample)}"#.utf8))
        guard case .hello(let viewerId, let version, let browser) = hello else { return XCTFail("\(hello)") }
        XCTAssertEqual(viewerId, "v2")
        XCTAssertEqual(version, 1)
        XCTAssertEqual(browser.status, .running)
        XCTAssertEqual(browser.application, .init(name: "Google Chrome", version: "158.0.8127.108"))
        XCTAssertEqual(browser.revision, 42)
        XCTAssertEqual(browser.activeTab?.title, "Inbox")
        XCTAssertEqual(browser.tabs[1], PersonalBrowserState.Tab(id: "T2", url: "about:blank", loading: true, openerId: "T1"))
        XCTAssertEqual(browser.controller, .init(id: "v1", name: "MacBook", controlling: true))
        XCTAssertEqual(browser.prompts, [
            PersonalBrowserPrompt(id: "p1", tabId: "T1", kind: .dialog(.prompt, message: "name?", defaultPrompt: "def", url: "https://a.example/")),
            PersonalBrowserPrompt(id: "p2", tabId: "T1", kind: .select(options: [.init(index: 0, label: "zero"), .init(index: 1, label: "one", disabled: true, group: "G")], selectedIndex: -1)),
            PersonalBrowserPrompt(id: "p3", tabId: "T1", kind: .file(multiple: true, accept: "image/*")),
        ], "a prompt of a type this app doesn't know is skipped")
        XCTAssertEqual(browser.downloads.first?.state, .completed)
        XCTAssertNil(browser.crash)
    }

    func testOtherDaemonMessages() throws {
        func decode(_ text: String) throws -> PersonalBrowserDaemonMessage { try PersonalBrowserDaemonMessage.decode(Data(text.utf8)) }
        XCTAssertEqual(try decode(#"{"type":"focus","tabId":"T1","editable":true,"inputType":"password","inputMode":null,"autocomplete":"current-password","origin":"https://accounts.google.com"}"#),
                       .focus(PersonalBrowserFocus(tabId: "T1", editable: true, inputType: "password", autocomplete: "current-password", origin: "https://accounts.google.com")))
        XCTAssertEqual(try decode(#"{"type":"clipboard","requestId":"c1","text":"Привет"}"#), .clipboard(requestId: "c1", text: "Привет"))
        XCTAssertEqual(try decode(#"{"type":"error","code":"browser_in_window","message":"Open in a window."}"#), .error(code: "browser_in_window", message: "Open in a window."))
        XCTAssertEqual(try decode(#"{"type":"ping"}"#), .ping)
        XCTAssertEqual(try decode(#"{"type":"later","x":1}"#), .unknown("later"))
        let crashed = try decode(#"{"type":"browser","browser":{"status":"starting","revision":7,"tabs":[],"viewers":[],"prompts":[],"downloads":[],"crash":{"message":"Chrome exited","at":1755400000000,"restarting":true},"activeTabId":null,"controllerId":null,"application":null}}"#)
        guard case .browser(let browser) = crashed else { return XCTFail() }
        XCTAssertEqual(browser.crash, .init(message: "Chrome exited", at: 1755400000000, restarting: true))
        XCTAssertNil(browser.controller)
        // A status this app doesn't know reads as none, never as running.
        guard case .browser(let later) = try decode(#"{"type":"browser","browser":{"status":"paused","revision":8}}"#) else { return XCTFail() }
        XCTAssertNil(later.status)
        for bad in [#"{"type":"browser","browser":{"status":"running"}}"#, #"{"type":"hello","browser":{"revision":1}}"#, "[]", "not json"] {
            XCTAssertThrowsError(try decode(bad), bad)
        }
    }

    func testFocusIsSecureOnlyForAPasswordFieldThatTakesTyping() {
        XCTAssertTrue(PersonalBrowserFocus(editable: true, inputType: "password").secure)
        XCTAssertFalse(PersonalBrowserFocus(editable: false, inputType: "password").secure)
        XCTAssertFalse(PersonalBrowserFocus(editable: true, inputType: "email").secure)
    }

    func testViewerMessagesEncodeAsTheDaemonTakesThem() throws {
        func json(_ message: PersonalBrowserViewerMessage) throws -> String { String(decoding: message.encoded(), as: UTF8.self) }
        XCTAssertEqual(try json(.viewport(width: 402, height: 674, deviceScaleFactor: 3)), #"{"deviceScaleFactor":3,"height":674,"type":"viewport","width":402}"#)
        XCTAssertEqual(try json(.ack(frameId: 17)), #"{"frameId":17,"type":"ack"}"#)
        XCTAssertEqual(try json(.control), #"{"type":"control"}"#)
        XCTAssertEqual(try json(.mouse(.down, x: 0.5, y: 0.25, button: .right)), #"{"action":"down","button":"right","clickCount":1,"modifiers":0,"type":"mouse","x":0.5,"y":0.25}"#)
        XCTAssertEqual(try json(.wheel(x: 0.5, y: 0.5, deltaX: 0, deltaY: 120.5)), #"{"deltaX":0,"deltaY":120.5,"modifiers":0,"type":"wheel","x":0.5,"y":0.5}"#)
        XCTAssertEqual(try json(.key(.down, .enter)), #"{"action":"down","code":"Enter","key":"Enter","keyCode":13,"modifiers":0,"text":"\r","type":"key"}"#)
        XCTAssertEqual(try json(.key(.up, .enter)), #"{"action":"up","code":"Enter","key":"Enter","keyCode":13,"modifiers":0,"type":"key"}"#, "what a key types goes with its press only")
        XCTAssertEqual(try json(.key(.down, .selectAll)), #"{"action":"down","code":"KeyA","key":"a","keyCode":65,"modifiers":4,"type":"key"}"#)
        XCTAssertEqual(try json(.key(.down, .shiftTab)), #"{"action":"down","code":"Tab","key":"Tab","keyCode":9,"modifiers":8,"type":"key"}"#)
        XCTAssertEqual(try json(.text("Привет 👋")), #"{"text":"Привет 👋","type":"text"}"#)
        XCTAssertEqual(try json(.copy(requestId: "c1")), #"{"requestId":"c1","type":"copy"}"#)
        XCTAssertEqual(try json(.cut(requestId: "c2")), #"{"requestId":"c2","type":"cut"}"#)
        XCTAssertEqual(try json(.paste("x")), #"{"text":"x","type":"paste"}"#)
        XCTAssertFalse(PersonalBrowserViewerMessage.viewport(width: 1, height: 1, deviceScaleFactor: 1).takesControl)
        XCTAssertFalse(PersonalBrowserViewerMessage.ack(frameId: 1).takesControl)
        XCTAssertTrue(PersonalBrowserViewerMessage.text("a").takesControl)
        XCTAssertTrue(PersonalBrowserViewerMessage.control.takesControl)
    }

    func testFramePacketsRoundTripAndRefuseNonsense() throws {
        let header = PersonalBrowserFrame.Header(frameId: 17, tabId: "T1", width: 1206, height: 2022, viewportWidth: 402, viewportHeight: 674, timestamp: 1755400000123)
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3])
        let packet = PersonalBrowserFrame.encode(header, jpeg: jpeg)
        XCTAssertEqual(try PersonalBrowserFrame.decode(packet), PersonalBrowserFrame(header: header, jpeg: jpeg))
        // A slice that doesn't start at zero reads the same.
        XCTAssertEqual(try PersonalBrowserFrame.decode((Data([9, 9]) + packet).dropFirst(2)), PersonalBrowserFrame(header: header, jpeg: jpeg))
        XCTAssertThrowsError(try PersonalBrowserFrame.decode(Data([0, 0])))
        XCTAssertThrowsError(try PersonalBrowserFrame.decode(Data([0, 0, 0, 50]) + Data("{}".utf8)), "a header longer than the packet")
        XCTAssertThrowsError(try PersonalBrowserFrame.decode(Data([0, 0, 0, 2]) + Data("{}".utf8)), "a header without its page size")
        XCTAssertThrowsError(try PersonalBrowserFrame.decode(Data([0xFF, 0, 0, 0]) + jpeg))
    }

    func testRoutes() {
        XCTAssertEqual(PersonalBrowserRoute.newTab(url: nil).path, "/v0/browser/tabs")
        XCTAssertEqual(PersonalBrowserRoute.newTab(url: nil).body, .object(["activate": .bool(true)]))
        XCTAssertEqual(PersonalBrowserRoute.newTab(url: "news.ycombinator.com").body, .object(["activate": .bool(true), "url": .string("news.ycombinator.com")]))
        XCTAssertEqual(PersonalBrowserRoute.closeTab("T/1").method, "DELETE")
        XCTAssertEqual(PersonalBrowserRoute.closeTab("T/1").path, "/v0/browser/tabs/T%2F1")
        XCTAssertNil(PersonalBrowserRoute.closeTab("T1").body)
        XCTAssertEqual(PersonalBrowserRoute.navigate("T1", url: "кот").path, "/v0/browser/tabs/T1/navigate")
        XCTAssertEqual(PersonalBrowserRoute.navigate("T1", url: "кот").body, .object(["url": .string("кот")]))
        XCTAssertEqual(PersonalBrowserRoute.stopLoading("T1").path, "/v0/browser/tabs/T1/stop")
        XCTAssertEqual(PersonalBrowserRoute.reload("T1").body, .object([:]))
        XCTAssertEqual(PersonalBrowserRoute.window.path, "/v0/browser/window")
        XCTAssertEqual(PersonalBrowserRoute.answer(promptId: "p1", .dialog(accept: true, text: "me")).body, .object(["accept": .bool(true), "promptText": .string("me")]))
        XCTAssertEqual(PersonalBrowserRoute.answer(promptId: "p1", .dialog(accept: false, text: nil)).body, .object(["accept": .bool(false)]))
        XCTAssertEqual(PersonalBrowserRoute.answer(promptId: "p2", .select(index: nil)).body, .object(["index": .null]))
        XCTAssertEqual(PersonalBrowserRoute.answer(promptId: "p2", .select(index: 2)).body, .object(["index": .number(2)]))
        XCTAssertEqual(PersonalBrowserRoute.answer(promptId: "p3", .file(uploadIds: ["u1"])).body, .object(["uploadIds": .array([.string("u1")])]))
        XCTAssertEqual(PersonalBrowserRoute.answer(promptId: "p3", .file(uploadIds: [])).path, "/v0/browser/prompts/p3")
    }
}

final class PersonalBrowserFrameQueueTests: XCTestCase {
    private func frame(_ id: Int) -> PersonalBrowserFrame {
        PersonalBrowserFrame(header: .init(frameId: id, tabId: "T1", width: 1, height: 1, viewportWidth: 1, viewportHeight: 1), jpeg: Data())
    }

    func testOneDrawnAtATimeTheNewestWaitingAndThePassedOverAcknowledgedAtOnce() {
        var queue = PersonalBrowserFrameQueue()
        XCTAssertEqual(queue.arrived(frame(1)), [.draw(frame(1))])
        XCTAssertEqual(queue.arrived(frame(2)), [])
        XCTAssertEqual(queue.unacknowledged, 2)
        // A third passes the second over: the daemon hears of it now.
        XCTAssertEqual(queue.arrived(frame(3)), [.ack(2)])
        XCTAssertEqual(queue.unacknowledged, 2)
        XCTAssertEqual(queue.drawn(1), [.ack(1), .draw(frame(3))])
        XCTAssertEqual(queue.drawn(1), [], "a frame is acknowledged once")
        XCTAssertEqual(queue.drawn(3), [.ack(3)])
        XCTAssertEqual(queue.unacknowledged, 0)
        XCTAssertEqual(queue.arrived(frame(4)), [.draw(frame(4))])
        queue.reset()
        XCTAssertEqual(queue.drawn(4), [], "nothing is owed on an old stream")
        XCTAssertEqual(queue.arrived(frame(1)), [.draw(frame(1))])
    }
}

/// A byte stream whose far side the test scripts; reads wait for it.
final class ScriptedStream: BrowserStream, @unchecked Sendable {
    private let lock = NSLock()
    private var pending: [Data]
    private var written: [Data] = []
    private(set) var closed = false
    let authority = "server.tailcat:7890"
    init(_ reads: [Data]) { pending = reads }
    func read(maximumBytes: Int) async throws -> Data { lock.withLock { pending.isEmpty ? Data() : pending.removeFirst() } }
    func write(_ data: Data) async throws { lock.withLock { written.append(data) } }
    func close() async { lock.withLock { closed = true } }
    var writes: [Data] { lock.withLock { written } }
    var isClosed: Bool { lock.withLock { closed } }
}

final class PersonalBrowserSocketTests: XCTestCase {
    private let key = Data(repeating: 7, count: 16)
    private let mask: @Sendable () -> [UInt8] = { [1, 2, 3, 4] }
    private var accept: String { Hashing.sha1(Data((key.base64EncodedString() + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8)).base64EncodedString() }
    private var upgraded: Data { Data("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n".utf8) }

    private func serverFrame(_ opcode: UInt8, _ payload: Data, fin: Bool = true) -> Data {
        var frame = Data([(fin ? 0x80 : 0) | opcode])
        if payload.count <= 125 { frame.append(UInt8(payload.count)) }
        else if payload.count <= 0xFFFF { frame.append(contentsOf: [126, UInt8(payload.count >> 8), UInt8(payload.count & 0xFF)]) }
        else {
            frame.append(127)
            for shift in stride(from: 56, through: 0, by: -8) { frame.append(UInt8((UInt64(payload.count) >> UInt64(shift)) & 0xFF)) }
        }
        return frame + payload
    }

    private func unmask(_ frame: Data) -> (opcode: UInt8, payload: Data) {
        let bytes = [UInt8](frame)
        var length = Int(bytes[1] & 0x7F), offset = 2
        if length == 126 { length = Int(bytes[2]) << 8 | Int(bytes[3]); offset = 4 }
        let mask = Array(bytes[offset..<offset + 4])
        let payload = bytes[(offset + 4)...].enumerated().map { $0.element ^ mask[$0.offset & 3] }
        XCTAssertEqual(bytes[1] & 0x80, 0x80, "client frames are masked")
        return (bytes[0] & 0x0F, Data(payload))
    }

    func testUpgradeThenWholeMessagesBothWays() async throws {
        let frame = PersonalBrowserFrame.encode(.init(frameId: 1, tabId: "T1", width: 2, height: 2, viewportWidth: 402, viewportHeight: 674), jpeg: Data(repeating: 0xAB, count: 70_000))
        let stream = ScriptedStream([
            upgraded + serverFrame(0x1, Data(#"{"type":"ping"}"#.utf8)),
            // A binary message in two fragments, with a ping between them.
            serverFrame(0x2, frame.prefix(40_000), fin: false) + serverFrame(0x9, Data("k".utf8)),
            serverFrame(0x0, frame.dropFirst(40_000)),
            serverFrame(0x8, Data([0x03, 0xE8])),
        ])
        let socket = try await PersonalBrowserSocket.open(stream, path: "/v0/browser/attach?name=iPhone", credential: "tok", key: key, mask: mask, keepalive: false)
        let request = String(decoding: stream.writes[0], as: UTF8.self)
        XCTAssertTrue(request.hasPrefix("GET /v0/browser/attach?name=iPhone HTTP/1.1\r\nHost: server.tailcat:7890\r\n"))
        XCTAssertTrue(request.contains("\r\nAuthorization: Bearer tok\r\n"))
        XCTAssertTrue(request.contains("\r\nSec-WebSocket-Version: 13\r\n"))

        let first = try await socket.receive()
        XCTAssertEqual(first, .text(Data(#"{"type":"ping"}"#.utf8)))
        let second = try await socket.receive()
        XCTAssertEqual(second, .binary(frame), "fragments join into one message")
        let pong = unmask(stream.writes[1])
        XCTAssertEqual(pong.opcode, 0xA)
        XCTAssertEqual(pong.payload, Data("k".utf8))

        try await socket.send(text: Data(#"{"type":"control"}"#.utf8))
        let sent = unmask(stream.writes[2])
        XCTAssertEqual(sent.opcode, 0x1)
        XCTAssertEqual(String(decoding: sent.payload, as: UTF8.self), #"{"type":"control"}"#)

        // A normal close ends the stream without an error, and is answered.
        let end = try await socket.receive()
        XCTAssertNil(end)
        XCTAssertEqual(unmask(stream.writes[3]).opcode, 0x8)
        XCTAssertTrue(stream.isClosed)
    }

    func testRefusalsCarryTheirStatusAndBody() async throws {
        let body = #"{"error":{"code":"forbidden","message":"Only the owner."}}"#
        let refused = ScriptedStream([Data("HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: \(body.utf8.count)\r\n\r\n\(body)".utf8)])
        await XCTAssertThrowsAsync(try await PersonalBrowserSocket.open(refused, path: "/v0/browser/attach", credential: "t", key: key, keepalive: false)) {
            XCTAssertEqual(($0 as? TunnelRefusal)?.status, 403)
            XCTAssertEqual(($0 as? TunnelRefusal)?.body, Data(body.utf8))
        }
        XCTAssertTrue(refused.isClosed)
        let wrongAccept = ScriptedStream([Data("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: nope\r\n\r\n".utf8)])
        await XCTAssertThrowsAsync(try await PersonalBrowserSocket.open(wrongAccept, path: "/v0/browser/attach", credential: "t", key: key, keepalive: false)) {
            XCTAssertEqual($0 as? PersonalBrowserSocketError, .protocolViolation)
        }
        await XCTAssertThrowsAsync(try await PersonalBrowserSocket.open(ScriptedStream([]), path: "/v0/browser/attach x", credential: "t", key: key, keepalive: false)) {
            XCTAssertEqual($0 as? PersonalBrowserSocketError, .protocolViolation)
        }
    }

    func testAbnormalCloseAndBrokenFramesThrow() async throws {
        let away = ScriptedStream([upgraded + serverFrame(0x8, Data([0x03, 0xEB]) + Data("too slow".utf8))])
        let socket = try await PersonalBrowserSocket.open(away, path: "/v0/browser/attach", credential: "t", key: key, mask: mask, keepalive: false)
        await XCTAssertThrowsAsync(try await socket.receive()) { XCTAssertEqual($0 as? PersonalBrowserSocketError, .closed(code: 1003)) }

        // A continuation with nothing to continue.
        let orphan = ScriptedStream([upgraded + serverFrame(0x0, Data("x".utf8))])
        let second = try await PersonalBrowserSocket.open(orphan, path: "/v0/browser/attach", credential: "t", key: key, mask: mask, keepalive: false)
        await XCTAssertThrowsAsync(try await second.receive()) { XCTAssertEqual($0 as? PersonalBrowserSocketError, .protocolViolation) }

        // A message claiming more than any frame needs.
        var huge = Data([0x82, 127])
        for shift in stride(from: 56, through: 0, by: -8) { huge.append(UInt8((UInt64(64 << 20) >> UInt64(shift)) & 0xFF)) }
        let large = ScriptedStream([upgraded + huge])
        let third = try await PersonalBrowserSocket.open(large, path: "/v0/browser/attach", credential: "t", key: key, mask: mask, keepalive: false)
        await XCTAssertThrowsAsync(try await third.receive()) { XCTAssertEqual($0 as? PersonalBrowserSocketError, .tooLarge) }

        // The connection dropped mid-frame.
        let cut = ScriptedStream([upgraded + Data([0x81, 10, 1, 2])])
        let fourth = try await PersonalBrowserSocket.open(cut, path: "/v0/browser/attach", credential: "t", key: key, mask: mask, keepalive: false)
        await XCTAssertThrowsAsync(try await fourth.receive()) { XCTAssertEqual($0 as? PersonalBrowserSocketError, .protocolViolation) }
    }
}
