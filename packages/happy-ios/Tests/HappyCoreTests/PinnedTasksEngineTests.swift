import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A server with pins, as happy-cluster answers its routes: each change
/// answers the whole state, one revision on.
private actor PinServer: AgentTransport {
    var value = try! JSONDecoder().decode(JSONValue.self, from: Data(PinnedTasksTests.fixture.utf8))
    var pins: TaskPins
    /// What each change sent: method, path and body.
    var heard: [(String, String, JSONValue)] = []
    var refuse = false

    init() {
        pins = try! JSONDecoder().decode(DesktopSnapshot.self, from: Data(PinnedTasksTests.fixture.utf8)).taskPins!
    }

    func refuseChanges() { refuse = true }
    func changes() -> [(String, String, JSONValue)] { heard }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/bootstrap/desktop" {
            var object = value.objectValue!
            object["taskPins"] = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(pins))
            return .init(status: 200, body: try JSONEncoder().encode(JSONValue.object(object)))
        }
        guard path.hasSuffix("/pin") || path.hasSuffix("/unpin") || path.hasPrefix("/v0/task-pin-groups/") else { return .init(status: 404, body: Data("{}".utf8)) }
        let sent = try body.map { try JSONDecoder().decode(JSONValue.self, from: $0) } ?? .null
        heard.append((method, path, sent))
        if refuse { return .init(status: 409, body: Data(#"{"error":"That group is full.","code":"conflict"}"#.utf8)) }
        let parts = path.split(separator: "/").map(String.init)
        let change: PinChange
        switch (method, parts.last ?? "") {
        case ("POST", "unpin"): change = .unpin(taskId: parts[2])
        case ("POST", "pin"):
            if let group = sent["newGroup"], let id = group["id"]?.stringValue {
                change = .pin(taskId: parts[2], groupId: id, afterTaskId: nil,
                              newGroup: .init(id: id, name: group["name"]?.stringValue ?? "", afterGroupId: group["afterGroupId"]?.stringValue))
            } else {
                change = .pin(taskId: parts[2], groupId: sent["groupId"]?.stringValue ?? "", afterTaskId: sent["afterTaskId"]?.stringValue, newGroup: nil)
            }
        case ("DELETE", _): change = .delete(groupId: parts[2])
        case ("POST", "reorder"): change = .move(groupId: parts[2], afterGroupId: sent["afterGroupId"]?.stringValue)
        default: change = .edit(groupId: parts[2], name: sent["name"]?.stringValue, icon: nil, collapsed: sent["collapsed"]?.boolValue)
        }
        var returned: [String: Double] = [:]
        let next = pins.applying(change, now: 1, returned: &returned)
        if next != pins { pins = next; pins.revision += 1 }
        return .init(status: 200, body: try JSONEncoder().encode(["taskPins": pins]))
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":true,\"gap\":false}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func close() {}
}

/// The engine's half: a change shows at once, goes to its route under its
/// intent's ID, and the server's answer replaces what was held.
final class PinnedTasksEngineTests: XCTestCase {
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

    private static func recent(_ snapshot: HomeSnapshot) -> [String] {
        guard let start = snapshot.rows.firstIndex(where: { $0.id == "direct:recent" }) else { return [] }
        return snapshot.rows[(start + 1)...].prefix { $0.kind != .separator }.filter { $0.depth == 0 }.map(\.label)
    }

    func testAnUnpinIsOnTopOfRecentAtOnceAndTheAnswerIsKept() async throws {
        let server = PinServer()
        let engine = SyncEngine(client: AgentClient(transport: server, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        let first = try await wait(engine) { $0.live && $0.loaded && !$0.syncing }
        XCTAssertEqual(first.taskPins?.revision, 7)
        XCTAssertEqual(Self.recent(first), ["Three"])
        let enqueued = await engine.changePins(.unpin(taskId: "t1"))
        let intent = try XCTUnwrap(enqueued)
        // On top though Three did something later: it came back just now.
        let answered = try await wait(engine) { $0.taskPins?.revision == 8 }
        XCTAssertEqual(Self.recent(answered), ["One", "Three"])
        XCTAssertEqual(answered.taskPins?.groups.first?.tasks.map(\.taskId), ["t2"])
        let heard = await server.changes()
        XCTAssertEqual(heard.count, 1)
        XCTAssertEqual(heard.first?.0, "POST")
        XCTAssertEqual(heard.first?.1, "/v0/tasks/t1/unpin")
        XCTAssertEqual(heard.first?.2, .object(["mutationId": .string(intent.id)]))
        await engine.stop()
    }

    func testANewGroupNamesItsOwnIDAndAMovedGroupStaysMoved() async throws {
        let server = PinServer()
        let engine = SyncEngine(client: AgentClient(transport: server, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded && !$0.syncing }
        await engine.changePins(.pin(taskId: "t3", groupId: "gnew", afterTaskId: nil, newGroup: .init(id: "gnew", name: "New", afterGroupId: "gsomeday")))
        let shown = try await wait(engine) { $0.taskPins?.revision == 8 }
        XCTAssertEqual(shown.taskPins?.groups.map(\.id), ["glaunch", "gsomeday", "gnew"])
        XCTAssertTrue(shown.rows.contains { $0.id == "pin-group:gnew" && $0.label == "New" })
        XCTAssertEqual(Self.recent(shown), [])
        let made = await server.changes()
        XCTAssertEqual(made.first?.2["newGroup"]?["id"], .string("gnew"))
        // Carried above Launch, as the list tells it.
        await engine.reorder(.init(kind: "pinGroup", id: "gnew", afterId: nil))
        let moved = try await wait(engine) { $0.taskPins?.revision == 9 }
        XCTAssertEqual(moved.taskPins?.groups.map(\.id), ["gnew", "glaunch", "gsomeday"])
        let reordered = await server.changes()
        XCTAssertEqual(reordered.last?.1, "/v0/task-pin-groups/gnew/reorder")
        await engine.stop()
    }

    func testARefusedChangeGoesBackAndSaysWhy() async throws {
        let server = PinServer()
        let engine = SyncEngine(client: AgentClient(transport: server, token: "test"), directory: nil, rereadInterval: .zero)
        await engine.start()
        _ = try await wait(engine) { $0.live && $0.loaded && !$0.syncing }
        await server.refuseChanges()
        await engine.changePins(.edit(groupId: "glaunch", name: "Renamed", icon: nil, collapsed: nil))
        let renamed = try await wait(engine) { $0.taskPins?.groups.first?.name == "Renamed" || $0.notice != nil }
        XCTAssertTrue(renamed.rows.contains { $0.label == "Renamed" } || renamed.notice != nil)
        let back = try await wait(engine) { $0.notice != nil && $0.taskPins?.groups.first?.name == "Launch" }
        XCTAssertEqual(back.notice, "That group is full.")
        XCTAssertEqual(back.taskPins?.groups.first?.name, "Launch")
        XCTAssertTrue(back.rows.contains { $0.id == "pin-group:glaunch" && $0.label == "Launch" })
        await engine.stop()
    }
}
