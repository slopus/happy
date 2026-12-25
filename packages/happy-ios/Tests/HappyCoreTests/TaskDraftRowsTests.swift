import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Draft tasks on home: a task the server keeps as a draft says "Draft" on
/// its row in Tasks, and its first message, heard as
/// `task.updated` with `draft: false`, makes it an ordinary row.
final class TaskDraftRowsTests: XCTestCase {
    private static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],"bots":[],
     "tasks":[
       {"id":"d1","name":"Untitled","draft":true,"agent":{"id":"d1-agent","workspaceId":"d1-work","status":"idle","lastActivityAt":3000}},
       {"id":"d2","name":"Second draft","draft":true,"agent":{"id":"d2-agent","workspaceId":"d2-work","status":"idle","lastActivityAt":2000}},
       {"id":"t1","name":"Published","agent":{"id":"t1-agent","workspaceId":"t1-work","status":"idle","lastActivityAt":1000}}],
     "taskMemberships":[{"taskId":"d1","orderKey":"a"},{"taskId":"d2","orderKey":"b"},{"taskId":"t1","orderKey":"c"}],
     "taskPins":{"revision":1,"groups":[]}}
    """#

    private func desktop() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
    }

    /// Tasks, the latest first: a server's `taskPins`, always empty now, is
    /// read as nothing.
    func testDraftRowsSayDraftInTasks() throws {
        let rows = SidebarRows.make(try desktop(), settings: [:])
        let byTarget = Dictionary(rows.compactMap { row in row.targetId.map { ($0, row) } }, uniquingKeysWith: { first, _ in first })
        XCTAssertEqual(byTarget["d1"]?.isDraft, true)
        XCTAssertEqual(byTarget["d2"]?.isDraft, true)
        XCTAssertEqual(byTarget["t1"]?.isDraft, false)
        XCTAssertEqual(rows.filter { $0.targetKind == "task" }.map(\.targetId), ["d1", "d2", "t1"])
        XCTAssertEqual(rows.filter { $0.kind == .section }.map(\.label), ["Bots", "Tasks"])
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

    private func created(_ id: String, draft: Bool, owner: String) -> JSONValue {
        .object(["type": .string("task.created"), "payload": .object(["task": .object([
            "id": .string(id), "name": .string("New"), "draft": .bool(draft), "ownerUserId": .string(owner),
            "agent": .object(["id": .string("\(id)-agent"), "workspaceId": .string("\(id)-work"), "status": .string("idle")]),
        ])])])
    }

    private func canEdit(_ id: String, in desktop: DesktopSnapshot) -> Bool? {
        SidebarRows.make(desktop, settings: [:]).first { $0.targetId == id }?.canEdit
    }

    /// Events carry no `canEdit` (it is the reader's): the person's own new
    /// task is theirs to rename and picture at once, not after the next read.
    func testAPersonsNewTaskIsTheirsToEdit() throws {
        var desktop = try desktop()
        desktop.taskMemberships?.append(contentsOf: [.init(taskId: "mine", orderKey: "d"), .init(taskId: "theirs", orderKey: "e")])
        XCTAssertEqual(HomeEvent.apply(created("mine", draft: false, owner: "me"), to: &desktop), .applied)
        XCTAssertEqual(HomeEvent.apply(created("theirs", draft: false, owner: "someone"), to: &desktop), .applied)
        XCTAssertEqual(canEdit("mine", in: desktop), true)
        XCTAssertNil(canEdit("theirs", in: desktop), "another member's waits for the server's word")
    }

    /// A draft's first message announces the task to the team with
    /// `task.created` again: what the server said of the reader's rights stays.
    func testAnnouncedAgainATaskKeepsWhatTheServerSaid() throws {
        for said in [true, false] {
            var desktop = try desktop()
            let index = try XCTUnwrap(desktop.tasks?.firstIndex { $0.id == "d1" })
            desktop.tasks?[index].canEdit = said
            desktop.tasks?[index].canArchive = said
            XCTAssertEqual(HomeEvent.apply(created("d1", draft: false, owner: said ? "someone" : "me"), to: &desktop), .applied)
            XCTAssertEqual(canEdit("d1", in: desktop), said)
            XCTAssertEqual(desktop.tasks?[index].canArchive, said)
        }
    }
}
