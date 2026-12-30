import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// A server's quests (`ServerDocument.Kind.quest`) as the tasks they are, in
/// the sidebar, in search and by their links, on the `quests` flag alone;
/// the Quests page's row; and what was kept from before a quest was a task,
/// which is dropped.
final class QuestSidebarTests: XCTestCase {
    private static let relaunch = #""name":"Relaunch","about":{"kind":"quest","id":"q1","format":1},"agent":{"id":"q1","status":"idle"}"#

    private func desktop(_ task: String, joined: Bool = true) throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c1","projects":[],"workspaces":[],"bots":[],"tasks":[{"id":"t1","status":"active",\#(task)}],"taskMemberships":[\#(joined ? #"{"taskId":"t1","orderKey":"a"}"# : "")]}"#.utf8))
    }

    private func config(_ flags: String, _ kinds: String = "") throws -> JSONValue {
        try JSONValue.decode(Data(#"{"config":{"featureFlags":[\#(flags)],"taskContentKinds":[\#(kinds)]}}"#.utf8))
    }

    /// Each flag turns on its own kinds, and no quest is made in the app.
    func testEachFlagShowsItsOwnKinds() throws {
        let quest = #"{"kind":"quest","format":1}"#, document = #"{"kind":"document","format":1}"#
        for (flags, kinds, offer) in [
            (#""quests""#, quest, ServerDocument.Offer(shown: [.quest])),
            (#""documents""#, document, .init(shown: [.document, .todoList], kinds: [.document])),
            (#""documents","quests""#, "\(document),\(quest)", .init(shown: [.document, .todoList, .quest], kinds: [.document])),
            ("", "", .init(shown: [])),
        ] {
            let read = ServerDocument.Offer(config: try config(flags, kinds))
            XCTAssertEqual(read, offer, flags)
            XCTAssertFalse(read.kinds.contains(.quest), "New Tab offers none")
            XCTAssertEqual(ServerDocument.Offer(config: read.kept), read, "as the phone keeps it")
            var home = HomeSnapshot()
            home.documents = read
            XCTAssertEqual(home.shows(.init(.quest, "q1")) != nil, flags.contains("quests"))
            XCTAssertEqual(home.turnedOff(.quest), !flags.contains("quests"))
        }
        XCTAssertFalse(HomeSnapshot().turnedOff(.quest), "not known yet")
        XCTAssertTrue(Quest.flagOn(config: try config(#""quests""#)))
        XCTAssertFalse(Quest.flagOn(config: try config(#""projects""#)))
    }

    /// Its content has no routes of its own.
    func testAQuestHasNoContentToAskFor() {
        let ref = ServerDocument.Ref(.quest, "q1")
        XCTAssertNil(ref.path)
        XCTAssertEqual(ServerDocument.Ref(ref.key), ref)
        XCTAssertEqual(ServerDocument.Ref(.document, "d1").path, "/v0/documents/d1")
    }

    func testAQuestIsItsTasksRowOnItsOwnFlag() throws {
        for joined in [true, false] {
            let desktop = try desktop(Self.relaunch, joined: joined)
            func row(_ shown: Set<ServerDocument.Kind>) throws -> Row {
                try XCTUnwrap((SidebarRows.make(desktop, settings: [:], quests: true, shown: shown) + SidebarRows.unjoinedTasks(desktop, shown: shown)).first { $0.agentId == "q1" })
            }
            let quest = try row([.quest])
            XCTAssertEqual(quest.about, .init(.quest, "q1"))
            XCTAssertEqual(quest.targetId, "t1")
            XCTAssertEqual(quest.label, "Relaunch")
            XCTAssertEqual(quest.mark, .placeholder(seed: "q1"), "no picture: its placeholder, not a glyph")
            XCTAssertNil(try row([.document, .todoList]).about, "a plain task with its flag off")
            XCTAssertEqual(SidebarArrangementRows.item(quest), "task:t1")
        }
        let pictured = SidebarRows.make(try desktop(Self.relaunch + #","avatar":{"kind":"emoji","emoji":"🚀"}"#), settings: [:], shown: [.quest]).first { $0.agentId == "q1" }
        let listed = try JSONDecoder().decode(Quest.self, from: Data(#"{"id":"q1","taskId":"t1","name":"Relaunch","avatar":{"kind":"emoji","emoji":"🚀"}}"#.utf8))
        XCTAssertEqual(pictured?.mark, listed.mark, "the same picture on the page and in the sidebar")
        XCTAssertNotEqual(pictured?.mark, .placeholder(seed: "q1"))
    }

    func testOnlyThePageStandsForTheFlag() throws {
        let desktop = try desktop(#""name":"Plan","agent":{"id":"a1","status":"idle"}"#)
        XCTAssertEqual(SidebarRows.make(desktop, settings: [:], quests: true).filter { $0.targetKind == Quest.pageKind }.map(\.id), ["direct:quests"])
        XCTAssertFalse(SidebarRows.make(desktop, settings: [:]).contains { $0.targetKind == Quest.pageKind })
    }

    /// A sidebar kept from before a quest was a task: its `quest:` tabs are
    /// none this app knows, and go without a word.
    func testAKeptQuestTabIsDropped() throws {
        let sidebar = #"""
        {"spaces":[{"id":"home","name":"Home","orderKey":"a0","widgets":[{"id":"pins","kind":"list","orderKey":"a0"}]}],
         "entries":[
           {"spaceId":"home","item":"quest:q1","widgetId":"pins","orderKey":"a1"},
           {"spaceId":"home","item":"nav:quests","widgetId":"pins","orderKey":"a2"},
           {"spaceId":"home","item":"quest:q2","widgetId":null,"orderKey":"a0"},
           {"spaceId":"home","item":"task:t1","widgetId":null,"orderKey":"a1"}],
         "hidden":[{"spaceId":"home","item":"quest:q3"}],"splits":[],"revision":7}
        """#
        XCTAssertFalse(SidebarArrangement.isItem("quest:q1"))
        let home = try XCTUnwrap(SidebarArrangement.read(try JSONValue.decode(Data(sidebar.utf8)))).spaces[0]
        XCTAssertEqual(home.widgets[0].items, ["nav:quests"])
        XCTAssertEqual(home.recents, ["task:t1"])
        XCTAssertEqual(home.hidden, [])
    }

    /// The Quests page as the computer finds it, only with quests on.
    func testThePageIsFoundWhereThereAreQuests() throws {
        let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"page","key":"page:quests","rank":1,"pageId":"quests","name":"Quests"}"#.utf8))
        XCTAssertEqual(Search.shown(result, names: .init(v2: true, quests: true))?.opens, .page(id: "quests"))
        XCTAssertNil(Search.shown(result, names: .init(v2: true)))
        XCTAssertEqual(Search.key(PlaceRows.quests()), Search.fusionKey(result))
    }

    /// A quest is found once, as its task, drawn as a quest; the old type is passed over.
    func testAResultIsItsTaskDrawnAsAQuest() throws {
        let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"""
        {"type":"task","key":"task:t1","taskId":"t1","agentId":"q1","title":"Relaunch","about":{"kind":"quest","id":"q1","format":1},"avatar":{"kind":"emoji","emoji":"🚀"},"rank":1,"joined":false}
        """#.utf8))
        let row = try XCTUnwrap(SidebarRows.make(try desktop(Self.relaunch), settings: [:], shown: [.quest]).first { $0.agentId == "q1" })
        XCTAssertEqual(Search.fusionKey(result), Search.key(row))
        let shown = try XCTUnwrap(Search.shown(result, names: .init(v2: true, kinds: [.quest])))
        XCTAssertEqual(shown.opens, .conversation(agentId: "q1", title: "Relaunch"))
        XCTAssertEqual(shown.detail, "Quest · Not joined")
        XCTAssertEqual(shown.mark, Quest(id: "q1", taskId: "t1", name: "", avatar: result.avatar).mark)
        let plain = try XCTUnwrap(Search.shown(result, names: .init(v2: true, quests: true, kinds: [.document])))
        XCTAssertEqual([plain.glyph, plain.detail], ["agents", "Task · Not joined"])
        XCTAssertNil(plain.mark)
        let unjoined = SidebarRows.unjoinedTasks(try desktop(Self.relaunch, joined: false), shown: [.quest])
        XCTAssertEqual(Search.local(rows: [], unjoined: unjoined, query: "relaunch").map(\.detail), ["Quest · Not joined"])
        let old = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"quest","key":"quest:q1","rank":1,"questId":"q1","id":"q1","name":"Relaunch"}"#.utf8))
        XCTAssertNil(Search.shown(old, names: .init(v2: true, quests: true, kinds: [.quest])))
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
}
