import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// The new sidebar's layout (happy-cluster `docs/sidebar-layout.md`): read
/// in the server's order, changed here as the server will change it, and
/// sent as the routes take it.
final class SidebarArrangementTests: XCTestCase {
    static func sidebar(revision: Int = 3, extra: [JSONValue] = [], hidden: [JSONValue] = []) -> JSONValue {
        func entry(_ space: String, _ item: String, _ widget: String?, _ key: String) -> JSONValue {
            .object(["spaceId": .string(space), "item": .string(item), "widgetId": widget.map(JSONValue.string) ?? .null, "orderKey": .string(key)])
        }
        return .object([
            "revision": .number(Double(revision)),
            "spaces": .array([
                .object(["id": "work", "name": "Work", "orderKey": "b", "widgets": .array([])]),
                .object(["id": "home", "name": "Home", "orderKey": "a", "widgets": .array([
                    .object(["id": "tiles", "kind": "icons", "orderKey": "b"]),
                    .object(["id": "pins", "kind": "list", "orderKey": "a"]),
                    .object(["id": "odd", "kind": "grid", "orderKey": "c"]),
                ])]),
            ]),
            "entries": .array([
                entry("home", "nav:artifacts", "pins", "b"),
                entry("home", "nav:activity", "pins", "a"),
                entry("home", "bot:happy", "tiles", "a"),
                entry("home", "task:crash", nil, "b"),
                entry("home", "task:landing", nil, "a"),
                entry("home", "nav:nowhere", nil, "c"),
                entry("home", "folder:x", nil, "d"),
                // Another space's widget: nowhere to stand here.
                entry("home", "task:report", "elsewhere", "e"),
                entry("work", "task:crash", nil, "a"),
            ] + extra),
            "hidden": .array([.object(["spaceId": "home", "item": "bot:research"])] + hidden),
        ])
    }

    func testAReadIsInTheServersOrder() throws {
        let read = try XCTUnwrap(SidebarArrangement.read(Self.sidebar()))
        XCTAssertEqual(read.revision, 3)
        XCTAssertEqual(read.spaces.map(\.name), ["Home", "Work"])
        let home = read.spaces[0]
        XCTAssertEqual(home.widgets.map(\.id), ["pins", "tiles"], "a widget of a kind this app can't draw is left out")
        XCTAssertEqual(home.widgets[0].items, ["nav:activity", "nav:artifacts"])
        XCTAssertEqual(home.widgets[1].kind, .icons)
        XCTAssertEqual(home.widgets[1].items, ["bot:happy"])
        XCTAssertEqual(home.recents, ["task:landing", "task:crash"], "items this app can't name are left out")
        XCTAssertEqual(home.hidden, ["bot:research"])
        XCTAssertEqual(read.spaces[1].recents, ["task:crash"])
        XCTAssertNil(SidebarArrangement.read(.object(["spaces": .array([])])), "no entries or revision")
    }

    func testItemsAreTheGrammarsKinds() {
        for item in ["nav:activity", "nav:pipelines", "bot:a1", "task:t", "channel:c", "automaton:x", "space:s", "folder:x"] { XCTAssertTrue(SidebarArrangement.isItem(item), item) }
        for item in ["nav:home", "grid:x", "bot:", ":x", "bot"] { XCTAssertFalse(SidebarArrangement.isItem(item), item) }
    }

    private var home: SidebarArrangement { SidebarArrangement.read(Self.sidebar())! }

    /// Home's pins with a split of a bot and a task between its two pages.
    private var splitHome: SidebarArrangement {
        SidebarArrangement(spaces: [.init(id: "home", name: "Home", widgets: [
            .init(id: "pins", kind: .list, items: ["nav:activity", "split:x", "nav:artifacts"]),
            .init(id: "tiles", kind: .icons, items: ["bot:happy"]),
        ], recents: ["task:landing"], splits: [.init(id: "x", items: ["bot:research", "task:crash"], ratio: 0.4)])], revision: 1)
    }

    func testASplitIsReadWithItsTwoItems() throws {
        guard case .object(var fields) = Self.sidebar(extra: [
            .object(["spaceId": "home", "item": "split:x", "widgetId": .null, "orderKey": "aa"]),
            .object(["spaceId": "home", "item": "split:gone", "widgetId": .null, "orderKey": "ab"]),
        ]) else { return XCTFail("no sidebar") }
        fields["splits"] = .array([.object(["id": "x", "spaceId": "home", "items": .array(["bot:research", "bot:release"]), "ratio": .number(0.4)])])
        let home = try XCTUnwrap(SidebarArrangement.read(.object(fields))).spaces[0]
        XCTAssertEqual(home.recents, ["task:landing", "split:x", "task:crash"], "one whose items are not said is left out")
        XCTAssertEqual(home.splits, [.init(id: "x", items: ["bot:research", "bot:release"], ratio: 0.4)])
        XCTAssertTrue(home.places("bot:release"), "half of a split stands in it")
    }

    func testASplitSeparatesMovesAndGoesAsOneAndAHalfTakenOutLeavesTheOther() {
        let start = splitHome
        let apart = start.applying(.splitRemove(spaceId: "home", splitId: "x")).spaces[0]
        XCTAssertEqual(apart.widgets[0].items, ["nav:activity", "bot:research", "task:crash", "nav:artifacts"])
        XCTAssertEqual(apart.splits, [])
        let moved = start.applying(.itemMove(spaceId: "home", item: "split:x", widgetId: nil, after: .stays)).spaces[0]
        XCTAssertEqual(moved.recents, ["split:x", "task:landing"])
        XCTAssertEqual(moved.splits.count, 1)
        let out = start.applying(.itemMove(spaceId: "home", item: "bot:research", widgetId: "tiles", after: .stays)).spaces[0]
        XCTAssertEqual(out.widgets.map(\.items), [["nav:activity", "task:crash", "nav:artifacts"], ["bot:happy", "bot:research"]])
        XCTAssertEqual(out.splits, [])
        let hidden = start.applying(.itemRemove(spaceId: "home", item: "split:x")).spaces[0]
        XCTAssertEqual(hidden.widgets[0].items, ["nav:activity", "nav:artifacts"])
        XCTAssertEqual(hidden.hidden, ["bot:research", "task:crash"], "a split goes with both its items")
        let one = start.applying(.itemRemove(spaceId: "home", item: "task:crash")).spaces[0]
        XCTAssertEqual(one.widgets[0].items, ["nav:activity", "bot:research", "nav:artifacts"])
        XCTAssertEqual(one.hidden, ["task:crash"])
        XCTAssertEqual(start.applying(.itemOpen(spaceId: "home", item: "task:crash")), start, "it stands there already")
        XCTAssertEqual(start.applying(.itemMove(spaceId: "home", item: "split:x", widgetId: "tiles", after: .stays)), start, "never among icons")
        let request = SidebarArrangement.Op.splitRemove(spaceId: "home", splitId: "x").request(mutationId: "m")
        XCTAssertEqual(request, .init(method: "DELETE", path: "/v0/sidebar/splits/x", body: .object(["mutationId": "m"])))
    }

    func testAFolderIsReadWithItsItemsAndOneNotSaidIsLeftOut() throws {
        guard case .object(var fields) = Self.sidebar(extra: [.object(["spaceId": "home", "item": "folder:gone", "widgetId": .null, "orderKey": "da"])]) else {
            return XCTFail("no sidebar")
        }
        fields["folders"] = .array([.object(["id": "x", "name": "Launch", "items": .array(["task:report", "split:y", "folder:z", "bot:research"]),
                                             "createdBy": "u1", "revision": 4, "shared": .bool(true)])])
        let read = try XCTUnwrap(SidebarArrangement.read(.object(fields)))
        XCTAssertEqual(read.spaces[0].recents, ["task:landing", "task:crash", "folder:x"], "one whose folder is not said is left out")
        XCTAssertEqual(read.folders, [.init(id: "x", name: "Launch", items: ["task:report", "bot:research"], createdBy: "u1", revision: 4, shared: true)],
                       "a split or a folder is never in one")
        XCTAssertEqual(read.folders(in: read.spaces[0]).map(\.id), ["x"])
        XCTAssertEqual(read.folder(holding: "bot:research", in: read.spaces[0])?.id, "x")
        XCTAssertNil(read.folder(holding: "bot:research", in: read.spaces[1]), "it stands only in Home")
    }

    /// A folder's picture is the avatar union every entity has, kept with
    /// the layout, and a changed one is another mark.
    func testAFoldersPicture() throws {
        func folder(_ avatar: JSONValue?) throws -> SidebarArrangement.Folder {
            guard case .object(var fields) = Self.sidebar() else { throw CancellationError() }
            var made: [String: JSONValue] = ["id": "x", "name": "Launch", "items": .array([]), "revision": 4]
            made["avatar"] = avatar
            fields["folders"] = .array([.object(made)])
            let read = try XCTUnwrap(SidebarArrangement.read(.object(fields)))
            XCTAssertEqual(try JSONDecoder().decode(SidebarArrangement.self, from: JSONEncoder().encode(read)), read, "kept whole")
            return read.folders[0]
        }
        let path = "/v0/sidebar/folders/x/avatar"
        XCTAssertEqual(EntityIconTarget.sidebarFolder("x").path, path)
        for none in [nil, .null, "odd", .object(["kind": "hologram"])] as [JSONValue?] { XCTAssertNil(try folder(none).mark) }
        XCTAssertEqual(try folder(.object(["kind": "image", "thumbhash": "a+b", "source": "user"])).mark, .image(path: path + "?v=a%2Bb", thumbhash: "a+b"))
        XCTAssertEqual(try folder(.object(["kind": "emoji", "emoji": "🚀"])).mark, .icon(path: EntityEmoji.path("🚀"), face: EntityFace(emoji: "🚀")))
        let icon = try folder(.object(["kind": "icon", "source": "catalog", "name": "rocket", "color": "#1a73e8", "darkColor": "#8ab4f8"]))
        XCTAssertEqual(icon.mark, .icon(path: EntityIcon(name: "rocket", color: "#1a73e8").path, face: EntityFace(color: "#1a73e8", darkColor: "#8ab4f8")))
        XCTAssertEqual(icon.avatar?.pick, .icon(EntityIcon(name: "rocket", color: "#1a73e8")))
        XCTAssertNotEqual(try folder(.object(["kind": "art", "name": "ocean"])).mark, try folder(.object(["kind": "art", "name": "sunrise"])).mark)
        XCTAssertEqual(try folder(.object(["kind": "emoji", "emoji": "🚀"])).name, "Launch")
    }

    func testALayoutKeptBeforeFoldersHasNone() throws {
        let kept = Data(#"{"spaces":[{"id":"home","name":"Home","widgets":[],"recents":[],"hidden":[]}],"revision":2}"#.utf8)
        XCTAssertEqual(try JSONDecoder().decode(SidebarArrangement.self, from: kept).folders, [])
    }

    /// Home: pins, icons, a folder of two among the recents.
    private var folderHome: SidebarArrangement {
        SidebarArrangement(spaces: [
            .init(id: "home", name: "Home", widgets: [
                .init(id: "pins", kind: .list, items: ["nav:activity", "split:s"]),
                .init(id: "tiles", kind: .icons, items: ["bot:happy"]),
            ], recents: ["task:landing", "folder:f", "task:crash"], hidden: ["bot:gone"], splits: [.init(id: "s", items: ["bot:research", "task:split"])]),
            .init(id: "work", name: "Work", recents: ["folder:f", "task:report"]),
        ], revision: 1, folders: [.init(id: "f", name: "Launch", items: ["task:a", "task:b"])])
    }

    func testAFolderIsMadeWhereItsFirstItemStood() {
        let start = folderHome
        let made = start.applying(.folderCreate(spaceId: "home", folderId: "n", name: nil, items: ["task:crash", "task:landing"]))
        XCTAssertEqual(made.spaces[0].recents, ["folder:f", "folder:n"], "where the first stood; each leaves its own place")
        XCTAssertEqual(made.folder("n"), .init(id: "n", name: "Folder", items: ["task:crash", "task:landing"]))
        let split = start.applying(.folderCreate(spaceId: "home", folderId: "n", name: "Mine", items: ["task:split"]))
        XCTAssertEqual(split.spaces[0].widgets[0].items, ["nav:activity", "bot:research", "folder:n"],
                       "half of a split: the other half keeps its place, the folder right after it")
        XCTAssertEqual(split.spaces[0].splits, [])
        let icon = start.applying(.folderCreate(spaceId: "home", folderId: "n", name: nil, items: ["bot:happy"]))
        XCTAssertEqual(icon.spaces[0].recents.first, "folder:n", "never among icons: on top of the recents")
        XCTAssertEqual(icon.spaces[0].widgets[1].items, [])
        let empty = start.applying(.folderCreate(spaceId: "home", folderId: "n", name: nil, items: []))
        XCTAssertEqual(empty.spaces[0].recents.first, "folder:n")
        let taken = start.applying(.folderCreate(spaceId: "home", folderId: "n", name: nil, items: ["task:a"]))
        XCTAssertEqual(taken.folder("f")?.items, ["task:b"], "it leaves the folder it was in")
        XCTAssertEqual(start.applying(.folderCreate(spaceId: "home", folderId: "n", name: nil, items: ["folder:f"])), start, "never a folder in a folder")
        XCTAssertEqual(start.applying(.folderCreate(spaceId: "home", folderId: "n", name: nil, items: ["split:s"])), start, "nor a split")
        XCTAssertEqual(start.applying(.folderCreate(spaceId: "home", folderId: "f", name: nil, items: [])), start, "an ID already known")
    }

    func testAFolderIsFilledReorderedRenamedEmptiedAndUngroupedForEveryone() {
        let start = folderHome
        let moved = start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "task:crash", after: .after("task:a")))
        XCTAssertEqual(moved.folder("f")?.items, ["task:a", "task:crash", "task:b"])
        XCTAssertEqual(moved.spaces[0].recents, ["task:landing", "folder:f"], "its own place in the space goes")
        let last = start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "bot:research", after: .stays))
        XCTAssertEqual(last.folder("f")?.items, ["task:a", "task:b", "bot:research"], "a new one goes last")
        XCTAssertEqual(last.spaces[0].widgets[0].items, ["nav:activity", "task:split"], "out of its split")
        XCTAssertEqual(start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "task:a", after: .stays)), start, "one in stays put")
        XCTAssertEqual(start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "task:b", after: .first)).folder("f")?.items, ["task:b", "task:a"])
        XCTAssertEqual(start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "task:a", after: .after("task:a"))), start, "never after itself")
        XCTAssertEqual(start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "split:s", after: .stays)), start)
        let unhidden = start.applying(.folderItemMove(spaceId: "home", folderId: "f", item: "bot:gone", after: .stays))
        XCTAssertEqual(unhidden.spaces[0].hidden, [])

        XCTAssertEqual(start.applying(.folderRename(spaceId: "home", folderId: "f", name: "Ship")).folder("f")?.name, "Ship")

        let out = start.applying(.folderItemRemove(spaceId: "home", folderId: "f", item: "task:a"))
        XCTAssertEqual(out.folder("f")?.items, ["task:b"])
        XCTAssertEqual(out.spaces[0].recents, ["task:landing", "folder:f", "task:a", "task:crash"], "right after the folder")
        let emptied = out.applying(.folderItemRemove(spaceId: "home", folderId: "f", item: "task:b"))
        XCTAssertEqual(emptied.folder("f")?.items, [], "an emptied folder stays")

        let ungrouped = start.applying(.folderDelete(spaceId: "home", folderId: "f"))
        XCTAssertNil(ungrouped.folder("f"))
        XCTAssertEqual(ungrouped.spaces[0].recents, ["task:landing", "task:a", "task:b", "task:crash"])
        XCTAssertEqual(ungrouped.spaces[1].recents, ["task:a", "task:b", "task:report"], "in every space it stood in")
    }

    func testAFoldersItemsStandThroughItAndMoveOutOfItForEveryone() {
        let start = folderHome
        XCTAssertEqual(start.applying(.itemOpen(spaceId: "home", item: "task:a")), start, "it stands in the space through its folder")
        let opened = start.applying(.itemOpen(spaceId: "work", item: "task:b"))
        XCTAssertEqual(opened, start, "in Work too")
        let pinned = start.applying(.itemMove(spaceId: "home", item: "task:a", widgetId: "pins", after: .first))
        XCTAssertEqual(pinned.spaces[0].widgets[0].items, ["task:a", "nav:activity", "split:s"])
        XCTAssertEqual(pinned.folder("f")?.items, ["task:b"], "out of the folder, for everyone")
        let removed = start.applying(.itemRemove(spaceId: "home", item: "task:b"))
        XCTAssertEqual(removed.folder("f")?.items, ["task:a"])
        XCTAssertEqual(removed.spaces[0].hidden, ["bot:gone", "task:b"])
        let hidden = start.applying(.itemRemove(spaceId: "home", item: "folder:f"))
        XCTAssertEqual(hidden.spaces[0].recents, ["task:landing", "task:crash"], "a folder leaves the space")
        XCTAssertEqual(hidden.spaces[1].recents, ["folder:f", "task:report"], "and stays in the others")
        XCTAssertEqual(start.applying(.itemMove(spaceId: "home", item: "folder:f", widgetId: "tiles", after: .stays)), start, "never among icons")
        let row = start.applying(.itemMove(spaceId: "home", item: "folder:f", widgetId: "pins", after: .first))
        XCTAssertEqual(row.spaces[0].widgets[0].items, ["folder:f", "nav:activity", "split:s"], "pinned as a row")
        XCTAssertEqual(start.applying(.itemMove(spaceId: "home", item: "folder:unknown", widgetId: nil, after: .first)), start)
        let joined = start.applying(.itemOpen(spaceId: "work", item: "folder:new"))
        XCTAssertEqual(joined.spaces[1].recents.first, "folder:new", "a link joins it on top of the recents")
        XCTAssertFalse(SidebarArrangement.Widget(id: "i", kind: .icons).admits("folder:f"))
    }

    func testFolderChangesAreSentAsTheRoutesTakeThem() {
        func request(_ op: SidebarArrangement.Op) -> SidebarArrangement.Request { op.request(mutationId: "m") }
        XCTAssertEqual(request(.folderCreate(spaceId: "home", folderId: "local-1", name: "Launch", items: ["task:a"])),
                       .init(method: "POST", path: "/v0/sidebar/folders", body: ["spaceId": "home", "name": "Launch", "items": ["task:a"], "mutationId": "m"]))
        XCTAssertEqual(request(.folderCreate(spaceId: "home", folderId: "local-1", name: nil, items: [])).body,
                       ["spaceId": "home", "items": [], "mutationId": "m"], "the server names it")
        XCTAssertEqual(request(.folderRename(spaceId: "home", folderId: "f", name: "Ship")),
                       .init(method: "PATCH", path: "/v0/sidebar/folders/f", body: ["name": "Ship", "mutationId": "m"]))
        XCTAssertEqual(request(.folderItemMove(spaceId: "home", folderId: "f", item: "task:a", after: .after("task:b"))),
                       .init(method: "POST", path: "/v0/sidebar/folders/f/items/move", body: ["spaceId": "home", "item": "task:a", "afterItem": "task:b", "mutationId": "m"]))
        XCTAssertEqual(request(.folderItemMove(spaceId: "home", folderId: "f", item: "task:a", after: .first)).body["afterItem"], .null)
        XCTAssertNil(request(.folderItemMove(spaceId: "home", folderId: "f", item: "task:a", after: .stays)).body["afterItem"])
        XCTAssertEqual(request(.folderItemRemove(spaceId: "home", folderId: "f", item: "task:a")),
                       .init(method: "POST", path: "/v0/sidebar/folders/f/items/remove", body: ["spaceId": "home", "item": "task:a", "mutationId": "m"]))
        XCTAssertEqual(request(.folderDelete(spaceId: "home", folderId: "f")), .init(method: "DELETE", path: "/v0/sidebar/folders/f", body: ["mutationId": "m"]))
        // One queued before the server named the folder follows its name.
        let renamed = SidebarArrangement.Op.itemMove(spaceId: "home", item: "folder:local-1", widgetId: nil, after: .first).renamed { $0 == "local-1" ? "f9" : $0 }
        XCTAssertEqual(renamed, .itemMove(spaceId: "home", item: "folder:f9", widgetId: nil, after: .first))
        XCTAssertEqual(SidebarArrangement.Op.folderRename(spaceId: "home", folderId: "local-1", name: "x").names, ["home", "local-1"])
        XCTAssertEqual(SidebarArrangement.Op.itemRemove(spaceId: "home", item: "folder:local-1").names, ["home", "local-1"])
    }

    func testASpaceKeptBeforeSplitsHasNone() throws {
        let kept = Data(#"{"id":"home","name":"Home","widgets":[],"recents":["task:a"],"hidden":[]}"#.utf8)
        XCTAssertEqual(try JSONDecoder().decode(SidebarArrangement.Space.self, from: kept), .init(id: "home", name: "Home", recents: ["task:a"]))
    }

    func testPinningMovesAnItemIntoAWidgetAndUnpinningToTheTopOfTheRecents() {
        let pinned = home.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: "pins", after: .stays))
        XCTAssertEqual(pinned.spaces[0].widgets[0].items, ["nav:activity", "nav:artifacts", "task:crash"], "last in a widget")
        XCTAssertEqual(pinned.spaces[0].recents, ["task:landing"])
        XCTAssertEqual(pinned.spaces[1], home.spaces[1], "spaces are independent")
        let unpinned = pinned.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: nil, after: .stays))
        XCTAssertEqual(unpinned.spaces[0].recents, ["task:crash", "task:landing"], "first in the recents")
        let after = home.applying(.itemMove(spaceId: "home", item: "bot:happy", widgetId: "pins", after: .after("nav:activity")))
        XCTAssertEqual(after.spaces[0].widgets[0].items, ["nav:activity", "bot:happy", "nav:artifacts"])
        XCTAssertEqual(after.spaces[0].widgets[1].items, [])
        XCTAssertEqual(home.applying(.itemMove(spaceId: "home", item: "task:landing", widgetId: nil, after: .after("task:crash"))).spaces[0].recents, ["task:crash", "task:landing"])
        XCTAssertEqual(home.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: nil, after: .first)).spaces[0].recents, ["task:crash", "task:landing"])
    }

    func testWhatCannotBeDoneThereChangesNothing() {
        XCTAssertEqual(home.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: nil, after: .stays)), home, "already there")
        XCTAssertEqual(home.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: "nowhere", after: .stays)), home)
        XCTAssertEqual(home.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: nil, after: .after("task:missing"))), home)
        XCTAssertEqual(home.applying(.itemMove(spaceId: "nowhere", item: "task:crash", widgetId: nil, after: .first)), home)
        var full = home
        full.spaces[0].widgets[0].items = (0..<96).map { "task:t\($0)" }
        XCTAssertEqual(full.applying(.itemMove(spaceId: "home", item: "task:crash", widgetId: "pins", after: .stays)), full, "96 pinned")
        let one = SidebarArrangement(spaces: [home.spaces[0]], revision: 1)
        XCTAssertEqual(one.applying(.spaceRemove(spaceId: "home")), one, "the last space stays")
    }

    func testRemovingHidesAndOpeningShowsAgain() {
        let removed = home.applying(.itemRemove(spaceId: "home", item: "nav:activity"))
        XCTAssertEqual(removed.spaces[0].widgets[0].items, ["nav:artifacts"])
        XCTAssertEqual(removed.spaces[0].hidden, ["bot:research", "nav:activity"])
        XCTAssertEqual(removed.applying(.itemRemove(spaceId: "home", item: "nav:activity")), removed, "hidden already")
        let opened = removed.applying(.itemOpen(spaceId: "home", item: "bot:research"))
        XCTAssertEqual(opened.spaces[0].recents, ["bot:research", "task:landing", "task:crash"])
        XCTAssertEqual(opened.spaces[0].hidden, ["nav:activity"])
        XCTAssertEqual(opened.applying(.itemOpen(spaceId: "home", item: "task:crash")), opened, "it stands somewhere: nothing moves")
        let moved = removed.applying(.itemMove(spaceId: "home", item: "nav:activity", widgetId: nil, after: .stays))
        XCTAssertEqual(moved.spaces[0].recents.first, "nav:activity", "a move shows a hidden one again")
        XCTAssertFalse(moved.spaces[0].hidden.contains("nav:activity"))
    }

    func testWidgetsAndSpaces() {
        func made(after: String?) -> [String] {
            home.applying(.widgetCreate(spaceId: "home", widgetId: "local-w", kind: .icons, afterWidgetId: after)).spaces[0].widgets.map(\.id)
        }
        XCTAssertEqual(made(after: "tiles"), ["pins", "tiles", "local-w"])
        XCTAssertEqual(made(after: "pins"), ["pins", "local-w", "tiles"])
        XCTAssertEqual(made(after: nil), ["local-w", "pins", "tiles"], "first after nothing")
        XCTAssertEqual(made(after: "gone"), ["pins", "tiles"], "after one that isn't there: refused")
        let gone = home.applying(.widgetRemove(spaceId: "home", widgetId: "pins"))
        XCTAssertEqual(gone.spaces[0].widgets.map(\.id), ["tiles"])
        XCTAssertEqual(gone.spaces[0].recents, ["nav:activity", "nav:artifacts", "task:landing", "task:crash"], "its items to the top of the recents, in order")
        XCTAssertEqual(home.applying(.widgetMove(spaceId: "home", widgetId: "pins", afterWidgetId: "tiles")).spaces[0].widgets.map(\.id), ["tiles", "pins"])
        let made = home.applying(.spaceCreate(spaceId: "local-s", name: "Space 3"))
        XCTAssertEqual(made.spaces.map(\.id), ["home", "work", "local-s"])
        XCTAssertEqual(made.spaces[2].widgets.first?.items, ["nav:activity", "nav:artifacts", "nav:automations"])
        XCTAssertEqual(made.applying(.spaceRename(spaceId: "local-s", name: "Ideas")).spaces[2].name, "Ideas")
        XCTAssertEqual(made.applying(.spaceMove(spaceId: "local-s", afterSpaceId: nil)).spaces.map(\.id), ["local-s", "home", "work"])
        XCTAssertEqual(made.applying(.spaceRemove(spaceId: "home")).spaces.map(\.id), ["work", "local-s"])
    }

    func testEachChangeIsSentAsItsRoute() {
        func sent(_ op: SidebarArrangement.Op) -> SidebarArrangement.Request { op.request(mutationId: "m1") }
        XCTAssertEqual(sent(.itemMove(spaceId: "home", item: "bot:happy", widgetId: "pins", after: .stays)),
                       .init(method: "POST", path: "/v0/sidebar/entries/move", body: ["spaceId": "home", "item": "bot:happy", "widgetId": "pins", "mutationId": "m1"]))
        XCTAssertEqual(sent(.itemMove(spaceId: "home", item: "bot:happy", widgetId: nil, after: .first)).body,
                       ["spaceId": "home", "item": "bot:happy", "widgetId": .null, "afterItem": .null, "mutationId": "m1"])
        XCTAssertEqual(sent(.itemMove(spaceId: "home", item: "bot:happy", widgetId: nil, after: .after("task:a"))).body["afterItem"], "task:a")
        XCTAssertEqual(sent(.itemRemove(spaceId: "home", item: "task:a")), .init(method: "POST", path: "/v0/sidebar/entries/remove", body: ["spaceId": "home", "item": "task:a", "mutationId": "m1"]))
        XCTAssertEqual(sent(.itemOpen(spaceId: "home", item: "task:a")).path, "/v0/sidebar/entries/open")
        XCTAssertEqual(sent(.spaceCreate(spaceId: "local-x", name: "Space 2")), .init(method: "POST", path: "/v0/sidebar/spaces", body: ["name": "Space 2", "mutationId": "m1"]))
        XCTAssertEqual(sent(.spaceRename(spaceId: "s1", name: "Ideas")), .init(method: "PATCH", path: "/v0/sidebar/spaces/s1", body: ["name": "Ideas", "mutationId": "m1"]))
        XCTAssertEqual(sent(.spaceMove(spaceId: "s1", afterSpaceId: nil)).body, ["afterSpaceId": .null, "mutationId": "m1"])
        XCTAssertEqual(sent(.spaceRemove(spaceId: "s1")), .init(method: "DELETE", path: "/v0/sidebar/spaces/s1", body: ["mutationId": "m1"]))
        XCTAssertEqual(sent(.widgetCreate(spaceId: "s1", widgetId: "local-w", kind: .icons, afterWidgetId: "w1")), .init(method: "POST", path: "/v0/sidebar/spaces/s1/widgets", body: ["kind": "icons", "afterWidgetId": "w1", "mutationId": "m1"]))
        XCTAssertEqual(sent(.widgetCreate(spaceId: "s1", widgetId: "local-w", kind: .icons, afterWidgetId: nil)).body["afterWidgetId"], .null)
        XCTAssertEqual(sent(.widgetMove(spaceId: "s1", widgetId: "w1", afterWidgetId: "w2")), .init(method: "PATCH", path: "/v0/sidebar/widgets/w1", body: ["afterWidgetId": "w2", "mutationId": "m1"]))
        XCTAssertEqual(sent(.widgetRemove(spaceId: "s1", widgetId: "w1")), .init(method: "DELETE", path: "/v0/sidebar/widgets/w1", body: ["mutationId": "m1"]))
    }

    /// An avatars widget holds any item but a split or a folder, three at
    /// most; one already in it moves within it when full.
    func testAnAvatarsWidgetIsReadAndTakesOnlyThree() throws {
        func entry(_ item: String, _ key: String) -> JSONValue {
            .object(["spaceId": "home", "item": .string(item), "widgetId": "large", "orderKey": .string(key)])
        }
        guard case .object(var fields) = Self.sidebar(extra: [entry("bot:b", "b"), entry("bot:a", "a")]), case .array(var spaces) = fields["spaces"],
              case .object(var homeSpace) = spaces[1], case .array(var widgets) = homeSpace["widgets"] else { return XCTFail() }
        widgets.append(["id": "large", "kind": "avatars", "orderKey": "0"])
        homeSpace["widgets"] = .array(widgets)
        spaces[1] = .object(homeSpace)
        fields["spaces"] = .array(spaces)
        let read = try XCTUnwrap(SidebarArrangement.read(.object(fields)))
        let large = try XCTUnwrap(read.spaces[0].widgets.first)
        XCTAssertEqual(large.kind, .avatars, "in the server's order: first")
        XCTAssertEqual(large.items, ["bot:a", "bot:b"])
        XCTAssertEqual(SidebarArrangement.WidgetKind(rawValue: "avatars"), .avatars)

        func into(_ layout: SidebarArrangement, _ item: String, after: SidebarArrangement.Op.Place = .stays) -> SidebarArrangement {
            layout.applying(.itemMove(spaceId: "home", item: item, widgetId: "large", after: after))
        }
        XCTAssertEqual(into(read, "task:crash").spaces[0].widgets[0].items, ["bot:a", "bot:b", "task:crash"], "a task goes large too")
        XCTAssertFalse(large.admits("split:x"))
        XCTAssertFalse(large.admits("folder:f"))
        let full = into(read, "bot:happy")
        XCTAssertEqual(full.spaces[0].widgets[0].items, ["bot:a", "bot:b", "bot:happy"], "a third fits")
        XCTAssertEqual(full.spaces[0].widgets.first { $0.id == "tiles" }?.items, [], "and leaves where it stood")
        let fourth = full.applying(.itemOpen(spaceId: "home", item: "bot:research"))
        XCTAssertEqual(into(fourth, "bot:research"), fourth, "a fourth: refused")
        XCTAssertEqual(into(full, "bot:happy", after: .first).spaces[0].widgets[0].items, ["bot:happy", "bot:a", "bot:b"], "reordering a full one works")
        XCTAssertFalse(full.spaces[0].widgets[0].admits("bot:research"))
        XCTAssertTrue(full.spaces[0].widgets[0].admits("bot:a"))
        XCTAssertTrue(SidebarArrangement.Widget(id: "l", kind: .list, items: []).admits("task:x"))
        let listed = full.applying(.itemMove(spaceId: "home", item: "bot:a", widgetId: "pins", after: .stays))
        XCTAssertEqual(listed.spaces[0].widgets[0].items, ["bot:b", "bot:happy"], "out of it to elsewhere is fine")

        let made = read.applying(.widgetCreate(spaceId: "home", widgetId: "local-a", kind: .avatars, afterWidgetId: "tiles"))
        XCTAssertEqual(made.spaces[0].widgets.map(\.id), ["large", "pins", "tiles", "local-a"])
        XCTAssertEqual(SidebarArrangement.Op.widgetCreate(spaceId: "home", widgetId: "local-a", kind: .avatars, afterWidgetId: "tiles").request(mutationId: "m1").body,
                       ["kind": "avatars", "afterWidgetId": "tiles", "mutationId": "m1"])
    }

    func testAChangeQueuedBeforeACreationWasAnsweredNamesWhatTheServerMade() {
        let op = SidebarArrangement.Op.itemMove(spaceId: "local-s", item: "task:a", widgetId: "local-w", after: .stays)
        XCTAssertEqual(op.names, ["local-s", "local-w"])
        let create = SidebarArrangement.Op.widgetCreate(spaceId: "local-s", widgetId: "local-x", kind: .icons, afterWidgetId: "local-w")
        XCTAssertEqual(create.names, ["local-s", "local-w"], "its own new ID aside")
        XCTAssertEqual(create.renamed { ["local-s": "s9", "local-w": "w9", "local-x": "w10"][$0] ?? $0 }, .widgetCreate(spaceId: "s9", widgetId: "local-x", kind: .icons, afterWidgetId: "w9"))
        let named = ["local-s": "s9", "local-w": "w9"]
        XCTAssertEqual(op.renamed { named[$0] ?? $0 }, .itemMove(spaceId: "s9", item: "task:a", widgetId: "w9", after: .stays))
    }
}
