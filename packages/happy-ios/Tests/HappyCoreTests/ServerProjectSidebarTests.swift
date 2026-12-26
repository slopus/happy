import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// A server project (`ServerProject`) in the new sidebar: the `project:<id>`
/// item happy-cluster's `GET /v0/sidebar` places in its owner's recents when
/// an agent makes it, read and drawn as its tab, and pinned or hidden like
/// any other item.
final class ServerProjectSidebarTests: XCTestCase {
    /// `GET /v0/sidebar` as happy-cluster answers it (`hc_store::sidebar::Sidebar::to_json`)
    /// for the owner just after `create_project`: the project first in the
    /// recents below the channel at the top, another one pinned, a third hidden.
    static let sidebar = #"""
    {"spaces":[{"id":"home","name":"Home","orderKey":"a0","widgets":[{"id":"pins","kind":"list","orderKey":"a0"}]}],
     "entries":[
       {"spaceId":"home","item":"nav:activity","widgetId":"pins","orderKey":"a0"},
       {"spaceId":"home","item":"project:prjpinned","widgetId":"pins","orderKey":"a1"},
       {"spaceId":"home","item":"nav:projects","widgetId":"pins","orderKey":"a2"},
       {"spaceId":"home","item":"channel:general","widgetId":null,"orderKey":"Zz"},
       {"spaceId":"home","item":"project:sfw1t110ywu78prxzs8ekrj9","widgetId":null,"orderKey":"a0"},
       {"spaceId":"home","item":"task:t1","widgetId":null,"orderKey":"a1"}],
     "hidden":[{"spaceId":"home","item":"project:prjgone"}],
     "splits":[],
     "revision":7}
    """#

    private func read() throws -> SidebarArrangement {
        try XCTUnwrap(SidebarArrangement.read(try JSONValue.decode(Data(Self.sidebar.utf8))))
    }

    func testAProjectIsAnItem() {
        XCTAssertTrue(SidebarArrangement.isItem("project:sfw1t110ywu78prxzs8ekrj9"))
        XCTAssertFalse(SidebarArrangement.isItem("project:"))
    }

    func testTheServersProjectEntriesAreKept() throws {
        let home = try read().spaces[0]
        XCTAssertEqual(home.widgets[0].items, ["nav:activity", "project:prjpinned", "nav:projects"])
        XCTAssertEqual(home.recents, ["channel:general", "project:sfw1t110ywu78prxzs8ekrj9", "task:t1"])
        XCTAssertEqual(home.hidden, ["project:prjgone"])
    }

    func testAPlacedProjectIsDrawnAsItsTabWhereTheServerPutIt() throws {
        let projects = [ServerProject(id: "sfw1t110ywu78prxzs8ekrj9", name: "Plugins", ownerUserId: "steve"),
                        ServerProject(id: "prjpinned", name: "Pinned"), ServerProject(id: "prjgone", name: "Gone")]
        func row(_ id: String, _ kind: String) -> Row {
            var row = Row(id: id, nodeId: id, kind: .space, label: id, targetKind: kind)
            row.targetId = String(id[id.index(after: id.firstIndex(of: ":")!)...])
            return row
        }
        // As `SidebarRows.make` lists them: the tabs, then the Projects section.
        let rows = [row("feed:x", "feed"), row("channel:general", MessagingRows.channelKind), row("task:t1", "task")]
            + projects.map { $0.row() } + ServerProject.section(projects, title: "Projects")
        let drawn = SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(rows, space: try read().spaces[0]))
        let arranged = drawn.filter { $0.arranged?.item != nil }
        XCTAssertEqual(arranged.map(\.arranged?.item), ["nav:activity", "project:prjpinned", "channel:general", "project:sfw1t110ywu78prxzs8ekrj9", "task:t1"])
        let tab = try XCTUnwrap(drawn.first { $0.arranged?.item == "project:sfw1t110ywu78prxzs8ekrj9" })
        XCTAssertEqual(tab.label, "Plugins")
        XCTAssertEqual(ServerProject.opened(tab), "sfw1t110ywu78prxzs8ekrj9")
        XCTAssertFalse(drawn.contains { $0.id == "serverProject:prjgone" }, "a hidden one's tab stays out")
        XCTAssertFalse(drawn.contains { $0.id == ServerProject.headingId || $0.targetKind == ServerProject.sectionKind }, "the Projects section is never drawn")
        XCTAssertEqual(Search.local(rows: rows, query: "gone").map(\.key), [ServerProject.searchKey("prjgone")], "search finds every one")
    }

    func testOpeningOneRaisesItAsTheServerWill() throws {
        let opened = try read().applying(.itemOpen(spaceId: "home", item: "project:prjgone"))
        XCTAssertEqual(opened.spaces[0].recents.first, "project:prjgone")
        XCTAssertEqual(opened.spaces[0].hidden, [])
        XCTAssertEqual(SidebarArrangement.Op.itemOpen(spaceId: "home", item: "project:prjgone").request(mutationId: "m1"),
                       .init(method: "POST", path: "/v0/sidebar/entries/open", body: .object(["spaceId": "home", "item": "project:prjgone", "mutationId": "m1"])))
    }
}
