import XCTest

/// A server's quests (`-screen cluster -quests`, the `documents` flag off):
/// tasks, each a tab of the sidebar that opens as the quest with its
/// conversation; and the Quests page, which lists them all.
@MainActor
final class QuestSidebarUITests: XCTestCase {
    override func setUp() { super.setUp(); _ = skipsQuiescence }

    private func launch(_ more: [String] = [], shell: Bool = true, sidebar: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging"] + (shell ? ["-shell"] : []) + ["-online", "-replies", "-quests"] + (sidebar ? ["-sidebar"] : []) + more
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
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
        XCTAssertEqual(named(app, "Q1 launch").count, 0, "one the person isn't in")
        XCTAssertEqual(named(app, "Quests").count, 1, "the page's row")
        shot("1-made-quest-tab")
    }

    /// Its tab opens the quest, its conversation behind the icon.
    func testATabOpensTheQuestWithItsChat() {
        let app = launch(["-chatted"], shell: false)
        let tab = named(app, "Website relaunch").firstMatch
        XCTAssertTrue(tab.waitForExistence(timeout: 30))
        sleep(1)
        tab.tap()
        shows(app, "Website relaunch", owner: "Owned by Steve")
        shot("9-quest")
        element(app, "server-document-sidebar").tap()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10), "its conversation")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'What is left before Tuesday?'")).firstMatch.waitForExistence(timeout: 10))
        sleep(1)
        shot("10-quest-chat")
        app.leaveContentChat()
        XCTAssertTrue(element(app, "quest").waitForExistence(timeout: 10), "Back is the quest")
    }

    /// One whose task the person never joined, opened by a link.
    func testALinkOpensAQuestThePersonIsNotIn() {
        let app = launch(["-open", "questlink:qstlaunch"], shell: false)
        shows(app, "Q1 launch", owner: "Owned by Olga")
        element(app, "server-document-sidebar").tap()
        XCTAssertTrue(element(app, "chat-about-0").waitForExistence(timeout: 10), "its empty conversation says what to ask")
        shot("11-quest-chat-empty")
    }

    func testAPlainConversationBecomesAQuestInPlace() {
        let app = launch(["-open", "agentlink:offsite", "-becomes", "quest", "20"], shell: false)
        let field = app.textViews["composer"]
        XCTAssertTrue(field.waitForExistence(timeout: 60), "the plain conversation")
        sleep(2)
        field.tap()
        app.typeText("Half a thought")
        XCTAssertTrue(element(app, "chat-about-0").waitForExistence(timeout: 40), "the quest's conversation")
        app.typeText(" more")
        XCTAssertEqual(field.value as? String, "Half a thought more", "still typing")
        app.leaveContentChat()
        shows(app, "Offsite", owner: "Owned by Steve")
        back(app)
        XCTAssertTrue(element(app, "compose").waitForExistence(timeout: 10), "home, with no conversation between")
    }

    /// Made private by its owner while it is open.
    func testLosingAQuestTakesItAwayAndOffThePage() {
        let app = launch(["-open", "quest:qstlaunch", "-accessto", "none", "12"], shell: false)
        shows(app, "Q1 launch", owner: "Owned by Olga")
        XCTAssertTrue(app.staticTexts["No longer available"].waitForExistence(timeout: 30))
        XCTAssertFalse(element(app, "detail-name").exists)
        shot("12-lost")
        back(app)
        let row = named(app, "Quests").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        sleep(1)
        row.tap()
        XCTAssertTrue(item(app, "Website relaunch").waitForExistence(timeout: 15))
        XCTAssertFalse(item(app, "Q1 launch").exists)
    }

    /// Whoever may edit its task renames it, in the bar as a document's.
    func testAQuestIsRenamedInItsBar() {
        let app = launch(["-open", "quest:qstrelaunch"], shell: false)
        shows(app, "Website relaunch", owner: "Owned by Steve")
        let title = app.textFields["server-document-title"]
        title.tap()
        app.typeText(" 2\n")
        let name = expectation(for: NSPredicate(format: "label == %@", "Website relaunch 2"), evaluatedWith: element(app, "detail-name"))
        wait(for: [name], timeout: 10)
    }

    /// Found by its name, once, as a quest.
    func testSearchFindsAQuestAndOpensIt() {
        let app = launch(["-find", "Q1"], shell: false)
        let found = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:result:' AND label CONTAINS 'Q1 launch'"))
        XCTAssertTrue(found.firstMatch.waitForExistence(timeout: 40))
        sleep(2)
        shot("13-search")
        XCTAssertEqual(found.count, 1)
        found.firstMatch.tap()
        shows(app, "Q1 launch", owner: "Owned by Olga")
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
        item(app, "Hiring").tap()
        sleep(2)
        XCTAssertTrue(item(app, "Hiring").exists, "one without a task opens nothing")
        item(app, "Q1 launch").tap()
        shows(app, "Q1 launch", owner: "Owned by Olga")
        back(app)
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
        for made in ["quest", "document", "todoList"] { XCTAssertFalse(element(app, "new-tab-\(made)").exists, "\(made): nothing to make") }
        for _ in 0..<4 where !row.isHittable { app.screen.swipeUp() }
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

    /// The old list has no heading of quests: one the person is in is among their tasks.
    func testTheOldListHasQuestsAmongTheTasks() {
        let app = launch(sidebar: false)
        XCTAssertTrue(named(app, "general").firstMatch.waitForExistence(timeout: 30), "home")
        for _ in 0..<8 where !named(app, "Website relaunch").firstMatch.exists { element(app, "home-list").swipeUp() }
        XCTAssertEqual(named(app, "Website relaunch").count, 1)
        for name in ["Q1 launch", "Hiring"] { XCTAssertEqual(named(app, name).count, 0, name) }
        shot("4-old-list")
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    private func back(_ app: XCUIApplication) { app.barButton.tap() }

    /// The quest on screen: its name and whose it is, in the content and the bar.
    private func shows(_ app: XCUIApplication, _ name: String, owner: String) {
        XCTAssertTrue(element(app, "quest").waitForExistence(timeout: 60), name)
        wait(for: [expectation(for: NSPredicate(format: "label == %@", name), evaluatedWith: element(app, "detail-name")),
                   expectation(for: NSPredicate(format: "label == %@", owner), evaluatedWith: element(app, "detail-subtitle"))], timeout: 15)
        XCTAssertEqual(app.textFields["server-document-title"].value as? String, name)
        sleep(1)
    }

    /// Something on the page, by its words.
    private func item(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.descendants(matching: .any)["quests"].descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func listed(_ app: XCUIApplication) {
        XCTAssertTrue(item(app, "Website relaunch").waitForExistence(timeout: 15), "the page lists no quest")
        let tops = ["Website relaunch", "Q1 launch", "New pricing", "Hiring"].map { item(app, $0).frame.minY }
        XCTAssertEqual(tops, tops.sorted(), "newest first")
        let owned = expectation(for: NSPredicate(format: "value == %@", "Owned by Olga"), evaluatedWith: item(app, "Q1 launch"))
        wait(for: [owned], timeout: 10)
        XCTAssertEqual(item(app, "Hiring").value as? String ?? "", "", "nobody's names no owner")
        sleep(1)
    }
}
