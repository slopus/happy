import XCTest

/// Home's compose on the grouped home (`-screen groupedHome`, whose
/// computer shows every task asked of it as a row of its own): its list's Thread
/// and back leaves no row; what was typed comes back with the next; and the
/// first message, sent with a quick double tap, makes one task, which
/// names the open conversation as it names itself.
@MainActor
final class NewTaskUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
    }

    func testComposeMakesATaskOnlyWithItsFirstMessage() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome"]
        app.launch()
        defer { app.terminate() }
        func row(_ label: String) -> XCUIElement { app.descendants(matching: .any)["row:space:\(label)"] }
        func rows(_ label: String) -> Int { app.descendants(matching: .any).matching(identifier: "row:space:\(label)").count }
        XCTAssertTrue(row("Fix login crash").waitForExistence(timeout: 20))
        let compose = app.buttons["compose"]
        XCTAssertTrue(compose.waitForExistence(timeout: 5))

        // Compose, type, back: nothing was made.
        let thread = app.buttons["new-tab-thread"]
        func openThread() {
            compose.tap()
            XCTAssertTrue(thread.waitForExistence(timeout: 10))
            sleep(1)
            thread.tap()
        }
        openThread()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "new work didn't bring the keyboard up")
        sleep(1)
        composer.typeText("Half a thought")
        capture("new-task-typed")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(thread.waitForExistence(timeout: 10), "Back before a message isn't the New Tab page")
        sleep(1)
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(row("Fix login crash").waitForExistence(timeout: 10))
        sleep(2)
        XCTAssertEqual(rows("New Task"), 0, "compose and back made a task")
        XCTAssertEqual(rows("Half a thought"), 0)
        capture("new-task-back")

        // Compose again: the same new task, with what was typed.
        openThread()
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertEqual(composer.value as? String, "Half a thought", "what was typed didn't come back")
        // Tapped past its words, so the caret is at their end.
        composer.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        composer.typeText(" about billing")
        let send = app.buttons["Send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        // A quick double tap, where Send stands: it may be gone by the second.
        sleep(1)
        let place = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: send.frame.midX, dy: send.frame.midY))
        place.tap()
        place.tap()
        let title = "Half a thought about billing"
        let named = app.navigationBars.staticTexts[title]
        XCTAssertTrue(named.waitForExistence(timeout: 10), "the open conversation wasn't named after its task")
        capture("new-task-sent")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(row(title).waitForExistence(timeout: 10), "the task's row didn't show on home")
        sleep(1)
        XCTAssertEqual(rows(title), 1, "the double tap made two tasks")
        XCTAssertEqual(rows("New Task"), 0, "a second task was made")
        capture("new-task-home")
    }

    private func capture(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
