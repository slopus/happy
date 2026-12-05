import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A Happy Cloud server has no workspaces (happy-cluster 879dff0ad): its
/// bootstrap leaves out `workspaces`, its agents `workspaceId`, and every
/// `/v0/workspaces` route is gone. Home still reads it, its bots and tasks
/// are their own rows, and nothing under `/v0/projects` or
/// `/v0/workspaces` is ever asked of it.
final class CloudBootstrapWithoutWorkspacesTests: XCTestCase {
    static let desktop = #"""
    {"cursor":"c","profile":{"userId":"u1"},"userSettings":[],"projects":[],
     "bots":[{"id":"bot_cloud","name":"Chief of Staff","systemKey":"chief_of_staff","status":"active","agent":{"id":"agentbot","rootAgentId":"agentbot","status":"idle",
       "compute":{"type":"computer","computerId":"cmp_1"},
       "subtasks":[{"id":"agentsub","rootAgentId":"agentbot","parentAgentId":"agentbot","title":"Subtask","status":"working","compute":{"type":"none"}}]}}],
     "tasks":[{"id":"task_cloud","name":"Fix the bootstrap","status":"active","ownerUserId":"u1","agent":{"id":"agenttask","rootAgentId":"agenttask","title":"Fix","status":"idle","compute":{"type":"none"}}},
              {"id":"task_other","name":"Someone else's","status":"active","agent":{"id":"agentother","rootAgentId":"agentother","status":"idle"}}],
     "taskMemberships":[{"taskId":"task_cloud","orderKey":"a"}],"surfaces":[],
     "archivedAgents":[{"id":"agent_old","rootAgentId":"agent_gone","status":"idle","archivedAt":1}]}
    """#

    func testABootstrapWithoutWorkspacesDecodesWithItsAgentsTasksAndBots() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.desktop.utf8))
        XCTAssertEqual(desktop.workspaces, [])
        XCTAssertEqual(desktop.bots?.map(\.id), ["bot_cloud"])
        XCTAssertEqual(desktop.bots?.first?.agent?.subtasks?.map(\.id), ["agentsub"])
        XCTAssertEqual(desktop.bots?.first?.agent?.subtasks?.first?.rootAgentId, "agentbot")
        XCTAssertEqual(desktop.tasks?.map(\.id), ["task_cloud", "task_other"])
        XCTAssertEqual(desktop.tasks?.first?.agent?.id, "agenttask")
        XCTAssertNil(desktop.tasks?.first?.agent?.workspaceId)
        XCTAssertEqual(desktop.archivedAgents?.map(\.id), ["agent_old"])
    }

    /// The bot's and the task's rows are keyed by their own IDs; the bot's
    /// subtask is under the bot's row; no row names a workspace.
    func testRowsAreTheBotsAndTasksOwn() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.desktop.utf8))
        let rows = SidebarRows.make(desktop, settings: [:])
        let bot = try XCTUnwrap(rows.firstIndex { $0.agentId == "agentbot" })
        XCTAssertEqual(rows[bot].id, "bot:bot_cloud")
        XCTAssertEqual(rows[bot].targetId, "bot_cloud")
        XCTAssertEqual(rows[bot + 1].agentId, "agentsub", "the subtask is under its bot")
        XCTAssertEqual(rows[bot + 1].depth, rows[bot].depth + 1)
        let task = try XCTUnwrap(rows.first { $0.agentId == "agenttask" })
        XCTAssertEqual(task.id, "task:task_cloud")
        XCTAssertEqual(task.targetId, "task_cloud")
        XCTAssertEqual(rows.compactMap(\.workspaceId), [])
        XCTAssertEqual(SidebarRows.unjoinedTasks(desktop).map(\.targetId), ["task_other"])
    }

    /// A cloud root agent created alone is its bot's or task's, whose own
    /// event places it: home isn't read again for it.
    func testACloudRootAgentCreatedAloneIsNotARereadOfHome() throws {
        var desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.desktop.utf8))
        let event: JSONValue = .object(["type": .string("agent.created"), "payload": .object([
            "agent": .object(["id": .string("agent_new"), "rootAgentId": .string("agent_new"), "status": .string("idle")]),
        ])])
        XCTAssertEqual(HomeEvent.apply(event, to: &desktop), .unchanged)
    }

    /// Loading home, opening the bot and the task, a file link, a page in
    /// the agent's network and the task's changes ask nothing under
    /// `/v0/projects` or `/v0/workspaces`; the file is read from the
    /// agent's own route on its computer, and a task is made with no
    /// `workspaceId`.
    func testNothingAsksForAProjectOrWorkspace() async throws {
        let server = CloudServer()
        let client = AgentClient(transport: server, token: "t", signsIn: true)
        let engine = SyncEngine(client: client, directory: nil, cloud: true)
        await engine.start()
        var snapshots = await engine.snapshots().makeAsyncIterator()
        for _ in 0..<500 {
            guard let snapshot = await snapshots.next() else { break }
            if snapshot.live, snapshot.rows.contains(where: { $0.agentId == "agenttask" }) { break }
        }
        for agentId in ["agentbot", "agenttask"] {
            let chat = Conversation(client: client, store: engine.spaces, agentId: agentId)
            await chat.start()
            try await Task.sleep(for: .milliseconds(200))
            await chat.stop()
        }

        let file = await client.linkedFile(HappyLink.File(target: .agent("agentsub"), path: "app/a.txt"))
        XCTAssertEqual(file, .file(FileViewer.decode(base64: Data("hi".utf8).base64EncodedString())))
        let noCompute = await client.linkedFile(HappyLink.File(target: .agent("agenttask"), path: "a.txt"))
        XCTAssertEqual(noCompute, .noCompute)
        let workspaceFile = await client.linkedFile(HappyLink.File(target: .workspace("ws"), path: "a.txt"))
        XCTAssertEqual(workspaceFile, .unavailable)
        let route = try await client.agentRoute("agentbot")
        XCTAssertEqual(route.network, .network("net_1"))
        let git = try await client.workspaceGit("ws")
        XCTAssertNil(git)
        _ = try await client.createTask(Identity.make(), mutationId: "m1")
        await engine.stop()

        let paths = await server.paths
        XCTAssertEqual(paths.filter { $0.hasPrefix("/v0/projects") || $0.hasPrefix("/v0/workspaces") }, [])
        XCTAssertTrue(paths.contains("/v0/bootstrap/desktop"))
        XCTAssertTrue(paths.contains("/v0/agents/agentsub/file?computerId=cmp_1&path=app%2Fa.txt"), "\(paths)")
        XCTAssertFalse(paths.contains { $0.hasPrefix("/v0/agents/agenttask/file") }, "a task with no compute was asked for a file")
        XCTAssertTrue(paths.contains("/v0/agents/agentbot/proxy"))
        let created = await server.created
        XCTAssertNotNil(created)
        XCTAssertNil(created?["workspaceId"], "a task was made with a workspace")
    }
}

/// A Happy Cloud server: `CloudBootstrapWithoutWorkspacesTests.desktop`,
/// its agents, their files and proxies; every other route `404`, as the
/// gone workspace routes are. It records every path asked.
private actor CloudServer: AgentTransport {
    private(set) var paths: [String] = []
    private(set) var created: JSONValue?

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        paths.append(path)
        func json(_ text: String, status: Int = 200) -> HTTP1Response { .init(status: status, body: Data(text.utf8)) }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        switch route {
        case "/v0/bootstrap/desktop":
            return json(CloudBootstrapWithoutWorkspacesTests.desktop)
        case "/v0/agents/agentsub":
            return json(#"{"agent":{"id":"agentsub","rootAgentId":"agentbot","parentAgentId":"agentbot","status":"idle","compute":{"type":"none"}}}"#)
        case "/v0/agents/agentbot":
            return json(#"{"agent":{"id":"agentbot","rootAgentId":"agentbot","status":"idle","compute":{"type":"computer","computerId":"cmp_1"}}}"#)
        case "/v0/agents/agenttask":
            return json(#"{"agent":{"id":"agenttask","rootAgentId":"agenttask","status":"idle","compute":{"type":"none"}}}"#)
        case "/v0/agents/agentsub/file":
            return json(#"{"content":"\#(Data("hi".utf8).base64EncodedString())","hash":"h"}"#)
        case "/v0/agents/agentbot/proxy":
            return json(#"{"networkId":"net_1","destinations":"loopback"}"#)
        case "/v0/tasks":
            created = body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
            return json(#"{"task":{"id":"t","agent":{"id":"agent_made","rootAgentId":"agent_made","status":"idle"}}}"#, status: 201)
        case let route where route.hasSuffix("/bootstrap"):
            let id = route.split(separator: "/")[2]
            return json(#"{"agent":{"id":"\#(id)","rootAgentId":"\#(id)","status":"idle"},"pending":[]}"#)
        case let route where route.hasSuffix("/messages"):
            return json(#"{"runs":[],"hasMore":false}"#)
        default:
            return json(#"{"error":"Not found."}"#, status: 404)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        paths.append(path)
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c\",\"gap\":true}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func reset() {}
    func close() {}
}
