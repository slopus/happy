import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Private tasks on home: a task the server keeps `private` wears it on its
/// row with its self-destruct time, one its agent makes private hears it as
/// `task.updated`, and `task.deleted` takes it off for good.
final class PrivateTaskRowsTests: XCTestCase {
    private static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],"bots":[],
     "tasks":[
       {"id":"p1","name":"Secret","private":true,"selfDestructAt":5000,"agent":{"id":"p1-agent","workspaceId":"p1-work","status":"idle","lastActivityAt":3000}},
       {"id":"t1","name":"Shared","agent":{"id":"t1-agent","workspaceId":"t1-work","status":"idle","lastActivityAt":1000}}],
     "taskMemberships":[{"taskId":"p1","orderKey":"a"},{"taskId":"t1","orderKey":"b"}],
     "taskPins":{"revision":1,"groups":[]}}
    """#

    private func desktop() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
    }

    private func row(_ taskId: String, in desktop: DesktopSnapshot) -> Row? {
        SidebarRows.make(desktop, settings: [:]).first { $0.targetId == taskId }
    }

    func testAPrivateRowWearsItsTimer() throws {
        let desktop = try desktop()
        XCTAssertEqual(row("p1", in: desktop)?.isPrivate, true)
        XCTAssertEqual(row("p1", in: desktop)?.selfDestructAt, 5000)
        XCTAssertEqual(row("t1", in: desktop)?.isPrivate, false)
        XCTAssertNil(row("t1", in: desktop)?.selfDestructAt)
    }

    func testItsAgentMakesItPrivateLive() throws {
        var desktop = try desktop()
        let event: JSONValue = .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("t1"), "changes": .object(["private": .bool(true), "updatedAt": .number(4000)]),
        ])])
        XCTAssertEqual(HomeEvent.apply(event, to: &desktop), .applied)
        XCTAssertEqual(row("t1", in: desktop)?.isPrivate, true)
    }

    func testTheTimerIsSetAndCleared() throws {
        var desktop = try desktop()
        let cleared: JSONValue = .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("p1"), "changes": .object(["selfDestructAt": .null]),
        ])])
        XCTAssertEqual(HomeEvent.apply(cleared, to: &desktop), .applied)
        XCTAssertNil(row("p1", in: desktop)?.selfDestructAt)
        let set: JSONValue = .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("p1"), "changes": .object(["selfDestructAt": .number(9000)]),
        ])])
        XCTAssertEqual(HomeEvent.apply(set, to: &desktop), .applied)
        XCTAssertEqual(row("p1", in: desktop)?.selfDestructAt, 9000)
    }

    func testDeletedIsGoneWithItsMembership() throws {
        var desktop = try desktop()
        let event: JSONValue = .object(["type": .string("task.deleted"), "payload": .object(["taskId": .string("p1")])])
        XCTAssertEqual(HomeEvent.apply(event, to: &desktop), .applied)
        XCTAssertNil(desktop.tasks?.first { $0.id == "p1" })
        XCTAssertNil(desktop.taskMemberships?.first { $0.taskId == "p1" })
        XCTAssertNil(row("p1", in: desktop))
    }

    /// Work kept before Private: shared, no timer.
    func testAChoiceKeptBeforePrivateReadsShared() throws {
        let choice = try JSONDecoder().decode(NewTask.Choice.self, from: Data(#"{"kind":"task","name":""}"#.utf8))
        XCTAssertEqual(choice, NewTask.Choice())
        XCTAssertEqual(NewTask.Choice(kind: .bot, isPrivate: true, selfDestructAfterMs: 1).privacy, .init(isPrivate: false, selfDestructAfterMs: nil))
        XCTAssertEqual(NewTask.Choice(isPrivate: false, selfDestructAfterMs: 1).privacy, .init(isPrivate: false, selfDestructAfterMs: nil))
    }
}
