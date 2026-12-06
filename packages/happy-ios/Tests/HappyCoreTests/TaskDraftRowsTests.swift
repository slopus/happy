import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Draft tasks on home: a task the server keeps as a draft says "Draft" on
/// its row, in Recent or in a group, and its first message, heard as
/// `task.updated` with `draft: false`, makes it an ordinary row.
final class TaskDraftRowsTests: XCTestCase {
    private static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],"bots":[],
     "tasks":[
       {"id":"d1","name":"Untitled","draft":true,"agent":{"id":"d1-agent","workspaceId":"d1-work","status":"idle","lastActivityAt":3000}},
       {"id":"d2","name":"Pinned draft","draft":true,"agent":{"id":"d2-agent","workspaceId":"d2-work","status":"idle","lastActivityAt":2000}},
       {"id":"t1","name":"Published","agent":{"id":"t1-agent","workspaceId":"t1-work","status":"idle","lastActivityAt":1000}}],
     "taskMemberships":[{"taskId":"d1","orderKey":"a"},{"taskId":"d2","orderKey":"b"},{"taskId":"t1","orderKey":"c"}],
     "taskPins":{"revision":1,"groups":[{"id":"g","name":"Launch","collapsed":false,"createdAt":1,"updatedAt":1,
        "tasks":[{"taskId":"d2","pinnedAt":5}]}]}}
    """#

    private func desktop() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
    }

    func testDraftRowsSayDraftInRecentAndInGroups() throws {
        let rows = SidebarRows.make(try desktop(), settings: [:])
        let byTarget = Dictionary(rows.compactMap { row in row.targetId.map { ($0, row) } }, uniquingKeysWith: { first, _ in first })
        XCTAssertEqual(byTarget["d1"]?.isDraft, true)
        XCTAssertEqual(byTarget["d1"]?.pinGroupId, nil, "a draft not in a group stands in Recent")
        XCTAssertEqual(byTarget["d1"]?.pinnable, true, "a draft can be moved into a group")
        XCTAssertEqual(byTarget["d2"]?.isDraft, true)
        XCTAssertEqual(byTarget["d2"]?.pinGroupId, "g")
        XCTAssertEqual(byTarget["t1"]?.isDraft, false)
    }

    func testTheFirstMessagePublishesTheRow() throws {
        var desktop = try desktop()
        let event: JSONValue = .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("d1"), "changes": .object(["draft": .bool(false), "updatedAt": .number(4000)]),
        ])])
        XCTAssertEqual(HomeEvent.apply(event, to: &desktop), .applied)
        XCTAssertEqual(desktop.tasks?.first { $0.id == "d1" }?.draft, false)
        let row = SidebarRows.make(desktop, settings: [:]).first { $0.targetId == "d1" }
        XCTAssertEqual(row?.isDraft, false)
    }

    func testANewDraftArrivesWhole() throws {
        var desktop = try desktop()
        let event: JSONValue = .object(["type": .string("task.created"), "payload": .object(["task": .object([
            "id": .string("d3"), "name": .string("Untitled"), "draft": .bool(true), "ownerUserId": .string("me"),
            "agent": .object(["id": .string("d3-agent"), "workspaceId": .string("d3-work"), "status": .string("idle")]),
        ])])])
        XCTAssertEqual(HomeEvent.apply(event, to: &desktop), .applied)
        let task = desktop.tasks?.first { $0.id == "d3" }
        XCTAssertEqual(task?.draft, true)
        XCTAssertEqual(task?.canArchive, true, "the person may discard their own draft")
    }
}
