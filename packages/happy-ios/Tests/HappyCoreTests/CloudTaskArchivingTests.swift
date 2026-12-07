import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Happy Cloud archives a task in two steps (happy-agent API.md, e5d8d02bd):
/// the task is `"archiving"` with `archivingAt` while its agent cleans up
/// after itself (`archivingAt` on the agent too, and it works meanwhile),
/// then `"archived"`. Archiving counts as archived: the task and any
/// subtask being archived leave home at once and never come back while
/// the cleanup runs.
final class CloudTaskArchivingTests: XCTestCase {
    static let desktop = #"""
    {"cursor":"c","profile":{"userId":"u1"},"userSettings":[],"projects":[],
     "bots":[{"id":"bot_cloud","name":"Chief of Staff","systemKey":"chief_of_staff","status":"active","agent":{"id":"agentbot","rootAgentId":"agentbot","status":"idle","version":"1",
       "subtasks":[{"id":"agentsub","rootAgentId":"agentbot","parentAgentId":"agentbot","title":"Subtask","status":"working","version":"1"}]}}],
     "tasks":[{"id":"task_live","name":"Live","status":"active","ownerUserId":"u1","agent":{"id":"agentlive","rootAgentId":"agentlive","status":"idle","version":"1"}},
              {"id":"task_gone","name":"Cleaning up","status":"archiving","archivingAt":1700000000000,"archivedAt":null,"ownerUserId":"u1",
               "agent":{"id":"agentgone","rootAgentId":"agentgone","status":"working","version":"1","archivingAt":1700000000000,"archivedAt":null,"canSendMessages":false}},
              {"id":"task_other","name":"Someone else's","status":"archiving","archivingAt":1700000000000,"agent":{"id":"agentother","rootAgentId":"agentother","status":"working"}}],
     "taskMemberships":[{"taskId":"task_live","orderKey":"a"},{"taskId":"task_gone","orderKey":"b"},{"taskId":"task_new","orderKey":"c"}],"surfaces":[]}
    """#

    private func decoded() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.desktop.utf8))
    }

    private func taskRows(_ desktop: DesktopSnapshot) -> [String] {
        SidebarRows.make(desktop, settings: [:]).filter { $0.targetKind == "task" }.compactMap(\.targetId)
    }

    func testAnArchivingTaskDecodesAndCountsAsArchived() throws {
        let desktop = try decoded()
        let gone = try XCTUnwrap(desktop.tasks?.first { $0.id == "task_gone" })
        XCTAssertEqual(gone.status, "archiving")
        XCTAssertEqual(gone.archivingAt, 1_700_000_000_000)
        XCTAssertTrue(gone.isArchived)
        XCTAssertEqual(gone.agent?.archivingAt, 1_700_000_000_000)
        XCTAssertNil(gone.agent?.archivedAt)
        XCTAssertTrue(gone.agent?.isArchived == true)
        XCTAssertFalse(try XCTUnwrap(desktop.tasks?.first).isArchived)
    }

    /// Its agent at work on the cleanup brings back neither its row nor an
    /// unjoined row for one the person isn't in.
    func testHomeListsNoArchivingTask() throws {
        let desktop = try decoded()
        XCTAssertEqual(taskRows(desktop), ["task_live"])
        XCTAssertEqual(SidebarRows.unjoinedTasks(desktop).map(\.targetId), [])
        XCTAssertNil(SidebarRows.recentAgents(desktop, returned: [:])["agentgone"] ?? nil)
    }

    /// `task.updated` saying the archive began is applied where it lands,
    /// and the row goes; the second saying it ended keeps it gone.
    func testTaskUpdatedArchivingIsAppliedAndHidesTheTask() throws {
        var desktop = try decoded()
        let began: JSONValue = .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("task_live"), "previousVersion": .string("1"), "version": .string("2"),
            "changes": .object(["status": .string("archiving"), "archivingAt": .number(1_700_000_000_500), "updatedAt": .number(1_700_000_000_500)]),
        ])])
        XCTAssertEqual(HomeEvent.apply(began, to: &desktop), .applied)
        XCTAssertEqual(desktop.tasks?.first?.archivingAt, 1_700_000_000_500)
        XCTAssertEqual(taskRows(desktop), [])
        let ended: JSONValue = .object(["type": .string("task.updated"), "payload": .object([
            "taskId": .string("task_live"), "previousVersion": .string("2"), "version": .string("3"),
            "changes": .object(["status": .string("archived"), "archivedAt": .number(1_700_000_001_000), "archivingAt": .null]),
        ])])
        XCTAssertEqual(HomeEvent.apply(ended, to: &desktop), .applied)
        XCTAssertNil(desktop.tasks?.first?.archivingAt)
        XCTAssertEqual(taskRows(desktop), [])
    }

    /// The agent's own `agent.updated` may come first: its row goes on it,
    /// and the cleanup's status moves after it don't bring it back.
    func testAgentUpdatedArchivingHidesItsTaskAndItsCleanupKeepsItHidden() throws {
        let desktop = try decoded()
        let began: JSONValue = .object([
            "agentId": .string("agentlive"), "previousVersion": .string("1"), "version": .string("2"),
            "changes": .object(["archivingAt": .number(1_700_000_000_500), "canSendMessages": .bool(false)]),
        ])
        guard case .applied(let archiving) = AgentUpdate.apply(began, to: desktop) else { return XCTFail("not applied") }
        XCTAssertEqual(archiving.tasks?.first?.agent?.archivingAt, 1_700_000_000_500)
        XCTAssertEqual(taskRows(archiving), [])
        let working: JSONValue = .object([
            "agentId": .string("agentlive"), "previousVersion": .string("2"), "version": .string("3"),
            "changes": .object(["status": .string("working"), "updatedAt": .number(1_700_000_000_600)]),
        ])
        guard case .applied(let cleaning) = AgentUpdate.apply(working, to: archiving) else { return XCTFail("not applied") }
        XCTAssertEqual(taskRows(cleaning), [])
        XCTAssertNotEqual(SidebarRows.Drawn(try XCTUnwrap(desktop.tasks?.first?.agent)).archived, SidebarRows.Drawn(try XCTUnwrap(archiving.tasks?.first?.agent)).archived,
                          "the row's going is drawn")
    }

    /// A subtask whose archive began leaves the tree under its bot.
    func testAnArchivingSubtaskLeavesTheTree() throws {
        let desktop = try decoded()
        XCTAssertTrue(SidebarRows.make(desktop, settings: [:]).contains { $0.agentId == "agentsub" })
        let began: JSONValue = .object([
            "agentId": .string("agentsub"), "previousVersion": .string("1"), "version": .string("2"),
            "changes": .object(["archivingAt": .number(1_700_000_000_500), "canSendMessages": .bool(false)]),
        ])
        guard case .applied(let next) = AgentUpdate.apply(began, to: desktop) else { return XCTFail("not applied") }
        XCTAssertFalse(SidebarRows.make(next, settings: [:]).contains { $0.agentId == "agentsub" })
        XCTAssertEqual(Rows.activity(try XCTUnwrap(next.bots?.first?.agent)), .none, "its cleanup isn't its bot's work")
    }

    /// The bots' and tasks' composed trees leave an archiving subtask out,
    /// read whole or told by an update.
    func testAnArchivingSubtaskIsNotUnderItsParent() {
        var agents = Agents()
        agents.absorb(.object([
            "id": .string("t"), "version": .string("1"),
            "subtasks": .array([
                .object(["id": .string("a"), "version": .string("1"), "archivedAt": .null, "archivingAt": .null]),
                .object(["id": .string("b"), "version": .string("1"), "archivedAt": .null, "archivingAt": .number(1)]),
                .object(["id": .string("c"), "parentAgentId": .string("t"), "version": .string("1")]),
            ]),
        ]))
        XCTAssertEqual(agents.children["t"], ["a", "c"])
        XCTAssertTrue(agents.update(agentId: "c", previousVersion: "1", version: "2", changes: ["archivingAt": .number(2), "canSendMessages": .bool(false)]))
        XCTAssertEqual(agents.children["t"], ["a"])
        XCTAssertTrue(agents.update(agentId: "c", previousVersion: "2", version: "3", changes: ["status": .string("working")]))
        XCTAssertEqual(agents.children["t"], ["a"])
    }

    /// A session's detail counts a child cleaning up as settled, not running.
    func testAnArchivingChildIsNotRunning() throws {
        let json = #"{"id":"c","status":"working","archivingAt":1}"#
        let agent = try JSONDecoder().decode(AgentWire.DetailAgent.self, from: Data(json.utf8))
        XCTAssertEqual(agent.archivingAt, 1)
    }
}
