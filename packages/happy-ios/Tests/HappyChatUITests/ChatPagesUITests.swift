import XCTest

/// An agent chat's pages (`-screen agentTools -pages`), swiped with a
/// finger: a swipe to the left on the transcript turns to Activity and on
/// to Changes, one to the right comes back, the tabs follow, and on the
/// chat a swipe to the right from inside goes back to home. With
/// `HAPPY_PREVIEW_DIR` set, it writes the screens.
@MainActor
final class ChatPagesUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "agentTools", "-pages"]
        app.launch()
        XCTAssertTrue(app.buttons["chat-tab-chat"].waitForExistence(timeout: 20), "the tabs never showed")
        sleep(2)
        return app
    }

    /// A thumb's swipe across the middle of the transcript.
    private func swipe(_ app: XCUIApplication, from: CGFloat, to: CGFloat) {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: from, dy: 0.45))
        start.press(forDuration: 0.01, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: to, dy: 0.47)), withVelocity: .fast, thenHoldForDuration: 0.05)
        sleep(1)
    }

    private func selected(_ app: XCUIApplication, _ page: String) -> Bool {
        app.buttons["chat-tab-\(page)"].isSelected
    }

    func testSwipingTurnsThePagesAndBack() {
        let app = launch()
        XCTAssertTrue(selected(app, "chat"))
        keep("pages-1-chat")
        swipe(app, from: 0.8, to: 0.2)
        XCTAssertTrue(selected(app, "activity"), "a swipe to the left on the chat didn't turn the page")
        keep("pages-2-activity")
        swipe(app, from: 0.8, to: 0.2)
        XCTAssertTrue(selected(app, "changes"))
        keep("pages-3-changes")
        // The diff scrolls sideways under the finger: its tab goes back.
        app.buttons["chat-tab-activity"].tap()
        sleep(1)
        XCTAssertTrue(selected(app, "activity"))
        swipe(app, from: 0.3, to: 0.9)
        XCTAssertTrue(selected(app, "chat"))
        XCTAssertTrue(app.buttons["chat-tab-chat"].exists, "came back to the chat, not home")
        // A tab turns the page too.
        app.buttons["chat-tab-browser"].tap()
        sleep(1)
        XCTAssertTrue(selected(app, "browser"))
    }

    func testOnTheChatASwipeRightGoesBack() {
        let app = launch()
        swipe(app, from: 0.3, to: 0.95)
        XCTAssertTrue(app.buttons["chat-tab-chat"].waitForNonExistence(timeout: 5), "a swipe to the right on the chat didn't go back")
    }
}
