import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// What a visit puts in the new sidebar beyond the usual kinds: an
/// artifact, a Surface, a subtask's or helper's conversation, the Inbox and
/// the Spaces catalog, read as items, drawn as rows where home lists them
/// nowhere else, and left out while what draws them isn't known.
final class SidebarPlacedItemsTests: XCTestCase {
    private func row(_ id: String, _ kind: String, depth: Int = 0, agentId: String? = nil) -> Row {
        var row = Row(id: id, nodeId: id, kind: depth == 0 ? .space : .session, depth: depth, label: id, agentId: agentId, targetKind: depth == 0 ? kind : nil)
        if depth == 0, let colon = id.firstIndex(of: ":") { row.targetId = String(id[id.index(after: colon)...]) }
        return row
    }

    /// Home's rows: the Inbox and a vault the person is in, a task with its helper under it.
    private var home: [Row] {
        [
            row("direct:inbox", "inbox"),
            row("surface:files", "surface"),
            row("task:t1", "task", agentId: "t1-agent"),
            row("session:helper", "", depth: 1, agentId: "helper-venue"),
            Row(id: "direct:projects", nodeId: "direct:projects", kind: .section, label: "Projects"),
        ]
    }

    func testTheNewKindsAreItems() {
        for item in ["artifact:a1", "surface:s1", "agent:x1", "nav:inbox", "nav:spaces", "nav:plugins"] { XCTAssertTrue(SidebarArrangement.isItem(item), item) }
        for item in ["artifact:", "nav:nowhere"] { XCTAssertFalse(SidebarArrangement.isItem(item), item) }
        XCTAssertEqual(SidebarArrangementRows.item(PlaceRows.spaces()), "nav:spaces", "the Spaces catalog is its own page")
        XCTAssertEqual(SidebarArrangementRows.item(row("direct:inbox", "inbox")), "nav:inbox")
        XCTAssertEqual(SidebarArrangementRows.item(row("surface:files", "surface")), "surface:files")
    }

    func testPlacedItemsAreDrawnWhereTheLayoutPutsThemAndTheRestLeftOut() {
        let space = SidebarArrangement.Space(id: "home", name: "Home", widgets: [.init(id: "pins", kind: .icons, items: ["artifact:a1"])],
                                             recents: ["task:t1", "agent:helper-venue", "surface:files", "nav:inbox", "nav:spaces", "artifact:gone", "surface:other"])
        let things: [String: SidebarPlacedItems.Thing] = [
            "artifact:a1": .artifact(title: "Launch notes", type: "markdown"),
            "surface:other": .surface(AgentWire.Surface(id: "other", type: "vault", name: "Designs")),
        ]
        XCTAssertEqual(SidebarPlacedItems.missing(home, space: space, things: things), ["artifact:gone"],
                       "the helper is known from under its task, the vault and Inbox from home")
        let rows = SidebarPlacedItems.adding(home, space: space, things: things, servesSpaces: true)
        let drawn = SidebarArrangementRows.make(rows, space: space)
        XCTAssertEqual(drawn.first { $0.kind == .tiles }?.tiles.map(\.label), ["Launch notes"], "an artifact pinned as an icon")
        let recents = drawn.filter { $0.arranged?.widgetId == nil && $0.arranged?.item != nil }
        XCTAssertEqual(recents.map(\.arranged?.item), ["task:t1", "agent:helper-venue", "surface:files", "nav:inbox", "nav:spaces", "surface:other"],
                       "one that can't be read is not drawn")
        XCTAssertEqual(recents.map(\.label), ["task:t1", "session:helper", "surface:files", "direct:inbox", "Spaces", "Designs"].map { label in
            label == "Spaces" ? PlaceRows.spaces().label : label
        })
        let helper = recents[1]
        XCTAssertEqual(helper.agentId, "helper-venue", "it opens as its conversation")
        XCTAssertEqual(helper.targetKind, SidebarPlacedItems.agentKind)
        XCTAssertFalse(drawn.contains { $0.arranged == nil && ($0.id == "direct:inbox" || $0.id == "surface:files") }, "placed, and nowhere else")
    }

    /// The Inbox and a vault the person is in are drawn only where the server places them.
    func testTheInboxAndAVaultAreNotDrawnUntilPlaced() {
        let space = SidebarArrangement.Space(id: "home", name: "Home", recents: ["task:t1"])
        let drawn = SidebarArrangementRows.make(SidebarPlacedItems.adding(home, space: space, things: [:], servesSpaces: false), space: space)
        XCTAssertEqual(drawn.first?.id, "task:t1")
        XCTAssertFalse(drawn.contains { $0.id == "direct:inbox" || $0.id == "surface:files" })
    }

    func testTheSpacesCatalogOnlyWhereSpacesAreServed() {
        let space = SidebarArrangement.Space(id: "home", name: "Home", recents: ["nav:spaces"])
        let rows = SidebarPlacedItems.adding(home, space: space, things: [:], servesSpaces: false)
        XCTAssertFalse(rows.contains { $0.targetKind == PlaceRows.spacesKind })
    }

    func testAPlacedArtifactRowOpensItsArtifact() {
        let row = SidebarPlacedItems.row("artifact:a1", .artifact(title: "Launch notes", type: "html"))
        XCTAssertEqual(row.targetKind, SidebarPlacedItems.artifactKind)
        XCTAssertEqual(row.targetId, "a1")
        XCTAssertEqual(row.surfaceType, "html")
        XCTAssertEqual(SidebarArrangementRows.item(row), "artifact:a1")
    }
}
