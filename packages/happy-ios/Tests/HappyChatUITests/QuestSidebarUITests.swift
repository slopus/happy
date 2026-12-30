import XCTest

/// A server quest in the new sidebar (`-screen cluster -sidebar
/// -quests`, whose server sends happy-cluster's `GET /v0/sidebar`):
/// the one an agent just made stands in the recents as its tab; one opened
/// by a link is visited and joins it. All of them are the Quests page's,
/// which its own row opens; neither sidebar lists them.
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
        XCTAssertEqual(named(app, "Website relaunch").count, 1, "its tab alone")
        XCTAssertEqual(named(app, "Q1 launch").count, 0, "the server placed no tab for it")
        XCTAssertEqual(named(app, "Quests").count, 1, "the page's row")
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

    /// The sidebar's row opens the page: every quest, newest first, with
    /// its owner; a row opens the quest's own.
    func testTheSidebarsRowOpensThePage() {
        let app = launch(shell: false)
        let row = named(app, "Quests").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 30), "no Quests row in the sidebar")
        row.tap()
        listed(app)
        shot("5-page")
        item(app, "Q1 launch").tap()
        XCTAssertTrue(element(app, "quest").waitForExistence(timeout: 10), "the quest's own page")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(item(app, "Hiring").waitForExistence(timeout: 10), "Back is the page")
    }

    /// The New Tab page has it too, whether or not the sidebar does.
    func testNewTabOpensThePage() {
        let app = launch(shell: false)
        XCTAssertTrue(app.buttons["compose"].waitForExistence(timeout: 30))
        sleep(2)
        app.buttons["compose"].tap()
        let row = element(app, "new-tab-go-quests")
        XCTAssertTrue(row.waitForExistence(timeout: 10), "New Tab has no Quests")
        for _ in 0..<4 where !row.isHittable { app.swipeUp() }
        sleep(1)
        shot("6-new-tab")
        row.tap()
        listed(app)
    }

    func testWithoutTheFlagThereIsNoPage() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar"]
        app.launch()
        XCTAssertTrue(app.buttons["compose"].waitForExistence(timeout: 30))
        sleep(2)
        XCTAssertEqual(named(app, "Quests").count, 0)
        app.buttons["compose"].tap()
        XCTAssertTrue(element(app, "new-tab-thread").waitForExistence(timeout: 10))
        XCTAssertFalse(element(app, "new-tab-go-quests").exists)
    }

    func testThePageSaysWhenThereAreNoneOrTheyFailed() {
        var app = launch(["-questsnone", "-open", "quests"], shell: false)
        XCTAssertTrue(item(app, "No quests yet").waitForExistence(timeout: 30))
        shot("7-empty")
        app.terminate()
        app = launch(["-questsfail", "-open", "quests"], shell: false)
        XCTAssertTrue(item(app, "Try Again").waitForExistence(timeout: 30))
        shot("8-failed")
        item(app, "Try Again").tap()
        XCTAssertTrue(item(app, "Try Again").waitForExistence(timeout: 15), "it fails again")
    }

    /// The old list has no quest and no heading of them.
    func testTheOldListListsNoQuest() {
        let app = launch(sidebar: false)
        XCTAssertTrue(named(app, "general").firstMatch.waitForExistence(timeout: 30), "home")
        for _ in 0..<8 {
            for name in ["Website relaunch", "Q1 launch", "Hiring"] { XCTAssertEqual(named(app, name).count, 0, name) }
            app.swipeUp()
        }
        shot("4-old-list")
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    /// Something on the page, by its words.
    private func item(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.descendants(matching: .any)["quests"].descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func listed(_ app: XCUIApplication) {
        XCTAssertTrue(item(app, "Website relaunch").waitForExistence(timeout: 15), "the page lists no quest")
        let tops = ["Website relaunch", "Q1 launch", "Hiring"].map { item(app, $0).frame.minY }
        XCTAssertEqual(tops, tops.sorted(), "newest first")
        let owned = expectation(for: NSPredicate(format: "value == %@", "Owned by Olga"), evaluatedWith: item(app, "Q1 launch"))
        wait(for: [owned], timeout: 10)
        XCTAssertEqual(item(app, "Hiring").value as? String ?? "", "", "nobody's names no owner")
        sleep(1)
    }
}
