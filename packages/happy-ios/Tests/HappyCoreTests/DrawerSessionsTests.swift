import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// The phone drawer's Sessions (`Drawer.sessions`): a card per project of
/// conversations only, the project's own first and then each worktree's,
/// the first of each wearing the project's face or the branch, and the
/// drawer's row for it only while there are any.
final class DrawerSessionsTests: XCTestCase {
    static let fixture = #"""
    {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],
     "projects":[
       {"id":"p1","name":"App","status":"active","orderKey":"a","avatar":{"kind":"home"},"agents":[
         {"id":"root","workspaceId":"p1","title":"Root chat","status":"idle","activityAt":1700000060000,"subtasks":[
           {"id":"root-sub","workspaceId":"p1","parentAgentId":"root","title":"Root's subtask","status":"idle","activityAt":1700009000000}]},
         {"id":"root-sub","workspaceId":"p1","parentAgentId":"root","title":"Root's subtask","status":"idle","activityAt":1700009000000},
         {"id":"untitled","workspaceId":"p1","status":"working","activityAt":1700000300000},
         {"id":"gone","workspaceId":"p1","title":"Archived","status":"idle","activityAt":1700009900000,"archivedAt":1700009900000}]},
       {"id":"p2","name":"Docs","status":"active","orderKey":"b","agents":[
         {"id":"docs-b","workspaceId":"p2","title":"Docs B","status":"idle","activityAt":1700000300000,"unread":{"at":1}},
         {"id":"docs-a","workspaceId":"p2","title":"Docs A","status":"idle","activityAt":1700000310000}]},
       {"id":"p3","name":"Old","status":"archived","orderKey":"c","agents":[
         {"id":"old","workspaceId":"p3","title":"Old chat","status":"idle","activityAt":1700009999000}]}],
     "workspaces":[
       {"id":"p1","projectId":"p1","name":"App","kind":"root","status":"active","orderKey":"0","agents":[]},
       {"id":"p2","projectId":"p2","name":"trunk","kind":"root","status":"active","orderKey":"0","agents":[]},
       {"id":"w1","projectId":"p1","parentId":"p1","name":"feature","kind":"worktree","status":"active","orderKey":"a","agents":[
         {"id":"tree","workspaceId":"w1","title":"In the worktree","status":"idle","activityAt":1700000600000,"subtasks":[
           {"id":"tree-sub","workspaceId":"w1","parentAgentId":"tree","title":"Tree's subtask","status":"idle","activityAt":1700009000000}]}]},
       {"id":"w-empty","projectId":"p1","parentId":"p1","name":"empty","kind":"worktree","status":"active","orderKey":"c","agents":[]},
       {"id":"w-bot","projectId":"p1","parentId":"p1","name":"bot's","kind":"worktree","status":"active","orderKey":"b","agents":[
         {"id":"bot-tree","workspaceId":"w-bot","title":"Bot's worktree chat","status":"idle","activityAt":1700009000000}]}],
     "bots":[
       {"id":"helper","name":"Helper","kind":"personal","status":"active","agent":{"id":"helper-a","workspaceId":"hw","status":"idle","activityAt":1700009000000,"subtasks":[
         {"id":"helper-sub","workspaceId":"w-bot","parentAgentId":"helper-a","title":"Bot sub","status":"idle"}]}}],
     "tasks":[{"id":"t1","name":"Ship","status":"active","agent":{"id":"t1-a","workspaceId":"tw","status":"idle","activityAt":1700009000000}}],
     "taskMemberships":[{"taskId":"t1"}],
     "surfaces":[]}
    """#

    private func desktop(_ json: String = fixture) throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(json.utf8))
    }

    private func rows(settings: [String: JSONValue] = [:]) throws -> [Row] {
        Rows.visible(SidebarRows.make(try desktop(), settings: settings, plugins: true))
    }

    private func sessions(settings: [String: JSONValue] = [:]) throws -> [Row] {
        Drawer.sessions(try rows(settings: settings))
    }

    /// Each row drawn as its mark, a blank lane ("·") and its title, a
    /// card's end as "—".
    private func drawn(_ rows: [Row]) -> [String] {
        rows.map { row in
            guard row.kind != .separator else { return "—" }
            let mark: String = switch row.mark {
            case .none: row.depth == 1 ? "·" : "?"
            case .glyph(let name): name
            case .placeholder(let seed): "placeholder:\(seed)"
            default: "\(row.mark)"
            }
            return "\(mark) \(row.label)"
        }
    }

    /// A card per project: its own conversations, the first with the
    /// project's face, then each worktree's, the first with the branch;
    /// the rest a blank lane. No subtask, bot, task, archived conversation
    /// or project, empty worktree, or worktree a bot's subtask works in.
    func testACardPerProjectOfConversationsOnly() throws {
        XCTAssertEqual(drawn(try sessions()), [
            "home Root chat",
            "· Untitled",
            "git-branch-outline In the worktree",
            "—",
            "placeholder:p2 Docs B",
            "· Docs A",
        ])
    }

    /// Every row but a card's end is home's own conversation row, opens
    /// its chat, and keeps its status and dot; only its mark and lane move.
    func testEveryRowIsAConversation() throws {
        let rows = try rows()
        let sessions = try sessions()
        for row in sessions where row.kind != .separator {
            XCTAssertEqual(row.kind, .session, row.label)
            XCTAssertNotNil(row.agentId, row.label)
            var home = try XCTUnwrap(rows.first { $0.id == row.id })
            home.depth = row.depth
            home.mark = row.mark
            XCTAssertEqual(row, home)
        }
        XCTAssertEqual(sessions.first { $0.label == "Untitled" }?.status, .working)
        XCTAssertEqual(sessions.first { $0.label == "Docs B" }?.unread, true)
        XCTAssertEqual(Set(sessions.map(\.id)).count, sessions.count, "row IDs are unique")
    }

    /// A project without conversations of its own starts its card with its
    /// first worktree's; one with none at all is left out.
    func testProjectsWithoutTheirOwnOrAnyConversations() throws {
        let json = #"""
        {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],
         "projects":[
           {"id":"p1","name":"App","status":"active","orderKey":"a","agents":[]},
           {"id":"p2","name":"Empty","status":"active","orderKey":"b","agents":[]}],
         "workspaces":[
           {"id":"w0","projectId":"p1","parentId":"p1","name":"none","kind":"worktree","status":"active","orderKey":"a","agents":[]},
           {"id":"w1","projectId":"p1","parentId":"p1","name":"feature","kind":"worktree","status":"active","orderKey":"b","agents":[
             {"id":"a","workspaceId":"w1","title":"One","status":"idle"},{"id":"b","workspaceId":"w1","title":"Two","status":"idle"}]},
           {"id":"w2","projectId":"p2","parentId":"p2","name":"empty","kind":"worktree","status":"active","orderKey":"a","agents":[]}],
         "bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}
        """#
        let rows = Rows.visible(SidebarRows.make(try desktop(json), settings: [:]))
        XCTAssertEqual(drawn(Drawer.sessions(rows)), ["git-branch-outline One", "· Two"])
    }

    /// Hide projects takes them away, so the drawer has no Sessions.
    func testHideProjectsLeavesNone() throws {
        let hidden: [String: JSONValue] = [DesktopSettingKeys.projectsVisibility: .object(["projectsHidden": .bool(true)])]
        XCTAssertEqual(Drawer.sessions(try rows(settings: hidden)), [])
    }

    /// The drawer lists Sessions after the places and before the Surfaces'
    /// divider when given it, and not otherwise.
    func testTheDrawersRowFollowsThePlaces() throws {
        let surface = Row(id: "surface:v", nodeId: "surface:v", kind: .space, label: "Files", targetKind: "surface")
        let rows = try rows() + [surface]
        let home = Drawer.homeRow(label: "Home")
        let sessions = Drawer.sessionsRow(label: "Sessions")
        XCTAssertEqual(Drawer.items(rows, home: home, sessions: sessions).map(\.id), [
            "drawer:home", "direct:artifacts", "direct:plugins", "drawer:sessions", "drawer:surfaces", "surface:v",
        ])
        XCTAssertEqual(Drawer.items(rows, home: home).map(\.id), [
            "drawer:home", "direct:artifacts", "direct:plugins", "drawer:surfaces", "surface:v",
        ])
        XCTAssertEqual(sessions.targetKind, "sessions")
        XCTAssertEqual(sessions.mark, .glyph("chatbubbles-outline"))
    }

    /// Home on a phone still keeps the bots and tasks alone.
    func testHomeIsUnchanged() throws {
        XCTAssertEqual(Drawer.home(try rows()).map(\.id), ["bot:helper", "session:helper-sub", "direct:tasks", "task:t1"])
    }

    /// The engine's snapshot carries the list, worked out off the main
    /// thread with home's rows from the bootstrap it read.
    func testTheEnginesSnapshotCarriesThem() async throws {
        let engine = SyncEngine(client: AgentClient(transport: Bootstrap(json: Self.fixture), token: "t"), directory: nil)
        await engine.start()
        let snapshot = try await withThrowingTaskGroup(of: HomeSnapshot.self) { group in
            group.addTask {
                for await snapshot in await engine.snapshots() where snapshot.loaded { return snapshot }
                throw CancellationError()
            }
            group.addTask { try await Task.sleep(for: .seconds(4)); throw CancellationError() }
            defer { group.cancelAll() }
            return try await group.next()!
        }
        await engine.stop()
        XCTAssertEqual(snapshot.sessions.map(\.id), [
            "session:root", "session:untitled", "session:tree", "sessions:project:p2", "session:docs-b", "session:docs-a",
        ])
        XCTAssertEqual(snapshot.sessions, Drawer.sessions(snapshot.rows))
    }
}

/// A computer that answers only its bootstrap, and keeps its stream open.
private actor Bootstrap: AgentTransport {
    let json: String
    var continuations: [AsyncThrowingStream<Data, Error>.Continuation] = []

    init(json: String) { self.json = json }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        path == "/v0/bootstrap/desktop" ? .init(status: 200, body: Data(json.utf8)) : .init(status: 404, body: Data("{}".utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuations.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":true}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func close() { continuations.forEach { $0.finish() }; continuations.removeAll() }
}
