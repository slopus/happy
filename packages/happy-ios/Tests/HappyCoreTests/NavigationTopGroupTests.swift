import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Home's first group, as desktop has it now: Activity and Artifacts, then
/// Plugins and Pipelines. Documents, todo lists and calendars are
/// artifacts, never rows; a System Monitor is in Settings; chats and
/// vaults show only while `SurfaceKinds.chatsAndVaultsEnabled`.
final class NavigationTopGroupTests: XCTestCase {
    static let fixture = #"""
    {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],
     "surfaces":[
       {"id":"todo","name":"Groceries","type":"todo","members":[{"userId":"me","orderKey":"b"}]},
       {"id":"doc","name":"Notes","type":"document","members":[{"userId":"me","orderKey":"a"}]},
       {"id":"cal","name":"Family","type":"calendar","members":[{"userId":"me","orderKey":"c"}]},
       {"id":"monitor","name":"Studio","type":"system_monitor","members":[{"userId":"me","orderKey":"e"}]},
       {"id":"vault","name":"Files","type":"vault","members":[{"userId":"me","orderKey":"d"}]}]}
    """#

    private func desktop() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
    }

    func testTheFirstGroupIsActivityArtifactsPluginsAndPipelines() throws {
        let rows = SidebarRows.make(try desktop(), settings: [:], feed: SidebarRows.FeedRow(unread: 0), plugins: true, pipelines: true)
        XCTAssertEqual(Array(rows.map(\.id).prefix(4)), ["direct:feed", "direct:artifacts", "direct:plugins", "direct:pipelines"])
        XCTAssertFalse(rows.contains { ["documents", "todos"].contains($0.targetKind ?? "") })
    }

    func testNoDocumentTodoListCalendarOrMonitorIsARow() throws {
        let rows = SidebarRows.make(try desktop(), settings: [:])
        let types = rows.filter { $0.targetKind == "surface" }.compactMap(\.surfaceType)
        XCTAssertFalse(types.contains { ["todo", "document", "calendar", "system_monitor"].contains($0) })
    }

    func testVaultsShowOnlyWhileChatsAndVaultsAre() throws {
        let rows = SidebarRows.make(try desktop(), settings: [:])
        XCTAssertEqual(rows.contains { $0.id == "surface:vault" }, SurfaceKinds.chatsAndVaultsEnabled)
    }

    // MARK: The spaces sidebar

    private static func space(_ id: String, kind: String, target: String) -> AgentWire.Space {
        AgentWire.Space(id: id, title: id.capitalized, icon: nil, target: AgentWire.SpaceTarget(kind: kind, id: target, agentId: nil, workspaceId: nil), version: 1, createdAt: 0, updatedAt: 0)
    }

    /// A space whose target is a Surface that isn't shown draws nothing;
    /// what was put under it keeps its place.
    func testASpaceForAHiddenSurfaceIsNotDrawn() throws {
        let document = try SpaceSidebar.parse(#"<nav><happy-search/><happy-create/><happy-space id="doc"><happy-space id="work"/></happy-space><happy-space id="list"/><happy-space id="cal"/></nav>"#)
        let spaces = [
            "doc": Self.space("doc", kind: "surface", target: "s-doc"),
            "work": Self.space("work", kind: "task", target: "t1"),
            "list": Self.space("list", kind: "surface", target: "s-list"),
            "cal": Self.space("cal", kind: "surface", target: "s-cal"),
        ]
        let places = Places(tasks: [AgentWire.Task(id: "t1", name: "Work", canArchive: false, version: "1", agent: nil, membership: nil)], surfaces: [
            AgentWire.Surface(id: "s-doc", type: "document", name: "Doc"),
            AgentWire.Surface(id: "s-list", type: "todo", name: "List"),
            AgentWire.Surface(id: "s-cal", type: "calendar", name: "Cal"),
        ])
        let rows = Rows.all(document, spaces: spaces, places: places, agentIcons: [:]).filter { $0.kind == .space }
        XCTAssertEqual(rows.map(\.id), ["space:work"])
        XCTAssertEqual(rows.map(\.depth), [0])
    }
}
