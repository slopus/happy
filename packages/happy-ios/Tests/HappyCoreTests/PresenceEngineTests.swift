import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Being in the app, and who else is, through the real engine and client:
/// what goes out on the viewers heartbeat and what the stream brings back.
final class PresenceEngineTests: XCTestCase {
    private actor Transport: AgentTransport {
        let capable: Bool
        let location: Bool
        private(set) var asked: [(method: String, path: String, body: JSONValue?)] = []
        private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
        init(capable: Bool, location: Bool = false) { self.capable = capable; self.location = location }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            asked.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
            if path == "/v0/bootstrap/desktop" {
                return .init(status: 200, body: Data(#"""
                {"cursor":"c1","profile":{"userId":null},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[],
                 "health":{"ready":true,"capabilities":{"presence":\#(capable),"viewersPresence":\#(capable),"userLocation":\#(location)}}}
                """#.utf8))
            }
            if path.hasPrefix("/v0/viewers/streams/") { return .init(status: 200, body: Data(#"{"targets":[]}"#.utf8)) }
            if path.hasPrefix("/v0/users?ids=") { return .init(status: 200, body: Data(#"{"users":[{"id":"olga","presence":{"online":true,"lastSeenAt":1},"status":null}]}"#.utf8)) }
            return .init(status: 404, body: Data("{}".utf8))
        }
        func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
            let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
            streams.append(continuation)
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"streamId\":\"s\(streams.count)\",\"resumed\":true,\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8))
            return .init(status: 200, body: body)
        }
        func emit(_ data: String) { streams.last?.yield(Data("id: c2\nevent: message\ndata: \(data)\n\n".utf8)) }
        func close() { streams.forEach { $0.finish() }; streams = [] }
        var said: [JSONValue?] { asked.filter { $0.path.hasPrefix("/v0/viewers/streams/") }.map(\.body) }
    }

    private func eventually(_ what: String, line: UInt = #line, _ check: () async -> Bool) async {
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(5))
        }
        XCTFail("never: \(what)", line: line)
    }

    func testTheAppInFrontIsSaidOnNoScreenAndAwayAsItLeaves() async {
        let transport = Transport(capable: true)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, connectionID: "server-1", streamHold: { _ in { } })
        await engine.viewers.setDevice(.phone)
        await engine.start()
        await eventually("in the app") { await transport.said.last == .some(["targets": [], "active": .bool(true), "deviceKind": "phone"]) }
        await engine.background()
        await eventually("away") { await transport.said.last == .some(["targets": [], "active": .bool(false), "deviceKind": "phone"]) }
        await engine.foreground()
        await eventually("back") { await transport.said.last == .some(["targets": [], "active": .bool(true), "deviceKind": "phone"]) }
        await engine.stop()
    }

    func testAServerThatKeepsLocationsIsToldWhichDevice() async {
        let transport = Transport(capable: true, location: true)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, connectionID: "server-1", streamHold: { _ in { } })
        await engine.viewers.setDevice(.phone, id: "device-1")
        var news = engine.environmentNews.watch().makeAsyncIterator()
        await engine.start()
        await eventually("in the app") { await transport.said.last == .some(["targets": [], "active": .bool(true), "deviceKind": "phone", "deviceId": "device-1"]) }
        let opened = await news.next()
        XCTAssertEqual(opened, .mine, "a new stream may have missed some")
        await transport.emit(#"{"type":"user_environment.current.updated","payload":{}}"#)
        let moved = await news.next()
        XCTAssertEqual(moved, .mine)
        await engine.stop()
    }

    func testAnOlderServerHearsNothingWithNothingShown() async {
        let transport = Transport(capable: false)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, connectionID: "server-1")
        await engine.viewers.setDevice(.phone)
        await engine.start()
        await eventually("home read") { await transport.asked.contains { $0.path == "/v0/bootstrap/desktop" } }
        try? await Task.sleep(for: .milliseconds(300))
        let said = await transport.said.count
        XCTAssertEqual(said, 0)
        await engine.stop()
    }

    func testAFlipOnTheStreamReachesWhoWatches() async {
        let transport = Transport(capable: true)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "test"), directory: nil, connectionID: "server-1")
        await engine.start()
        for await home in await engine.snapshots() where home.live { break }
        var olga = await engine.presence.watch("olga").makeAsyncIterator()
        let first = await olga.next()
        XCTAssertEqual(first?.presence?.online, true)
        await transport.emit(#"{"cursor":"c2","type":"presence.updated","occurredAt":9,"payload":{"userId":"olga","online":false,"lastSeenAt":9}}"#)
        let left = await olga.next()
        XCTAssertEqual(left?.presence, Presence(online: false, lastSeenAt: 9))
        await engine.stop()
    }
}
