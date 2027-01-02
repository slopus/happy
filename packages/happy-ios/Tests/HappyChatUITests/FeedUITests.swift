import XCTest

/// Activity on a team computer with highlights, automatic read-all, a live
/// entry, and a todo list opened from All. Artifacts' New makes a list too.
/// With `HAPPY_PREVIEW_DIR` set, screens are named by `HAPPY_STYLE`.
@MainActor
final class FeedUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private var style: String { ProcessInfo.processInfo.environment["HAPPY_STYLE"] ?? "light" }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.lit.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name)-\(style).png"))
        }
    }

    private func until(_ what: String, timeout: TimeInterval = 10, _ condition: () -> Bool) {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition(), Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
        XCTAssertTrue(condition(), what)
    }

    private func value(_ element: XCUIElement) -> String { element.value as? String ?? "" }

    func testTheFeed() {
        let app = XCUIApplication()
        let drawer = app.hasDrawer
        app.launchArguments = ["-screen", "agentFeed", "-liveOnAll"] + (drawer ? ["-open", "drawer"] : [])
        app.launch()

        // Only one open entry is a highlight. Unread non-highlights don't
        // inflate the drawer's badge.
        let row = app.descendants(matching: .any)["row:space:Activity"]
        let place = app.descendants(matching: .any)["new-tab-go-activity"].firstMatch
        if drawer {
            XCTAssertTrue(row.waitForExistence(timeout: 20), "the drawer has no Activity row")
            until("the Activity row should count its one unread highlight") { value(row) == "1 unread" }
            keep("feed-home")
            row.tap()
        } else {
            // An iPad has it in compose's New Tab, with the same count.
            XCTAssertTrue(app.buttons["compose"].firstMatch.waitForExistence(timeout: 20))
            sleep(1)
            app.buttons["compose"].firstMatch.tap()
            XCTAssertTrue(place.waitForExistence(timeout: 8), "New Tab has no Activity")
            until("New Tab's Activity should count its one unread highlight") { value(place).hasPrefix("1 unread, ") }
            sleep(1)
            keep("feed-new-tab")
            place.tap()
        }

        let list = app.descendants(matching: .any)["feed-list"]
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        let filters = app.segmentedControls["feed-filter"]
        let highlights = filters.buttons["Highlights"], all = filters.buttons["All"]
        XCTAssertTrue(highlights.waitForExistence(timeout: 10))
        XCTAssertTrue(highlights.isSelected)
        let revenue = app.descendants(matching: .any)["item-8"]
        let seen = app.descendants(matching: .any)["item-10"]
        let todo = app.descendants(matching: .any)["item-2"]
        XCTAssertTrue(revenue.waitForExistence(timeout: 10))
        until("the new highlight should stay marked during this visit") { value(revenue).hasPrefix("Unread") }
        XCTAssertTrue(seen.waitForExistence(timeout: 10))
        XCTAssertFalse(value(seen).hasPrefix("Unread"))
        XCTAssertFalse(todo.exists, "an ordinary todo appeared in Highlights")
        keep("feed-highlights")

        all.tap()
        let arrived = app.descendants(matching: .any)["item-50"]
        XCTAssertTrue(arrived.waitForExistence(timeout: 15), "the new entry didn't arrive")
        XCTAssertTrue(all.isSelected)
        XCTAssertTrue(arrived.label.contains("Errands"))
        until("the live entry should be marked new") { value(arrived).hasPrefix("Unread") }
        keep("feed-live")

        // Covers can push entries below the fold. All includes both team
        // tasks and personal entries, without a separate team tab.
        for _ in 0..<5 {
            if todo.exists && todo.isHittable { break }
            list.swipeUp()
            sleep(1)
        }
        XCTAssertTrue(todo.isHittable)
        XCTAssertTrue(todo.label.contains("Groceries"))
        XCTAssertTrue(value(todo).contains("Oat milk"))
        let team = app.descendants(matching: .any)["item-11"]
        XCTAssertTrue(team.waitForExistence(timeout: 10))
        keep("feed-activity")
        todo.tap()
        XCTAssertTrue(app.staticTexts["Groceries"].waitForExistence(timeout: 10))
        keep("feed-opened")
        app.barButton.tap()
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        XCTAssertTrue(all.isSelected)
        for _ in 0..<5 {
            if arrived.exists { break }
            list.swipeDown()
            sleep(1)
        }
        XCTAssertTrue(arrived.exists)
        until("the live entry stayed new across visits") { !value(arrived).hasPrefix("Unread") }
        XCTAssertTrue(revenue.exists)
        XCTAssertFalse(value(revenue).hasPrefix("Unread"))
        keep("feed-read")

        highlights.tap()
        until("All's ordinary todo stayed in Highlights") { !arrived.exists && revenue.exists }
        XCTAssertTrue(highlights.isSelected)
        guard drawer else {
            app.buttons["compose"].firstMatch.tap()
            XCTAssertTrue(place.waitForExistence(timeout: 8), "New Tab has no Activity")
            until("New Tab's count didn't clear after reading Activity") { !value(place).isEmpty && !value(place).contains("unread") }
            keep("feed-new-tab-read")
            return
        }
        app.buttons["drawer-menu"].firstMatch.tap()
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        until("the drawer's badge didn't clear after reading Activity") { value(row).isEmpty }
    }

    /// Artifacts' New menu makes a todo list, named in an alert, and opens it.
    func testArtifactsNewMakesATodoList() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "agentFeed", "-open", "artifacts"]
        app.launch()

        let new = app.buttons["artifacts-new"]
        XCTAssertTrue(new.waitForExistence(timeout: 20), "Artifacts has no New")
        new.tap()
        let todoList = app.buttons["New todo list"]
        XCTAssertTrue(todoList.waitForExistence(timeout: 5), "New offers no todo list")
        XCTAssertTrue(app.buttons["New document"].exists, "New offers no document")
        sleep(1)
        keep("artifacts-new-menu")

        todoList.tap()
        let name = app.textFields["artifact-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5), "no name is asked")
        name.typeText("Packing")
        app.alerts.buttons["Create"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == 'Packing'")).firstMatch.waitForExistence(timeout: 10), "the new todo list didn't open")
        sleep(1)
        keep("artifacts-new-todo")
    }
}
