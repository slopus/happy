import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Opening a task from anywhere just works (Kirill): one the person left
/// joins them again, an archived one theirs to restore comes back and joins
/// them, one being archived waits for that to end, and only one they may
/// not restore reads as archived. A subtask's task is the one brought in,
/// and it is in their list from the moment it is asked for.
final class TaskAccessTests: XCTestCase {
    static let desktop = #"""
    {"cursor":"c","profile":{"userId":"u1"},"userSettings":[],"projects":[],"bots":[],
     "tasks":[{"id":"t_in","name":"In","status":"active","canArchive":true,"agent":{"id":"a_in","rootAgentId":"a_in","status":"idle","version":"1"}},
              {"id":"t_left","name":"Left","status":"active","canArchive":false,"agent":{"id":"a_left","rootAgentId":"a_left","status":"idle","version":"1",
                "subtasks":[{"id":"a_left_sub","rootAgentId":"a_left","parentAgentId":"a_left","subtask":true,"title":"Sub","status":"idle","version":"1"}]}},
              {"id":"t_mine","name":"Mine","status":"archived","canArchive":true,"agent":{"id":"a_mine","rootAgentId":"a_mine","status":"idle","version":"1","archivedAt":5}},
              {"id":"t_theirs","name":"Theirs","status":"archived","canArchive":false,"agent":{"id":"a_theirs","rootAgentId":"a_theirs","status":"idle","version":"1","archivedAt":5}},
              {"id":"t_going","name":"Going","status":"archiving","archivingAt":4,"canArchive":true,"agent":{"id":"a_going","rootAgentId":"a_going","status":"working","version":"1","archivingAt":4}}],
     "taskMemberships":[{"taskId":"t_in","orderKey":"a"},{"taskId":"t_mine","orderKey":"b"}],"surfaces":[]}
    """#

    private func decoded() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.desktop.utf8))
    }

    private func taskRows(_ desktop: DesktopSnapshot, brought: [String: Double] = [:]) -> [String] {
        SidebarRows.make(desktop, settings: [:], brought: brought).filter { $0.targetKind == "task" }.compactMap(\.targetId)
    }

    func testEachTaskSaysWhatOpeningItDoes() throws {
        let desktop = try decoded()
        func state(_ agentId: String) -> TaskAccess.State? { TaskAccess.of(agentId: agentId, in: desktop)?.state }
        XCTAssertEqual(state("a_in"), .member)
        XCTAssertEqual(state("a_left"), .join)
        XCTAssertEqual(state("a_mine"), .restore)
        XCTAssertEqual(state("a_theirs"), .locked)
        XCTAssertEqual(state("a_going"), .archiving)
        XCTAssertNil(state("a_bot"), "no task's conversation")
        XCTAssertTrue(TaskAccess.of(agentId: "a_going", in: desktop)?.mayRestore == true)
        XCTAssertFalse(TaskAccess.of(agentId: "a_theirs", in: desktop)?.writable ?? true)
        XCTAssertFalse(TaskAccess.of(agentId: "a_going", in: desktop)?.writable ?? true)
        XCTAssertTrue(TaskAccess.of(agentId: "a_mine", in: desktop)?.writable ?? false)
    }

    func testOnlyAnArchiveInProgressGetsAnotherOpeningDecision() {
        let member = TaskAccess(taskId: "t", state: .member)
        let left = TaskAccess(taskId: "t", state: .join)
        let archiving = TaskAccess(taskId: "t", state: .archiving)
        XCTAssertTrue(member.opens(after: nil))
        XCTAssertFalse(left.opens(after: member))
        XCTAssertFalse(left.opens(after: left))
        XCTAssertFalse(archiving.opens(after: member))
        var pending = member
        pending.pendingID = "pending"
        XCTAssertFalse(pending.opens(after: archiving))
        XCTAssertTrue(left.opens(after: archiving))
        XCTAssertTrue(TaskAccess(taskId: "t", state: .restore).opens(after: archiving))
    }

    /// A subtask's chat brings in its task.
    func testASubtaskSpeaksForItsTask() throws {
        let access = TaskAccess.of(agentId: "a_left_sub", in: try decoded())
        XCTAssertEqual(access, TaskAccess(taskId: "t_left", state: .join, mayRestore: false))
    }

    /// Asked for here, it counts as done until the server says; one still
    /// being archived takes nothing whatever was asked.
    func testOneBeingBroughtInIsAMemberUnlessStillBeingArchived() throws {
        let desktop = try decoded()
        let bringing: Set<String> = ["t_left", "t_mine", "t_going"]
        XCTAssertEqual(TaskAccess.of(agentId: "a_left", in: desktop, bringing: bringing)?.state, .member)
        XCTAssertEqual(TaskAccess.of(agentId: "a_mine", in: desktop, bringing: bringing)?.state, .member)
        XCTAssertEqual(TaskAccess.of(agentId: "a_going", in: desktop, bringing: bringing)?.state, .archiving)
    }

    /// The task opened is in the list at once, archived or not, first
    /// unless the person is in it already, until the server says.
    func testOneBeingBroughtInIsListedFirst() throws {
        let desktop = try decoded()
        XCTAssertEqual(taskRows(desktop), ["t_in"])
        XCTAssertEqual(taskRows(desktop, brought: ["t_left": 10]), ["t_left", "t_in"])
        XCTAssertEqual(taskRows(desktop, brought: ["t_mine": 10]), ["t_in", "t_mine"], "one they are in keeps its place")
        XCTAssertEqual(taskRows(desktop, brought: ["t_gone": 10]), ["t_in"], "one home doesn't hold lists nothing")
    }

    func testJoinsAndRestoresOfTasksAreBroughtInTheOverlay() {
        let overlay = IntentOverlay([
            Intent(kind: .join, target: "t_left", value: .object(["kind": "task"]), createdAt: 7),
            Intent(kind: .unarchive, target: "t_mine", value: .object(["kind": "task"]), createdAt: 8),
            Intent(kind: .join, target: "s1", value: .object(["kind": "surface"]), createdAt: 9),
        ])
        XCTAssertEqual(overlay.brought, ["t_left": 7, "t_mine": 8])
        XCTAssertEqual(overlay.restored, ["t_mine"])
    }

    /// A task an agent makes for the person (the Chief of Staff's
    /// `create_task`): `task.created` without `canArchive`, then their
    /// `task.joined`, then `agent.created`, and it is in their list.
    func testATaskAnAgentMakesForThePersonIsListed() throws {
        var desktop = try decoded()
        let created: JSONValue = .object(["type": "task.created", "payload": .object(["task": .object([
            "id": "t_new", "name": "Made for you", "status": "active", "ownerUserId": "u1", "creatorAgentId": "a_cos", "version": "1", "draft": .bool(false),
            "agent": .object(["id": "a_new", "rootAgentId": "a_new", "status": "idle", "version": "1", "canSendMessages": .bool(true)]),
        ])])])
        let joined: JSONValue = .object(["type": "task.joined", "payload": .object(["membership": .object([
            "taskId": "t_new", "userId": "u1", "orderKey": "0", "joinedAt": .number(1), "unread": .null, "returnedAt": .null,
        ])])])
        let agent: JSONValue = .object(["type": "agent.created", "payload": .object(["agent": .object(["id": "a_new", "rootAgentId": "a_new", "status": "idle", "version": "1"])])])
        XCTAssertEqual(HomeEvent.apply(created, to: &desktop), .applied)
        XCTAssertEqual(HomeEvent.apply(joined, to: &desktop), .applied)
        XCTAssertEqual(HomeEvent.apply(agent, to: &desktop), .unchanged)
        XCTAssertEqual(taskRows(desktop), ["t_new", "t_in"])
        XCTAssertEqual(TaskAccess.of(agentId: "a_new", in: desktop)?.state, .member)
    }

    // MARK: Routes

    private actor TaskServer: AgentTransport {
        struct Sent: Equatable { var method: String; var path: String; var ifMatch: String? }
        private(set) var sent: [Sent] = []
        var version = "v1"
        var conflicts = 0

        func setConflicts(_ count: Int) { conflicts = count }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            sent.append(Sent(method: method, path: path, ifMatch: headers["If-Match"]))
            switch (method, path) {
            case ("GET", "/v0/tasks/t1"):
                return HTTP1Response(status: 200, body: Data(#"{"task":{"id":"t1","version":"\#(version)"},"membership":null}"#.utf8))
            case ("POST", "/v0/tasks/t1/unarchive"):
                if conflicts > 0 || headers["If-Match"] != version {
                    conflicts = max(0, conflicts - 1)
                    version = "v\(sent.count)"
                    return HTTP1Response(status: 409, body: Data(#"{"error":"The task has changed.","code":"version_conflict"}"#.utf8))
                }
                return HTTP1Response(status: 200, body: Data(#"{"task":{"id":"t1"},"membership":null}"#.utf8))
            case ("POST", "/v0/tasks/t1/join"):
                return HTTP1Response(status: 200, body: Data(#"{"task":{"id":"t1"},"membership":{"taskId":"t1"}}"#.utf8))
            default:
                return HTTP1Response(status: 404)
            }
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }

    /// A join is the task's join; a restore names the version it restores,
    /// reads a newer one after losing a race, then joins.
    func testJoinsAndRestoresGoByTheTaskRoutes() async throws {
        let server = TaskServer()
        let client = AgentClient(transport: server, token: "t")
        try await SyncEngine.deliver(Intent(kind: .join, target: "t1", value: .object(["kind": "task"]), createdAt: 1), client: client)
        var sent = await server.sent
        XCTAssertEqual(sent.map { "\($0.method) \($0.path)" }, ["POST /v0/tasks/t1/join"])

        await server.setConflicts(1)
        try await SyncEngine.deliver(Intent(kind: .unarchive, target: "t1", value: .object(["kind": "task"]), createdAt: 2), client: client)
        sent = Array(await server.sent.dropFirst())
        XCTAssertEqual(sent.map { "\($0.method) \($0.path)" }, [
            "GET /v0/tasks/t1", "POST /v0/tasks/t1/unarchive", "GET /v0/tasks/t1", "POST /v0/tasks/t1/unarchive", "POST /v0/tasks/t1/join",
        ])
        XCTAssertEqual(sent[1].ifMatch, "v1")
        XCTAssertEqual(sent[3].ifMatch, "v3")
    }

    /// A Surface's join is still the Surface's.
    func testASurfaceJoinIsUnchanged() async throws {
        let server = TaskServer()
        let client = AgentClient(transport: server, token: "t")
        try? await SyncEngine.deliver(Intent(kind: .join, target: "s1", value: .object(["kind": "surface"]), createdAt: 1), client: client)
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/surfaces/s1/join"])
    }
}
