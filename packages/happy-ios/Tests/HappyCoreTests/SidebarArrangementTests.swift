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
        for item in ["nav:activity", "nav:pipelines", "bot:a1", "task:t", "channel:c", "automaton:x", "space:s"] { XCTAssertTrue(SidebarArrangement.isItem(item), item) }
        for item in ["nav:home", "folder:x", "bot:", ":x", "bot"] { XCTAssertFalse(SidebarArrangement.isItem(item), item) }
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
        let widget = home.applying(.widgetCreate(spaceId: "home", widgetId: "local-w", kind: .icons))
        XCTAssertEqual(widget.spaces[0].widgets.map(\.id), ["local-w", "pins", "tiles"], "a new widget goes first")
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
        XCTAssertEqual(sent(.widgetCreate(spaceId: "s1", widgetId: "local-w", kind: .icons)), .init(method: "POST", path: "/v0/sidebar/spaces/s1/widgets", body: ["kind": "icons", "afterWidgetId": .null, "mutationId": "m1"]))
        XCTAssertEqual(sent(.widgetMove(spaceId: "s1", widgetId: "w1", afterWidgetId: "w2")), .init(method: "PATCH", path: "/v0/sidebar/widgets/w1", body: ["afterWidgetId": "w2", "mutationId": "m1"]))
        XCTAssertEqual(sent(.widgetRemove(spaceId: "s1", widgetId: "w1")), .init(method: "DELETE", path: "/v0/sidebar/widgets/w1", body: ["mutationId": "m1"]))
    }

    /// An avatars widget (migration 0415) holds bots only, three at most;
    /// one already in it moves within it when full.
    func testAnAvatarsWidgetIsReadAndTakesOnlyThreeBots() throws {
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
        XCTAssertEqual(into(read, "task:crash"), read, "not a bot: refused")
        XCTAssertEqual(into(read, "nav:activity"), read, "not a bot: refused")
        let full = into(read, "bot:happy")
        XCTAssertEqual(full.spaces[0].widgets[0].items, ["bot:a", "bot:b", "bot:happy"], "a third bot fits")
        XCTAssertEqual(full.spaces[0].widgets.first { $0.id == "tiles" }?.items, [], "and leaves where it stood")
        let fourth = full.applying(.itemOpen(spaceId: "home", item: "bot:research"))
        XCTAssertEqual(into(fourth, "bot:research"), fourth, "a fourth: refused")
        XCTAssertEqual(into(full, "bot:happy", after: .first).spaces[0].widgets[0].items, ["bot:happy", "bot:a", "bot:b"], "reordering a full one works")
        XCTAssertFalse(full.spaces[0].widgets[0].admits("bot:research"))
        XCTAssertTrue(full.spaces[0].widgets[0].admits("bot:a"))
        XCTAssertTrue(SidebarArrangement.Widget(id: "l", kind: .list, items: []).admits("task:x"))
        let listed = full.applying(.itemMove(spaceId: "home", item: "bot:a", widgetId: "pins", after: .stays))
        XCTAssertEqual(listed.spaces[0].widgets[0].items, ["bot:b", "bot:happy"], "out of it to elsewhere is fine")

        let made = read.applying(.widgetCreate(spaceId: "home", widgetId: "local-a", kind: .avatars))
        XCTAssertEqual(made.spaces[0].widgets.map(\.id), ["local-a", "large", "pins", "tiles"])
        XCTAssertEqual(SidebarArrangement.Op.widgetCreate(spaceId: "home", widgetId: "local-a", kind: .avatars).request(mutationId: "m1").body,
                       ["kind": "avatars", "afterWidgetId": .null, "mutationId": "m1"])
    }

    func testAChangeQueuedBeforeACreationWasAnsweredNamesWhatTheServerMade() {
        let op = SidebarArrangement.Op.itemMove(spaceId: "local-s", item: "task:a", widgetId: "local-w", after: .stays)
        XCTAssertEqual(op.names, ["local-s", "local-w"])
        let named = ["local-s": "s9", "local-w": "w9"]
        XCTAssertEqual(op.renamed { named[$0] ?? $0 }, .itemMove(spaceId: "s9", item: "task:a", widgetId: "w9", after: .stays))
    }
}
