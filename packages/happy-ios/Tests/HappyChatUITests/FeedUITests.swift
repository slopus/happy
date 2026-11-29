import XCTest

/// The Feed on a team computer that keeps one (`-screen agentFeed`): the
/// drawer's row and its count, the entries by date, a new one arriving over
/// the stream, opening one, Mark All Read, Team, Following with its
/// switches, and a peek; and Artifacts' New. With `HAPPY_PREVIEW_DIR` set, it writes the screens, named by
/// `HAPPY_STYLE`.
@MainActor
final class FeedUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private var style: String { ProcessInfo.processInfo.environment["HAPPY_STYLE"] ?? "light" }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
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
        app.launchArguments = ["-screen", "agentFeed", "-live", "-open", "drawer"]
        app.launch()

        // The drawer: the Feed's row over Artifacts, with what is unread beside it.
        let row = app.descendants(matching: .any)["row:space:Activity"]
        XCTAssertTrue(row.waitForExistence(timeout: 20), "the drawer has no Activity row")
        until("the Activity row counts 4 unread") { value(row).contains("4") }
        sleep(1)
        keep("feed-home")

        row.tap()
        let list = app.descendants(matching: .any)["feed-list"]
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        let todo = app.descendants(matching: .any)["item-2"]
        XCTAssertTrue(todo.waitForExistence(timeout: 10), "the entries didn't load")
        XCTAssertTrue(todo.label.contains("Groceries"))
        XCTAssertTrue(value(todo).hasPrefix("Unread"), "an open entry isn't unread: \(value(todo))")
        XCTAssertTrue(value(todo).contains("Oat milk"))
        // Covers can push the seen entry below the fold: it is scrolled to, then the list goes back up.
        let seen = app.descendants(matching: .any)["item-3"]
        var scrolled = 0
        while !seen.exists, scrolled < 4 { list.swipeUp(); scrolled += 1; sleep(1) }
        XCTAssertTrue(seen.exists, "the seen entry isn't listed")
        XCTAssertFalse(value(seen).hasPrefix("Unread"), "a seen entry is unread")
        for _ in 0..<scrolled { list.swipeDown(); sleep(1) }
        sleep(1)
        keep("feed-activity")

        // Bo adds a todo elsewhere: it comes in at the top, unread.
        let arrived = app.descendants(matching: .any)["item-50"]
        XCTAssertTrue(arrived.waitForExistence(timeout: 15), "the new entry didn't arrive")
        until("the new entry is unread") { value(arrived).hasPrefix("Unread") }
        sleep(1)
        keep("feed-live")

        // Opening an entry opens its subject and counts it seen.
        // Covers arriving move the rows: it is tapped once it stays put.
        for _ in 0..<4 where !todo.isHittable { list.swipeUp(); sleep(1) }
        var frame = CGRect.null
        for _ in 0..<10 where todo.frame != frame { frame = todo.frame; sleep(1) }
        todo.tap()
        sleep(2)
        keep("feed-opened")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        until("the opened entry is still unread") { !value(todo).hasPrefix("Unread") }

        for _ in 0..<4 where !arrived.exists { list.swipeDown(); sleep(1) }

        // Mark All Read: no dot is left, and the button rests.
        let readAll = app.buttons["feed-read-all"]
        XCTAssertTrue(readAll.isEnabled)
        readAll.tap()
        until("an entry is still unread") { !value(arrived).hasPrefix("Unread") && !value(app.descendants(matching: .any)["item-1"]).hasPrefix("Unread") }
        until("Mark All Read is still on") { !readAll.isEnabled }
        sleep(1)
        keep("feed-read")

        // Team: other people's tasks, apart from Main, with their own count.
        let tabs = app.segmentedControls["feed-tabs"]
        XCTAssertEqual(tabs.buttons.element(boundBy: 1).label, "Team · 1")
        tabs.buttons.element(boundBy: 1).tap()
        let billing = app.descendants(matching: .any)["item-11"]
        XCTAssertTrue(billing.waitForExistence(timeout: 10), "Team didn't load")
        XCTAssertFalse(app.descendants(matching: .any)["item-1"].exists, "Main's entry is in Team")
        sleep(1)
        keep("feed-team")

        // Following: a switch on each place; a muted one is off. The row is
        // one element, its value the switch's.
        tabs.buttons.element(boundBy: 2).tap()
        let muted = app.descendants(matching: .any)["task:adas"]
        XCTAssertTrue(muted.waitForExistence(timeout: 10), "Following didn't load")
        XCTAssertEqual(value(muted), "Muted")
        XCTAssertEqual(value(app.descendants(matching: .any)["bot:research"]), "Following", "a place followed through everything is off")
        sleep(1)
        keep("feed-following")
        muted.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: muted.frame.width - 58, dy: 0)).tap()
        until("following didn't take") { value(app.descendants(matching: .any)["task:adas"]) == "Following" }

        // A peek at a place's newest entries.
        app.descendants(matching: .any)["bot:research"].tap()
        let peek = app.descendants(matching: .any)["feed-peek-list"]
        XCTAssertTrue(peek.waitForExistence(timeout: 10))
        XCTAssertTrue(app.descendants(matching: .any)["artifact:roadmap"].waitForExistence(timeout: 10), "the peek is empty")
        sleep(1)
        keep("feed-peek")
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
