import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// The phone drawer's Sessions (`Drawer.sessions`): the projects as
/// headings, their own conversations under "main" and the other worktrees
/// with theirs, in home's order, and the drawer's row for it only while
/// there is a project.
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
        Drawer.sessions(try rows(settings: settings), mainNames: SidebarRows.mainNames(try desktop()))
    }

    /// Each project as a heading; under it its own conversations under a
    /// "main" heading first (subtasks nested under them), then its
    /// worktrees with theirs, in `orderKey` order, an empty one too: no
    /// bot, task, archived conversation or archived project, and no
    /// worktree a bot's subtask works in.
    func testTheProjectsNestedUnderTheirWorktrees() throws {
        let sessions = try sessions()
        XCTAssertEqual(sessions.map { "\(String(repeating: "  ", count: $0.depth))\($0.heading ? "[\($0.label)]" : $0.label)" }, [
            "[App]",
            "  [main]",
            "    Root chat",
            "      Root's subtask",
            "    Untitled",
            "  [feature]",
            "    In the worktree",
            "      Tree's subtask",
            "  [empty]",
            "[Docs]",
            "  [trunk]",
            "    Docs B",
            "    Docs A",
        ])
        XCTAssertEqual(sessions.first?.mark, .glyph("home"))
        XCTAssertEqual(sessions.first { $0.label == "Docs" }?.mark, .placeholder(seed: "p2"))
        XCTAssertEqual(sessions.first { $0.label == "Untitled" }?.status, .working)
        XCTAssertEqual(sessions.first { $0.label == "Docs B" }?.unread, true)
        XCTAssertEqual(sessions.first { $0.label == "In the worktree" }?.agentId, "tree")
        XCTAssertEqual(Set(sessions.map(\.id)).count, sessions.count, "row IDs are unique")
    }

    /// Only the projects and worktrees are headings, and none opens a
    /// conversation; every conversation is home's own row.
    func testOnlyFoldersAreHeadings() throws {
        let rows = try rows()
        for row in try sessions() {
            XCTAssertEqual(row.heading, row.kind == .space, row.label)
            if row.heading { XCTAssertNil(row.agentId, row.label) }
            guard !row.heading else { continue }
            let home = try XCTUnwrap(rows.first { $0.id == row.id })
            var moved = home
            moved.depth = row.depth
            XCTAssertEqual(row, moved)
        }
    }

    /// The project's own worktree is named as the computer names it,
    /// unless that is only the project's name; and it is there only while
    /// the project has conversations of its own.
    func testTheMainHeading() throws {
        let desktop = try desktop()
        XCTAssertEqual(SidebarRows.mainNames(desktop), ["p2": "trunk"])
        XCTAssertEqual(try sessions().filter { $0.id == "workspace:p1" }.map(\.label), ["main"])
        let json = #"""
        {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],
         "projects":[{"id":"p1","name":"App","status":"active","orderKey":"a","agents":[]}],
         "workspaces":[{"id":"w1","projectId":"p1","parentId":"p1","name":"feature","kind":"worktree","status":"active","orderKey":"a","agents":[]}],
         "bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}
        """#
        XCTAssertEqual(Drawer.sessions(Rows.visible(SidebarRows.make(try self.desktop(json), settings: [:]))).map(\.id), ["project:p1", "workspace:w1"])
    }

    /// Hide projects takes them away, so the drawer has no Sessions.
    func testHideProjectsLeavesNone() throws {
        let hidden: [String: JSONValue] = [DesktopSettingKeys.projectsVisibility: .object(["projectsHidden": .bool(true)])]
        XCTAssertEqual(Drawer.sessions(try rows(settings: hidden)), [])
    }

    /// A project with nothing in it is still listed; no project, nothing.
    func testAnEmptyProjectStillShows() throws {
        let json = #"""
        {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],
         "projects":[{"id":"p1","name":"App","status":"active","orderKey":"a","agents":[]}],
         "workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}
        """#
        XCTAssertEqual(Drawer.sessions(Rows.visible(SidebarRows.make(try desktop(json), settings: [:]))).map(\.id), ["project:p1"])
        let none = json.replacingOccurrences(of: #"[{"id":"p1","name":"App","status":"active","orderKey":"a","agents":[]}]"#, with: "[]")
        XCTAssertEqual(Drawer.sessions(Rows.visible(SidebarRows.make(try desktop(none), settings: [:]))), [])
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
        XCTAssertEqual(snapshot.sessions.first?.id, "project:p1")
        XCTAssertEqual(snapshot.sessions.count, 13)
        XCTAssertEqual(snapshot.sessions.first { $0.id == "workspace:p2" }?.label, "trunk", "the engine names the main worktrees")
        XCTAssertEqual(snapshot.sessions, Drawer.sessions(snapshot.rows, mainNames: SidebarRows.mainNames(try desktop())))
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
