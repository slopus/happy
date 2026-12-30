import XCTest

/// A server quest in the new sidebar (`-screen cluster -sidebar
/// -quests`, whose server sends happy-cluster's `GET /v0/sidebar`):
/// the one an agent just made stands in the recents as its tab; one opened
/// by a link is visited and joins it. The Quests section is the old list's
/// alone.
@MainActor
final class QuestSidebarUITests: XCTestCase {
    private func launch(_ more: [String] = [], shell: Bool = true, sidebar: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging"] + (shell ? ["-shell"] : []) + ["-online", "-replies", "-quests"] + (sidebar ? ["-sidebar"] : []) + more
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func named(_ app: XCUIApplication, _ label: String) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS %@", label))
    }

    func testTheMadeQuestIsATab() {
        let app = launch()
        XCTAssertTrue(named(app, "Website relaunch").firstMatch.waitForExistence(timeout: 30), "the made quest's tab isn't in the sidebar")
        XCTAssertEqual(named(app, "Website relaunch").count, 1, "its tab alone: the Quests section isn't drawn")
        XCTAssertEqual(named(app, "Q1 launch").count, 0, "the server placed no tab for it")
        shot("1-made-quest-tab")
    }

    /// Opened by a link, a quest is visited: the server adds it, and its tab comes.
    func testAQuestOpenedByALinkJoinsTheSidebar() {
        let app = launch(["-open", "quest:qstlaunch"], shell: false)
        XCTAssertTrue(app.descendants(matching: .any)["quest"].waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 2)
        // Back, by the edge.
        let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
        edge.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
        XCTAssertTrue(named(app, "Plan the launch").firstMatch.waitForExistence(timeout: 15), "home again")
        XCTAssertTrue(named(app, "Q1 launch").firstMatch.waitForExistence(timeout: 15), "the visited quest didn't join the sidebar")
        shot("2-visited-quest-tab")
    }

    /// The sidebar places the new quest before the list has it: the list
    /// is read again, and its tab comes.
    func testAQuestPlacedBeforeTheListHasItComes() {
        let app = launch(["-questlate"])
        XCTAssertTrue(named(app, "Website relaunch").firstMatch.waitForExistence(timeout: 45), "the made quest's tab never came")
        shot("3-late-quest-tab")
    }

    /// The old list ends in the Quests section, every quest a row.
    func testTheOldListHasTheQuestsSection() {
        let app = launch(sidebar: false)
        XCTAssertTrue(named(app, "general").firstMatch.waitForExistence(timeout: 30), "home")
        for _ in 0..<8 where !named(app, "Hiring").firstMatch.exists { app.swipeUp() }
        app.swipeUp()
        for name in ["Website relaunch", "Q1 launch", "Hiring"] { XCTAssertEqual(named(app, name).count, 1, name) }
        shot("4-old-list-section")
    }
}
