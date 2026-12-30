import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// A server quest (`Quest`) in the new sidebar: the `quest:<id>`
/// item happy-cluster's `GET /v0/sidebar` places in its owner's recents when
/// an agent makes it, read and drawn as its tab, and pinned or hidden like
/// any other item.
final class QuestSidebarTests: XCTestCase {
    /// `GET /v0/sidebar` as happy-cluster answers it (`hc_store::sidebar::Sidebar::to_json`)
    /// for the owner just after `create_quest`: the quest first in the
    /// recents below the channel at the top, another one pinned, a third hidden.
    static let sidebar = #"""
    {"spaces":[{"id":"home","name":"Home","orderKey":"a0","widgets":[{"id":"pins","kind":"list","orderKey":"a0"}]}],
     "entries":[
       {"spaceId":"home","item":"nav:activity","widgetId":"pins","orderKey":"a0"},
       {"spaceId":"home","item":"quest:qstpinned","widgetId":"pins","orderKey":"a1"},
       {"spaceId":"home","item":"nav:quests","widgetId":"pins","orderKey":"a2"},
       {"spaceId":"home","item":"channel:general","widgetId":null,"orderKey":"Zz"},
       {"spaceId":"home","item":"quest:sfw1t110ywu78prxzs8ekrj9","widgetId":null,"orderKey":"a0"},
       {"spaceId":"home","item":"task:t1","widgetId":null,"orderKey":"a1"}],
     "hidden":[{"spaceId":"home","item":"quest:qstgone"}],
     "splits":[],
     "revision":7}
    """#

    private func read() throws -> SidebarArrangement {
        try XCTUnwrap(SidebarArrangement.read(try JSONValue.decode(Data(Self.sidebar.utf8))))
    }

    func testAQuestIsAnItem() {
        XCTAssertTrue(SidebarArrangement.isItem("quest:sfw1t110ywu78prxzs8ekrj9"))
        XCTAssertFalse(SidebarArrangement.isItem("quest:"))
    }

    func testTheServersQuestEntriesAreKept() throws {
        let home = try read().spaces[0]
        XCTAssertEqual(home.widgets[0].items, ["nav:activity", "quest:qstpinned", "nav:quests"])
        XCTAssertEqual(home.recents, ["channel:general", "quest:sfw1t110ywu78prxzs8ekrj9", "task:t1"])
        XCTAssertEqual(home.hidden, ["quest:qstgone"])
    }

    func testAPlacedQuestIsDrawnAsItsTabWhereTheServerPutIt() throws {
        let quests = [Quest(id: "sfw1t110ywu78prxzs8ekrj9", name: "Plugins", ownerUserId: "steve"),
                        Quest(id: "qstpinned", name: "Pinned"), Quest(id: "qstgone", name: "Gone")]
        func row(_ id: String, _ kind: String) -> Row {
            var row = Row(id: id, nodeId: id, kind: .space, label: id, targetKind: kind)
            row.targetId = String(id[id.index(after: id.firstIndex(of: ":")!)...])
            return row
        }
        // As `SidebarRows.make` lists them: the page, then the tabs.
        let rows = [row("feed:x", "feed"), PlaceRows.quests(), row("channel:general", MessagingRows.channelKind), row("task:t1", "task")]
            + quests.map { $0.row() }
        let drawn = SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(rows, space: try read().spaces[0]))
        let arranged = drawn.filter { $0.arranged?.item != nil }
        XCTAssertEqual(arranged.map(\.arranged?.item), ["nav:activity", "quest:qstpinned", "nav:quests", "channel:general", "quest:sfw1t110ywu78prxzs8ekrj9", "task:t1"])
        let tab = try XCTUnwrap(drawn.first { $0.arranged?.item == "quest:sfw1t110ywu78prxzs8ekrj9" })
        XCTAssertEqual(tab.label, "Plugins")
        XCTAssertEqual(Quest.opened(tab), "sfw1t110ywu78prxzs8ekrj9")
        XCTAssertFalse(drawn.contains { $0.id == "quest:qstgone" }, "a hidden one's tab stays out")
        XCTAssertEqual(Search.local(rows: rows, query: "gone").map(\.key), [Quest.searchKey("qstgone")], "search finds every one")
    }

    func testOpeningOneRaisesItAsTheServerWill() throws {
        let opened = try read().applying(.itemOpen(spaceId: "home", item: "quest:qstgone"))
        XCTAssertEqual(opened.spaces[0].recents.first, "quest:qstgone")
        XCTAssertEqual(opened.spaces[0].hidden, [])
        XCTAssertEqual(SidebarArrangement.Op.itemOpen(spaceId: "home", item: "quest:qstgone").request(mutationId: "m1"),
                       .init(method: "POST", path: "/v0/sidebar/entries/open", body: .object(["spaceId": "home", "item": "quest:qstgone", "mutationId": "m1"])))
    }

    /// Home's rows with quests on: the page and every tab; the old list and
    /// the drawer draw the page alone, and off there is neither.
    func testTheOldListListsNoQuest() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c1","projects":[],"workspaces":[]}"#.utf8))
        let on = SidebarRows.make(desktop, settings: [:], quests: [Quest(id: "q1", name: "Relaunch"), Quest(id: "q2", name: "Hiring")])
        XCTAssertEqual(on.filter { $0.id.contains("quest") }.map(\.id), ["direct:quests", "quest:q1", "quest:q2"])
        XCTAssertFalse(Drawer.home(on).contains { $0.id.contains("quest") })
        XCTAssertEqual(Drawer.items(on, home: Drawer.homeRow(label: "Home")).filter { $0.id.contains("quest") }.map(\.id), ["direct:quests"])
        // Unread, the page is there; off, nothing is.
        XCTAssertEqual(SidebarRows.make(desktop, settings: [:], quests: []).filter { $0.id.contains("quest") }.map(\.id), ["direct:quests"])
        XCTAssertFalse(SidebarRows.make(desktop, settings: [:]).contains { $0.id.contains("quest") })
    }

    /// The Quests page as the computer finds it, only with quests on.
    func testThePageIsFoundWhereThereAreQuests() throws {
        let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"page","key":"page:quests","rank":1,"pageId":"quests","name":"Quests"}"#.utf8))
        XCTAssertEqual(Search.shown(result, names: .init(v2: true, quests: true))?.opens, .page(id: "quests"))
        XCTAssertNil(Search.shown(result, names: .init(v2: true)))
        XCTAssertEqual(Search.key(PlaceRows.quests()), Search.fusionKey(result))
    }

    /// A sidebar kept from before the rename: its `project` items and page
    /// are none this app knows, so nothing is drawn for them.
    func testAKeptLayoutsOldItemsAreLeftOut() throws {
        let old = Self.sidebar.replacingOccurrences(of: "quest:", with: "project:").replacingOccurrences(of: "nav:quests", with: "nav:projects")
        let home = try XCTUnwrap(SidebarArrangement.read(try JSONValue.decode(Data(old.utf8)))).spaces[0]
        XCTAssertEqual(home.widgets[0].items, ["nav:activity"])
        XCTAssertEqual(home.recents, ["channel:general", "task:t1"])
        XCTAssertEqual(home.hidden, [])
    }

    func testTheFlagIsQuests() throws {
        XCTAssertTrue(Quest.flagOn(config: try JSONValue.decode(Data(#"{"featureFlags":["quests"]}"#.utf8))))
        XCTAssertFalse(Quest.flagOn(config: try JSONValue.decode(Data(#"{"featureFlags":["projects"]}"#.utf8))))
        XCTAssertEqual(EntityIconTarget.quest("a/b").path, "/v0/quests/a%2Fb/avatar")
    }

    /// A quest's link reads as its name while the server has quests; a
    /// Happy Agent project's never does.
    func testALinkNamesTheQuestAndNeverALocalProject() {
        var references = References()
        references.server = "acme"
        XCTAssertEqual(ChatLinks.kind("happy://quests/q1", references: references), .words, "quests off")
        references.quests = ["q1": "Relaunch"]
        XCTAssertEqual(references.view(.init(kind: "quest", id: "q1")), .link("Relaunch"))
        XCTAssertEqual(references.view(.init(kind: "quest", id: "q2")), .link("Quest"), "not read yet, it still opens")
        for url in ["happy://quests/q1", "https://acme.happybases.com/quests/q1"] {
            guard case .here(let link, _) = ChatLinks.kind(url, references: references) else { XCTFail(url); continue }
            XCTAssertEqual(link.target, .reference(.init(kind: .quest, id: "q1")))
        }
        XCTAssertEqual(ChatLinks.kind("happy://projects/q1", references: references), .words)
    }

    /// The server's result and the sidebar's row are one thing found.
    func testAResultIsFoundWithItsRow() throws {
        let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"quest","key":"quest:q1","rank":1,"questId":"q1","id":"q1","name":"Relaunch","avatar":null,"ownerUserId":"steve","creatorAgentId":null}"#.utf8))
        XCTAssertEqual(Search.fusionKey(result), Search.key(Quest(id: "q1", name: "Relaunch").row()))
        XCTAssertEqual(Search.shown(result, names: .init(v2: true, quests: true))?.opens, .quest(id: "q1", title: "Relaunch"))
        XCTAssertNil(Search.shown(result, names: .init(v2: true)))
    }
}
