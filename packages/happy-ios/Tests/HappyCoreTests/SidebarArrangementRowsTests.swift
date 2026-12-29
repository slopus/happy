import Foundation
@testable import HappyCore
import XCTest

/// Home's list as the new sidebar draws one space: a card per widget, an
/// icons widget's tiles, then the recents with what the server has not
/// placed yet on top; the places and projects it has no item for where they
/// were. And where a carried row lands, said against what the server placed.
final class SidebarArrangementRowsTests: XCTestCase {
    private func row(_ id: String, _ kind: String, depth: Int = 0, label: String? = nil) -> Row {
        var row = Row(id: id, nodeId: id, kind: depth == 0 ? .space : .session, depth: depth, label: label ?? id, targetKind: depth == 0 ? kind : nil)
        if depth == 0, let colon = id.firstIndex(of: ":") { row.targetId = String(id[id.index(after: colon)...]) }
        return row
    }

    private func heading(_ id: String) -> Row { Row(id: id, nodeId: id, kind: .section, label: id) }

    /// Home's rows as `SidebarRows.make` draws them.
    private var home: [Row] {
        [
            row("direct:inbox", "inbox"),
            row("direct:feed", "feed"),
            row("direct:artifacts", "artifacts"),
            row("surface:groceries", "surface"),
            heading("messaging:channels"),
            row("channel:general", MessagingRows.channelKind),
            heading("direct:bots"),
            row("bot:happy", "bot"),
            row("session:happy-sub", "", depth: 1),
            row("bot:research", "bot"),
            heading("direct:tasks"),
            row("task:landing", "task"),
            row("task:crash", "task"),
            row("session:crash-sub", "", depth: 1),
            row("task:fresh", "task"),
            heading("direct:projects"),
            row("project:p1", "project"),
            row("session:root", "", depth: 1),
        ]
    }

    private var space: SidebarArrangement.Space {
        SidebarArrangement.Space(id: "home", name: "Home", widgets: [
            .init(id: "pins", kind: .list, items: ["nav:activity", "task:crash", "nav:automations"]),
            .init(id: "tiles", kind: .icons, items: ["bot:happy", "channel:general"]),
            .init(id: "later", kind: .list, items: []),
        ], recents: ["task:landing", "bot:research"], hidden: ["nav:artifacts"])
    }

    func testASplitIsOneRowOfItsTwoItemsAndNeverATile() {
        func space(_ widget: SidebarArrangement.WidgetKind, items: [String] = ["bot:happy", "task:crash"]) -> SidebarArrangement.Space {
            .init(id: "home", name: "Home", widgets: [.init(id: "pins", kind: widget, items: ["split:x"]), .init(id: "tiles", kind: .icons, items: ["bot:research"])],
                  recents: ["task:landing"], hidden: ["channel:general", "task:fresh"], splits: [.init(id: "x", items: items)])
        }
        let rows = SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(home, space: space(.list)))
        XCTAssertEqual(rows.prefix(5).map(\.id), ["split:x", "arrangement:gap:tiles", "arrangement:tiles:tiles", "arrangement:gap:recents", "task:landing"],
                       "its items stand nowhere else, nor what nests under them")
        XCTAssertEqual(rows[0].kind, .split)
        XCTAssertEqual(rows[0].tiles.map(\.id), ["bot:happy", "task:crash"])
        XCTAssertEqual(rows[0].arranged, Row.Arranged(item: "split:x", widgetId: "pins", placed: true))
        XCTAssertFalse(SidebarArrangementRows.admits(rows[2], item: "split:x"))
        XCTAssertEqual(SidebarArrangementRows.moved(rows, item: "split:x", to: .init(widgetId: "tiles", index: 0)), rows, "it can't be set down among icons")
        let moved = SidebarArrangementRows.moved(rows, item: "split:x", to: .init(widgetId: nil, index: 1))
        XCTAssertEqual(moved.first { $0.id == "split:x" }?.kind, .split)

        // One the server still sent among icons is its leading item's tile.
        let tiles = SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(home, space: space(.icons)))[0].tiles
        XCTAssertEqual(tiles.map(\.id), ["bot:happy"])
        XCTAssertEqual(tiles[0].kind, .space)
        XCTAssertEqual(tiles[0].arranged?.item, "split:x")

        // With one of the two unknown here, the other stands as itself.
        let one = SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(home, space: space(.list, items: ["bot:gone", "task:crash"])))
        XCTAssertEqual(one.prefix(2).map(\.id), ["task:crash", "session:crash-sub"])
    }

    /// Home with a folder of a task and a bot among the recents.
    private var folderSpace: SidebarArrangement.Space {
        .init(id: "home", name: "Home", widgets: [.init(id: "pins", kind: .list, items: ["task:landing"]), .init(id: "tiles", kind: .icons, items: ["bot:happy"])],
              recents: ["folder:f", "bot:research"], hidden: ["channel:general", "task:fresh"])
    }

    private func folderRows(items: [String] = ["task:crash", "bot:gone", "bot:research"], collapsed: Set<String> = [], space: SidebarArrangement.Space? = nil) -> [Row] {
        SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(home, space: space ?? folderSpace, folders: [.init(id: "f", name: "Launch", items: items)],
                                                                        collapsed: collapsed))
    }

    func testAFolderIsItsRowWithItsItemsUnderItOneLevelIn() {
        let rows = folderRows()
        XCTAssertEqual(rows.map(\.id), [
            "task:landing", "arrangement:gap:tiles", "arrangement:tiles:tiles", "arrangement:gap:recents",
            "folder:f", "task:crash", "session:crash-sub", "bot:research",
        ], "its items stand nowhere else in the space; one home can't draw is left out")
        let folder = rows[4]
        XCTAssertEqual(folder.label, "Launch")
        XCTAssertEqual(folder.targetKind, SidebarArrangementRows.folderKind)
        XCTAssertEqual(folder.targetId, "f")
        XCTAssertEqual(folder.collapsed, false)
        XCTAssertEqual(folder.mark, .glyph("folder-open-outline"), "its first item has no picture of its own")
        XCTAssertEqual(folder.arranged, Row.Arranged(item: "folder:f", widgetId: nil, placed: true))
        XCTAssertEqual(rows[5...7].map(\.depth), [1, 2, 1])
        XCTAssertEqual(rows[5].arranged, Row.Arranged(item: "task:crash", widgetId: nil, placed: true, folderId: "f"))
        XCTAssertEqual(rows[5].arranged?.place, "folder:f")
        XCTAssertNil(rows[6].arranged, "what nests under an item stands in nothing")
        XCTAssertEqual(SidebarArrangementRows.item(folder), "folder:f")

        // Folded, its items fold away; a closed glyph.
        let folded = folderRows(collapsed: ["f"])
        XCTAssertEqual(folded[4].mark, .glyph("folder-outline"))
        XCTAssertEqual(Rows.visible(folded).map(\.id), ["task:landing", "arrangement:gap:tiles", "arrangement:tiles:tiles", "arrangement:gap:recents", "folder:f"])
        // Not in this space: its items stand on their own.
        let elsewhere = SidebarArrangementRows.make(home, space: .init(id: "home", name: "Home", recents: ["bot:research"]), folders: [.init(id: "f", name: "Launch", items: ["bot:research"])])
        XCTAssertTrue(elsewhere.contains { $0.id == "bot:research" && $0.depth == 0 })
    }

    func testASharedFolderIsMarkedNewAndByWhomAndListedNowhereElse() {
        let shared = ["folder:f": SidebarArrangement.Shared(byUserId: "anna", at: 1000, new: true, title: "Launch")]
        let users = ["anna": TeamUser(id: "anna", name: "Anna")]
        let placeable = SidebarArrangementRows.sharing(home, shared: shared, users: users)
        XCTAssertEqual(placeable, home, "no row of its own outside the layout")
        let rows = SidebarArrangementRows.marking(folderRows(), shared: shared, users: users)
        let folder = rows.first { $0.id == "folder:f" }
        XCTAssertEqual(folder?.share?.item, .folder("f"))
        XCTAssertEqual(folder?.isNew, true)
        XCTAssertEqual(folder?.sharedByName, "Anna")
        let seen = SidebarArrangementRows.marking(folderRows(), shared: shared, users: users, seen: ["folder:f"])
        XCTAssertEqual(seen.first { $0.id == "folder:f" }?.isNew, false, "opened here: new no longer")
    }

    func testAFolderWearsItsFirstItemsOwnPictureAndAnEmptyOneHasAPlace() {
        var drawn = home
        drawn[drawn.firstIndex { $0.id == "task:crash" }!].mark = .image(path: "/p.png", thumbhash: nil)
        let rows = SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(drawn, space: folderSpace, folders: [.init(id: "f", name: "Launch", items: ["task:crash"])]))
        XCTAssertEqual(rows.first { $0.id == "folder:f" }?.mark, .image(path: "/p.png", thumbhash: nil))
        XCTAssertNil(SidebarArrangementRows.ownPicture(.placeholder(seed: "x")))
        // Its own comes before its first item's, folded or not, shared or not.
        let own = SidebarArrangement.Folder(id: "f", name: "Launch", items: ["task:crash"], avatar: .init(kind: "emoji", emoji: "🚀"))
        for collapsed in [Set<String>(), ["f"]] {
            let made = SidebarArrangementRows.make(drawn, space: folderSpace, folders: [own], collapsed: collapsed)
            let marked = SidebarArrangementRows.marking(made, shared: ["folder:f": .init(byUserId: "anna", at: 1, new: true)])
            XCTAssertEqual(marked.first { $0.id == "folder:f" }?.mark, .icon(path: EntityEmoji.path("🚀"), face: EntityFace(emoji: "🚀")))
            XCTAssertEqual(marked.first { $0.id == "folder:f" }?.isNew, true)
        }

        let empty = folderRows(items: [])
        let index = empty.firstIndex { $0.id == "folder:f" }!
        XCTAssertEqual(empty[index + 1].id, SidebarArrangementRows.folderEmptyId("f"))
        XCTAssertEqual(empty[index + 1].arranged, Row.Arranged(item: nil, widgetId: nil, placed: true, folderId: "f"))
        let filled = SidebarArrangementRows.moved(empty, item: "task:landing", to: .init(widgetId: "folder:f", index: 0))
        let at = filled.firstIndex { $0.id == "folder:f" }!
        XCTAssertEqual(filled[at + 1].id, "task:landing", "set down in its place")
        XCTAssertEqual(filled[at + 1].depth, 1)
        XCTAssertFalse(filled.contains { $0.id == SidebarArrangementRows.folderEmptyId("f") })
        XCTAssertEqual(SidebarArrangementRows.move(filled, item: "task:landing")?.widgetId, "folder:f")
    }

    func testAnItemIsCarriedIntoOutOfAndWithinAFolderAndTheFolderAsOneRow() {
        let rows = folderRows()
        let places = SidebarArrangementRows.places(rows)
        XCTAssertEqual(places.map(\.widgetId), ["pins", "tiles", nil, "folder:f"])
        XCTAssertEqual(places.first { $0.widgetId == "folder:f" }?.items, ["task:crash", "bot:research"])
        XCTAssertEqual(places.first { $0.widgetId == nil }?.items, ["folder:f"], "the recents are one place, around the folder's")

        // Within: after the other one.
        let within = SidebarArrangementRows.moved(rows, item: "task:crash", to: .init(widgetId: "folder:f", index: 1))
        XCTAssertEqual(within[4...7].map(\.id), ["folder:f", "bot:research", "task:crash", "session:crash-sub"])
        XCTAssertEqual(within[6...7].map(\.depth), [1, 2])
        XCTAssertEqual(SidebarArrangementRows.move(within, item: "task:crash")?.after, .after("bot:research"))

        // Out: to the recents, at the top level with what nests under it.
        let out = SidebarArrangementRows.moved(rows, item: "task:crash", to: .init(widgetId: nil, index: 1))
        XCTAssertEqual(out[4...7].map(\.id), ["folder:f", "bot:research", "task:crash", "session:crash-sub"])
        XCTAssertEqual(out[6...7].map(\.depth), [0, 1])
        XCTAssertEqual(out[6].arranged, Row.Arranged(item: "task:crash", widgetId: nil, placed: true))
        let move = SidebarArrangementRows.move(out, item: "task:crash")
        XCTAssertNil(move?.widgetId)
        XCTAssertEqual(move?.after, .after("folder:f"))

        // In: from the pins.
        let into = SidebarArrangementRows.moved(rows, item: "task:landing", to: .init(widgetId: "folder:f", index: 0))
        XCTAssertEqual(into.first { $0.id == "task:landing" }?.depth, 1)
        XCTAssertEqual(SidebarArrangementRows.move(into, item: "task:landing")?.widgetId, "folder:f")
        XCTAssertEqual(SidebarArrangementRows.move(into, item: "task:landing")?.after, .first)

        // The folder moves whole, and never among icons or into a folder.
        let pinned = SidebarArrangementRows.moved(rows, item: "folder:f", to: .init(widgetId: "pins", index: 0))
        XCTAssertEqual(pinned.prefix(5).map(\.id), ["folder:f", "task:crash", "session:crash-sub", "bot:research", "task:landing"])
        XCTAssertEqual(SidebarArrangementRows.moved(rows, item: "folder:f", to: .init(widgetId: "tiles", index: 0)), rows)
        XCTAssertEqual(SidebarArrangementRows.moved(rows, item: "folder:f", to: .init(widgetId: "folder:f", index: 0)), rows)
        XCTAssertFalse(SidebarArrangementRows.admits(rows[5], item: "folder:x"))
        XCTAssertTrue(SidebarArrangementRows.admits(rows[5], item: "bot:happy"))
    }

    func testOneSpaceIsDrawnAsItsWidgetsThenItsRecents() {
        let rows = SidebarArrangementRows.make(home, space: space)
        XCTAssertEqual(rows.map(\.id), [
            "direct:feed", "task:crash", "session:crash-sub",
            "arrangement:gap:tiles", "arrangement:tiles:tiles",
            "arrangement:gap:later", "arrangement:empty:later",
            "arrangement:gap:recents", "task:fresh", "task:landing", "bot:research",
        ], "Happy Agent's projects are in no server's layout")
        let tiles = rows[4]
        XCTAssertEqual(tiles.kind, .tiles)
        XCTAssertEqual(tiles.tiles.map(\.id), ["bot:happy", "channel:general"], "a tile is its row alone, without what nests under it")
        XCTAssertEqual(tiles.tiles[0].arranged, Row.Arranged(item: "bot:happy", widgetId: "tiles", placed: true))
        XCTAssertEqual(rows[1].arranged, Row.Arranged(item: "task:crash", widgetId: "pins", placed: true))
        XCTAssertNil(rows[2].arranged, "a subtask travels with its task")
        XCTAssertEqual(rows[8].arranged, Row.Arranged(item: "task:fresh", widgetId: nil, placed: false), "not placed yet: on top of the recents")
        XCTAssertEqual(rows[6].targetKind, SidebarArrangementRows.emptyKind)
        XCTAssertFalse(rows.contains { $0.id == "direct:inbox" || $0.id == "surface:groceries" }, "nothing is drawn outside the layout")
        XCTAssertFalse(rows.contains { $0.id == "direct:artifacts" }, "hidden")
        XCTAssertEqual(SidebarArrangementRows.hidden(home, space: space).map(\.id), ["direct:artifacts"])
    }

    /// Among several spaces the shown one's name heads its widgets.
    func testTheSpacesNameHeadsItsWidgets() {
        let rows = SidebarArrangementRows.make(home, space: space, heading: "Home")
        XCTAssertEqual(Array(rows.map(\.id).prefix(3)), [SidebarArrangementRows.headingId, "direct:feed", "task:crash"])
        XCTAssertEqual(rows[0].kind, .section)
        XCTAssertEqual(rows[0].label, "Home")
        XCTAssertEqual(Array(SidebarArrangementRows.withoutAbove(rows).map(\.id).prefix(2)), [SidebarArrangementRows.headingId, "direct:feed"])
        XCTAssertEqual(Array(SidebarArrangementRows.withoutAbove(SidebarArrangementRows.make(home, space: space)).map(\.id).prefix(2)), ["direct:feed", "task:crash"])
    }

    func testAHiddenListedItemIsNotDrawnUntilItComesBack() {
        var hiding = space
        hiding.hidden.append("task:fresh")
        XCTAssertFalse(SidebarArrangementRows.make(home, space: hiding).contains { $0.id == "task:fresh" })
    }

    func testThePlacesAreEachWidgetsItemsThenTheRecents() {
        let places = SidebarArrangementRows.places(SidebarArrangementRows.make(home, space: space))
        XCTAssertEqual(places.map(\.widgetId), ["pins", "tiles", "later", nil])
        XCTAssertEqual(places.map(\.items), [["nav:activity", "task:crash"], ["bot:happy", "channel:general"], [], ["task:fresh", "task:landing", "bot:research"]])
    }

    /// A row carried from the recents into a pinned list lands where it is
    /// put, its subtasks with it, and the move names the item above it.
    func testARowCarriedAcrossSectionsLandsWithItsSubtasks() {
        let rows = SidebarArrangementRows.make(home, space: space)
        let pinned = SidebarArrangementRows.moved(rows, item: "task:crash", to: .init(widgetId: nil, index: 2))
        XCTAssertEqual(pinned.map(\.id).filter { !$0.hasPrefix("arrangement:gap") }, [
            "direct:feed",
            "arrangement:tiles:tiles",
            "arrangement:empty:later",
            "task:fresh", "task:landing", "task:crash", "session:crash-sub", "bot:research",
        ])
        XCTAssertEqual(pinned.first { $0.id == "task:crash" }?.arranged?.widgetId, nil)
        XCTAssertEqual(SidebarArrangementRows.move(pinned, item: "task:crash")?.widgetId, .some(nil))
        XCTAssertEqual(SidebarArrangementRows.move(pinned, item: "task:crash")?.after, .after("task:landing"))
    }

    /// Set down under something the server hasn't placed, the move names the
    /// nearest placed item above it, or first: an unplaced one would be refused.
    func testTheMoveSkipsWhatTheServerHasNotPlaced() {
        let rows = SidebarArrangementRows.make(home, space: space)
        let first = SidebarArrangementRows.moved(rows, item: "bot:research", to: .init(widgetId: nil, index: 1))
        XCTAssertEqual(SidebarArrangementRows.places(first).last?.items, ["task:fresh", "bot:research", "task:landing"])
        XCTAssertEqual(SidebarArrangementRows.move(first, item: "bot:research")?.after, .first)
    }

    func testIntoAnEmptyWidgetAndOutOfOne() {
        let rows = SidebarArrangementRows.make(home, space: space)
        let filled = SidebarArrangementRows.moved(rows, item: "task:landing", to: .init(widgetId: "later", index: 0))
        XCTAssertFalse(filled.contains { $0.id == "arrangement:empty:later" })
        XCTAssertEqual(SidebarArrangementRows.move(filled, item: "task:landing")?.widgetId, "later")
        XCTAssertEqual(SidebarArrangementRows.move(filled, item: "task:landing")?.after, .first)
        let emptied = SidebarArrangementRows.moved(filled, item: "task:landing", to: .init(widgetId: nil, index: 0))
        XCTAssertFalse(emptied.contains { $0.arranged?.widgetId == "later" || $0.id == "arrangement:gap:later" }, "an emptied widget goes, as the store takes it away")
        XCTAssertEqual(SidebarArrangementRows.moved(filled, item: "task:landing", to: .init(widgetId: "later", index: 0)), filled, "alone in it, there is nowhere else to stand")
    }

    func testIntoTheTilesAndOutAsARow() {
        let rows = SidebarArrangementRows.make(home, space: space)
        let tiled = SidebarArrangementRows.moved(rows, item: "task:crash", to: .init(widgetId: "tiles", index: 1))
        let tiles = tiled.first { $0.kind == .tiles }!
        XCTAssertEqual(tiles.tiles.map(\.id), ["bot:happy", "task:crash", "channel:general"])
        XCTAssertFalse(tiled.contains { $0.id == "session:crash-sub" }, "a tile carries no rows under it")
        XCTAssertEqual(SidebarArrangementRows.move(tiled, item: "task:crash")?.widgetId, "tiles")
        XCTAssertEqual(SidebarArrangementRows.move(tiled, item: "task:crash")?.after, .after("bot:happy"))
        let listed = SidebarArrangementRows.moved(rows, item: "channel:general", to: .init(widgetId: "pins", index: 0))
        XCTAssertEqual(listed.first { $0.kind == .tiles }?.tiles.map(\.id), ["bot:happy"])
        XCTAssertEqual(SidebarArrangementRows.move(listed, item: "channel:general")?.after, .first)
        let emptied = SidebarArrangementRows.moved(listed, item: "bot:happy", to: .init(widgetId: nil, index: 0))
        XCTAssertFalse(emptied.contains { $0.arranged?.widgetId == "tiles" }, "an emptied icons widget goes")
    }

    /// An avatars widget draws its items as large tiles, and takes one only
    /// while it has room.
    func testAnAvatarsWidgetDrawsLargeTilesAndTakesOneWithRoom() {
        var large = space
        large.widgets.insert(.init(id: "large", kind: .avatars, items: ["bot:happy"]), at: 0)
        large.widgets[2].items = ["channel:general"]
        let rows = SidebarArrangementRows.make(home, space: large)
        let avatars = rows.first { $0.id == SidebarArrangementRows.tilesId("large") }!
        XCTAssertEqual(avatars.kind, .tiles)
        XCTAssertTrue(avatars.avatars)
        XCTAssertFalse(rows.first { $0.id == SidebarArrangementRows.tilesId("tiles") }!.avatars)
        XCTAssertEqual(avatars.tiles.map(\.id), ["bot:happy"])
        XCTAssertEqual(SidebarArrangementRows.places(rows).first?.widgetId, "large")

        XCTAssertTrue(SidebarArrangementRows.admits(avatars, item: "bot:research"))
        XCTAssertTrue(SidebarArrangementRows.admits(avatars, item: "task:crash"), "a small icon goes large")
        XCTAssertFalse(SidebarArrangementRows.admits(avatars, item: "folder:f"))
        XCTAssertEqual(SidebarArrangementRows.moved(rows, item: "folder:f", to: .init(widgetId: "large", index: 0)), rows, "refused: nothing moves")
        let two = SidebarArrangementRows.moved(rows, item: "bot:research", to: .init(widgetId: "large", index: 0))
        XCTAssertEqual(two.first { $0.id == SidebarArrangementRows.tilesId("large") }?.tiles.map(\.id), ["bot:research", "bot:happy"])
        XCTAssertEqual(SidebarArrangementRows.move(two, item: "bot:research")?.after, .first)

        var full = large
        full.widgets[0].items = ["bot:happy", "bot:a", "bot:b"]
        let fullRow = SidebarArrangementRows.tiles("large", kind: .avatars, ["bot:happy", "bot:a", "bot:b"].map { id in
            var tile = row(id, "bot")
            tile.arranged = Row.Arranged(item: id, widgetId: "large", placed: true)
            return tile
        })
        XCTAssertFalse(SidebarArrangementRows.admits(fullRow, item: "bot:research"), "full")
        XCTAssertTrue(SidebarArrangementRows.admits(fullRow, item: "bot:a"), "already there: it may move within")

        // Emptied by a carry, it goes at once with its gap: nothing drawn, no placeholder.
        let emptied = SidebarArrangementRows.moved(rows, item: "bot:happy", to: .init(widgetId: nil, index: 0))
        XCTAssertFalse(emptied.contains { $0.arranged?.widgetId == "large" })
        XCTAssertFalse(emptied.contains { $0.id == "arrangement:gap:large" })
        XCTAssertEqual(SidebarArrangementRows.places(emptied).first?.widgetId, "pins")
    }

    /// An empty avatars widget draws nothing, no gap either, as desktop's;
    /// an empty list or icons widget keeps its place.
    func testAnEmptyAvatarsWidgetDrawsNothing() {
        var empty = space
        empty.widgets.insert(.init(id: "large", kind: .avatars, items: []), at: 1)
        let rows = SidebarArrangementRows.make(home, space: empty)
        XCTAssertEqual(rows.map(\.id), SidebarArrangementRows.make(home, space: space).map(\.id))
        XCTAssertFalse(rows.contains { $0.arranged?.widgetId == "large" })
        XCTAssertTrue(rows.contains { $0.id == SidebarArrangementRows.emptyId("later") }, "an empty list still shows")
    }

    /// A widget's card carried is an entry like any other: where it is set
    /// down is told as its widget and the placed item above it, or first.
    func testACarriedWidgetCardIsToldAsItsWidgetAndTheItemAboveIt() {
        let widget = Widget.read(WidgetTests.served(id: "w1"))!
        let rows = SidebarArrangementRows.make(WidgetRows.inserting([widget], into: home), space: SidebarArrangement.Space(id: "home", name: "Home", widgets: [
            .init(id: "pins", kind: .list, items: ["nav:activity", "widget:w1", "task:crash", "nav:automations"]),
            .init(id: "tiles", kind: .icons, items: ["bot:happy", "channel:general"]),
        ], recents: ["task:landing", "bot:research"]))
        func drop(_ widgetId: String?, _ index: Int) -> (widgetId: String?, after: SidebarArrangement.Op.Place)? {
            SidebarArrangementRows.move(SidebarArrangementRows.moved(rows, item: "widget:w1", to: .init(widgetId: widgetId, index: index)), item: "widget:w1")
        }
        XCTAssertEqual(drop("pins", 0)?.widgetId, "pins")
        XCTAssertEqual(drop("pins", 0)?.after, .first, "the top of its widget")
        XCTAssertEqual(drop("pins", 1)?.after, .after("nav:activity"), "the middle")
        XCTAssertEqual(drop("pins", 2)?.after, .after("task:crash"), "the end")
        XCTAssertEqual(drop("tiles", 1)?.widgetId, "tiles", "another widget, among its icons")
        XCTAssertEqual(drop("tiles", 1)?.after, .after("bot:happy"))
        // The recents, under the task the server hasn't placed yet and the first it has.
        let recents = drop(nil, 2)
        XCTAssertNil(recents?.widgetId, "the recents: unpinned")
        XCTAssertEqual(recents?.after, .after("task:landing"))
        XCTAssertEqual(drop(nil, 1)?.after, .first, "an unplaced one above it is never named")
        let carried = SidebarArrangementRows.moved(rows, item: "widget:w1", to: .init(widgetId: nil, index: 0))
        XCTAssertEqual(carried.first { $0.id == "widget:w1" }?.kind, .card, "still its card among the recents")
        let tiled = SidebarArrangementRows.moved(rows, item: "widget:w1", to: .init(widgetId: "tiles", index: 0))
        XCTAssertEqual(tiled.first { $0.kind == .tiles }?.tiles.first?.kind, .space, "a named tile among icons")
    }

    /// Let go in a widget of its own: a card of one tile after the one
    /// named, before the recents where that one isn't drawn, first for none.
    func testLetGoInAWidgetOfItsOwn() {
        let rows = SidebarArrangementRows.make(home, space: space)
        func ids(_ kind: SidebarArrangement.WidgetKind, after: String?, item: String = "bot:research") -> [String] {
            SidebarArrangementRows.landed(rows, item: item, on: .apart(kind: kind, after: after, widgetId: "local-w")).rows.map(\.id)
        }
        XCTAssertEqual(ids(.icons, after: "tiles"), [
            "direct:feed", "task:crash", "session:crash-sub", "arrangement:gap:tiles", "arrangement:tiles:tiles",
            "arrangement:gap:local-w", "arrangement:tiles:local-w", "arrangement:gap:later", "arrangement:empty:later",
            "arrangement:gap:recents", "task:fresh", "task:landing",
        ])
        XCTAssertEqual(Array(ids(.icons, after: nil).prefix(3)), ["arrangement:tiles:local-w", "arrangement:gap:pins", "direct:feed"])
        XCTAssertEqual(Array(ids(.list, after: "gone", item: "task:crash").suffix(6)),
                       ["task:crash", "session:crash-sub", "arrangement:gap:recents", "task:fresh", "task:landing", "bot:research"])
        let landed = SidebarArrangementRows.landed(rows, item: "bot:research", on: .apart(kind: .avatars, after: "pins", widgetId: "local-w"))
        XCTAssertEqual(landed.change, .apart("bot:research", kind: .avatars, after: "pins", widgetId: "local-w"))
        let tiles = landed.rows.first { $0.id == "arrangement:tiles:local-w" }
        XCTAssertEqual(tiles?.avatars, true)
        XCTAssertEqual(tiles?.tiles.map(\.arranged), [Row.Arranged(item: "bot:research", widgetId: "local-w", placed: true)])
        XCTAssertNil(SidebarArrangementRows.landed(rows, item: "folder:f", on: .apart(kind: .icons, after: nil, widgetId: "w")).change, "a folder is a whole row")
    }

    /// What is drawn as it is let go is what the store draws after it: no
    /// row is another one, so nothing moves once it lands.
    func testWhatIsDrawnWhenLetGoIsWhatTheStoreDraws() {
        let start = SidebarArrangement(spaces: [space], revision: 1, folders: [.init(id: "f", name: "F", items: ["task:landing"])])
        var layout = start
        layout.spaces[0].recents = ["folder:f", "bot:research"]
        layout.spaces[0].hidden.append("task:fresh")
        layout.spaces[0].widgets.removeLast()
        func made(_ layout: SidebarArrangement) -> [Row] { SidebarArrangementRows.make(home, space: layout.spaces[0], folders: layout.folders) }
        let rows = made(layout)
        let landings: [(String, SidebarArrangementRows.Landing)] = [
            ("task:crash", .place(.init(widgetId: nil, index: 0))), ("task:crash", .place(.init(widgetId: "tiles", index: 2))),
            ("bot:happy", .place(.init(widgetId: "pins", index: 1))), ("bot:research", .place(.init(widgetId: "pins", index: 2))),
            ("bot:research", .apart(kind: .icons, after: "pins", widgetId: "w")), ("nav:activity", .apart(kind: .avatars, after: "tiles", widgetId: "w")),
            ("task:crash", .into(folderId: "f")), ("folder:f", .place(.init(widgetId: "pins", index: 0))), ("task:landing", .place(.init(widgetId: "tiles", index: 0))),
        ]
        for (item, landing) in landings {
            let landed = SidebarArrangementRows.landed(rows, item: item, on: landing)
            let after: SidebarArrangement
            switch landed.change {
            case .item(_, let widgetId, let place)?:
                if let folder = widgetId.flatMap(SidebarArrangement.folderId) {
                    after = layout.applying(.folderItemMove(spaceId: "home", folderId: folder, item: item, after: place))
                } else {
                    after = layout.applying(.itemMove(spaceId: "home", item: item, widgetId: widgetId, after: place))
                }
            case .apart(_, let kind, let place, let widgetId)?:
                after = layout.applying(.widgetCreate(spaceId: "home", widgetId: widgetId, kind: kind, afterWidgetId: place))
                    .applying(.itemMove(spaceId: "home", item: item, widgetId: widgetId, after: .first))
            default: return XCTFail("\(item) didn't land")
            }
            // A widget's own block goes back to its row's as the bot it was among tiles.
            let drawn = made(after)
            XCTAssertEqual(landed.rows.map(\.id).filter { !$0.hasPrefix("session:") }, drawn.map(\.id).filter { !$0.hasPrefix("session:") }, "\(item) on \(landing)")
            XCTAssertEqual(landed.rows.map(\.arranged).compactMap { $0 }, drawn.map(\.arranged).compactMap { $0 }, "\(item) on \(landing)")
        }
    }

    /// Let go on a folder's row: last in it, out of sight in a folded one.
    func testLetGoOnAFolder() {
        let open = SidebarArrangementRows.landed(folderRows(), item: "task:landing", on: .into(folderId: "f"))
        XCTAssertEqual(open.change, .item("task:landing", widgetId: "folder:f", after: .stays))
        XCTAssertEqual(open.rows.map(\.id), ["arrangement:tiles:tiles", "arrangement:gap:recents", "folder:f", "task:crash", "session:crash-sub", "bot:research", "task:landing"],
                       "the widget it was alone in goes")
        let folded = SidebarArrangementRows.landed(Rows.visible(folderRows(collapsed: ["f"])), item: "task:landing", on: .into(folderId: "f"))
        XCTAssertEqual(folded.rows.map(\.id), ["arrangement:tiles:tiles", "arrangement:gap:recents", "folder:f"])
        XCTAssertEqual(folded.change, open.change)
    }

    /// A whole widget is carried to another place among the widgets.
    func testAWidgetIsCarriedWhole() {
        let rows = SidebarArrangementRows.make(home, space: space, heading: "Home")
        let last = SidebarArrangementRows.landed(rows, widget: "pins", after: "later")
        XCTAssertEqual(last.change, .widget("pins", after: "later"))
        XCTAssertEqual(last.rows.prefix(8).map(\.id), [
            SidebarArrangementRows.headingId, "arrangement:tiles:tiles", "arrangement:gap:later", "arrangement:empty:later",
            "arrangement:gap:pins", "direct:feed", "task:crash", "session:crash-sub",
        ])
        let first = SidebarArrangementRows.landed(last.rows, widget: "pins", after: nil)
        XCTAssertEqual(first.rows.map(\.id), rows.map(\.id))
        XCTAssertEqual(first.change, .widget("pins", after: nil))
        XCTAssertNil(SidebarArrangementRows.landed(rows, widget: "pins", after: nil).change, "where it stands")
        XCTAssertNil(SidebarArrangementRows.landed(rows, widget: "tiles", after: "pins").change)
        XCTAssertNil(SidebarArrangementRows.landed(rows, widget: "tiles", after: "tiles").change)
    }

    func testAMoveToWhereItIsChangesNothingDrawn() {
        let rows = SidebarArrangementRows.make(home, space: space)
        XCTAssertEqual(SidebarArrangementRows.moved(rows, item: "task:landing", to: .init(widgetId: nil, index: 1)).map(\.id), rows.map(\.id))
        XCTAssertEqual(SidebarArrangementRows.moved(rows, item: "task:nowhere", to: .init(widgetId: nil, index: 0)), rows)
    }

    /// The server's Projects section, `nav:projects`, is drawn nowhere: not
    /// in a list, as an icon, in the recents, a split or a folder, and
    /// nothing marks where it stands. A project's own tab still is.
    func testTheProjectsSectionIsDrawnNowhere() {
        let projects = [ServerProject(id: "p2", name: "Q1 launch"), ServerProject(id: "p1", name: "Hiring")]
        let rows = [row("direct:feed", "feed"), row("task:crash", "task"), row("task:landing", "task"), row("direct:files", "files")]
            + projects.map { $0.row() } + ServerProject.section(projects, title: "Projects")
        func ids(_ space: SidebarArrangement.Space, folders: [SidebarArrangement.Folder] = []) -> [String] {
            SidebarArrangementRows.make(rows, space: space, folders: folders).map(\.id)
        }
        let space = SidebarArrangement.Space(id: "home", name: "Home", widgets: [.init(id: "pages", kind: .list, items: ["nav:activity", "nav:projects", "nav:files"])],
                                             recents: ["task:crash", "nav:projects", "project:p1", "task:landing"])
        XCTAssertEqual(ids(space), ["direct:feed", "direct:files", "arrangement:gap:recents", "task:crash", "serverProject:p1", "task:landing"], "one card, no gap where it stood")

        // A widget of nothing else leaves no place; one that is empty still does.
        for kind in [SidebarArrangement.WidgetKind.list, .icons] {
            XCTAssertEqual(ids(.init(id: "home", name: "Home", widgets: [.init(id: "w", kind: kind, items: ["nav:projects"])], recents: ["task:crash", "task:landing"])),
                           ["task:crash", "task:landing"])
            XCTAssertEqual(ids(.init(id: "home", name: "Home", widgets: [.init(id: "w", kind: kind)], recents: ["task:crash", "task:landing"])).first, SidebarArrangementRows.emptyId("w"))
        }
        let tiles = SidebarArrangementRows.make(rows, space: .init(id: "home", name: "Home", widgets: [.init(id: "w", kind: .icons, items: ["nav:projects", "nav:activity"])]))
        XCTAssertEqual(tiles[0].tiles.map(\.id), ["direct:feed"])
        // Half of a split, the other stands as itself; in a folder, left out.
        XCTAssertEqual(ids(.init(id: "home", name: "Home", recents: ["split:x", "task:landing"], splits: [.init(id: "x", items: ["nav:projects", "task:crash"])])), ["task:crash", "task:landing"])
        XCTAssertEqual(ids(.init(id: "home", name: "Home", recents: ["folder:f", "task:landing"]), folders: [.init(id: "f", name: "F", items: ["nav:projects", "task:crash"])]),
                       ["folder:f", "task:crash", "task:landing"])
        XCTAssertEqual(SidebarArrangementRows.hidden(rows, space: .init(id: "home", name: "Home", hidden: ["nav:projects"])), [])
    }

    /// Its neighbours move over it: each lands where it was set down, and
    /// the entry nothing draws keeps its place in the layout.
    func testAnItemMovesPastTheUndrawnProjectsSection() {
        let rows = [row("direct:feed", "feed"), row("direct:files", "files"), row("task:crash", "task")]
            + ServerProject.section([ServerProject(id: "p1", name: "Hiring")], title: "Projects")
        let start = SidebarArrangement(spaces: [.init(id: "home", name: "Home", widgets: [.init(id: "pages", kind: .list, items: ["nav:activity", "nav:projects", "nav:files"])],
                                                      recents: ["task:crash"])], revision: 1)
        let drawn = SidebarArrangementRows.make(rows, space: start.spaces[0])
        func landed(_ item: String, at index: Int, file: StaticString = #filePath, line: UInt = #line) -> [String] {
            let moved = SidebarArrangementRows.moved(drawn, item: item, to: .init(widgetId: "pages", index: index))
            guard let move = SidebarArrangementRows.move(moved, item: item) else { XCTFail("not drawn", file: file, line: line); return [] }
            let after = start.applying(.itemMove(spaceId: "home", item: item, widgetId: move.widgetId, after: move.after)).spaces[0]
            let shown = SidebarArrangementRows.places(SidebarArrangementRows.make(rows, space: after)).first?.items
            XCTAssertEqual(shown, SidebarArrangementRows.places(moved).first?.items, "drawn where it was set down", file: file, line: line)
            return after.widgets[0].items
        }
        XCTAssertEqual(landed("nav:files", at: 0), ["nav:files", "nav:activity", "nav:projects"])
        XCTAssertEqual(landed("nav:activity", at: 1), ["nav:projects", "nav:files", "nav:activity"])
        XCTAssertEqual(landed("task:crash", at: 1), ["nav:activity", "task:crash", "nav:projects", "nav:files"])
        XCTAssertEqual(landed("task:crash", at: 2), ["nav:activity", "nav:projects", "nav:files", "task:crash"])
    }
}
