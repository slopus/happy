import XCTest

/// A quest on an iPad (`-screen cluster -shell -quests`): the quest in the
/// middle and its conversation beside it, also where it becomes one while
/// its conversation is open.
@MainActor
final class QuestPadUITests: XCTestCase {
    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPad's sidebar")
        XCUIDevice.shared.orientation = .landscapeLeft
    }

    private func launch(_ more: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-shell", "-messaging", "-online", "-replies", "-sidebar", "-quests"] + more
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier].firstMatch }

    func testItsConversationIsBesideIt() {
        let app = launch(["-open", "quest:qstrelaunch", "-chatted"])
        XCTAssertTrue(any(app, "quest").waitForExistence(timeout: 60))
        sleep(2)
        shot("pad-quest")
        any(app, "server-document-sidebar").tap()
        let panel = any(app, "server-document-sidebar-panel"), name = any(app, "detail-name")
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 20), "its conversation")
        sleep(1)
        XCTAssertTrue(name.exists)
        XCTAssertLessThanOrEqual(name.frame.maxX, panel.frame.minX + 1, "beside the quest, not over it")
        shot("pad-quest-chat")
    }

    /// The conversation on screen goes beside the quest it became: the
    /// words being written, the keyboard and the place it was read at.
    func testAnOpenConversationGoesBesideTheQuestItBecomes() {
        let app = launch(["-open", "agentlink:offsite", "-becomes", "quest", "35", "-chatted", "-longchat"])
        let field = app.textViews["composer"], panel = any(app, "server-document-sidebar-panel")
        XCTAssertTrue(field.waitForExistence(timeout: 60), "the plain conversation")
        sleep(3)
        field.tap()
        app.typeText("Half a thought")
        // Up, away from the end, the keyboard still there.
        let words = { (text: String) in app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }
        let middle = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.2))
        for _ in 0..<3 { middle.press(forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.45))) }
        sleep(1)
        let seen = (1...29).filter { words("Question \($0)").exists && words("Question \($0)").isHittable }
        XCTAssertFalse(seen.isEmpty)
        XCTAssertFalse(words("Question 30").exists && words("Question 30").isHittable, "scrolled up")
        XCTAssertFalse(panel.exists)
        shot("pad-becomes-before")
        XCTAssertTrue(panel.waitForExistence(timeout: 50), "the quest, its conversation beside it")
        XCTAssertTrue(any(app, "quest").exists)
        sleep(1)
        shot("pad-becomes-after")
        XCTAssertEqual(field.value as? String, "Half a thought")
        XCTAssertTrue(seen.contains { words("Question \($0)").exists && words("Question \($0)").isHittable }, "where it was read: \(seen)")
        field.tap()
        app.typeText(" more")
        XCTAssertEqual(field.value as? String, "Half a thought more")
    }
}
