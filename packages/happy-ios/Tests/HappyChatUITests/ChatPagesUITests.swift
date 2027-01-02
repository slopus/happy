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
        let screenshot = XCUIScreen.lit.screenshot()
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

    /// A place in the chat by its share of it: the whole screen's, or on an
    /// iPad the panel's beside home.
    private func place(_ app: XCUIApplication, _ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        guard !app.hasDrawer else { return app.screen.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
        let panel = app.descendants(matching: .any)["chat-pages"].firstMatch.frame
        return app.point(panel.minX + panel.width * x, panel.minY + panel.height * y)
    }

    /// A thumb's swipe across the middle of the transcript.
    private func swipe(_ app: XCUIApplication, from: CGFloat, to: CGFloat) {
        let start = place(app, from, 0.45)
        start.press(forDuration: 0.01, thenDragTo: place(app, to, 0.47), withVelocity: .fast, thenHoldForDuration: 0.05)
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

    /// The motions a recording of the tabs is taken over (`HAPPY_PAGES_RECORD`):
    /// a slow drag held half way, let go; a fast swipe; a tap two tabs on;
    /// a swipe back.
    func testSlidingForARecording() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HAPPY_PAGES_RECORD"] != nil)
        let app = launch()
        let start = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.45))
        start.press(forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.45)), withVelocity: .slow, thenHoldForDuration: 1)
        sleep(1)
        swipe(app, from: 0.8, to: 0.2)
        sleep(1)
        app.buttons["chat-tab-chat"].tap()
        sleep(1)
        app.buttons["chat-tab-browser"].tap()
        sleep(1)
        swipe(app, from: 0.3, to: 0.9)
        sleep(1)
    }

    /// A swipe back as `SwipeBackUITests` makes it: slow, across the window,
    /// or on an iPad the panel.
    private func back(_ app: XCUIApplication, from: CGFloat) {
        guard app.hasDrawer else {
            // Beside home the panel's first 5 points answer no swipe: 10 in.
            place(app, max(from, 0.021), 0.5).press(forDuration: 0.05, thenDragTo: place(app, 0.95, 0.5), withVelocity: .slow, thenHoldForDuration: 0.1)
            sleep(1)
            return
        }
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: from, dy: 0.5)).press(
            forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)),
            withVelocity: .slow, thenHoldForDuration: 0.1)
        sleep(1)
    }

    /// Back from the edge, as on any chat: the pages never take it.
    func testOnTheChatTheEdgeGoesBack() {
        let app = launch()
        back(app, from: 0.005)
        XCTAssertTrue(app.buttons["chat-tab-chat"].waitForNonExistence(timeout: 5), "a swipe from the edge on the chat didn't go back")
    }

    /// And from mid-screen, as iOS 26 goes back from anywhere on a chat.
    func testOnTheChatASwipeFromMidScreenGoesBack() {
        let app = launch()
        back(app, from: 0.3)
        XCTAssertTrue(app.buttons["chat-tab-chat"].waitForNonExistence(timeout: 5), "a swipe from mid-screen on the chat didn't go back")
    }

    /// From a page beside the chat, the edge goes back too.
    func testOnAPageTheEdgeGoesBack() {
        let app = launch()
        swipe(app, from: 0.8, to: 0.2)
        XCTAssertTrue(selected(app, "activity"))
        back(app, from: 0.005)
        if !app.hasDrawer {
            // The system's swipe from the edge is the window's, which is
            // home's beside the panel: there it turns to the chat, as any
            // swipe does, and the next one goes back.
            XCTAssertTrue(app.buttons["chat-tab-chat"].exists && selected(app, "chat"), "a swipe on Activity didn't turn to the chat")
            back(app, from: 0.005)
        }
        XCTAssertTrue(app.buttons["chat-tab-chat"].waitForNonExistence(timeout: 5), "a swipe from the edge on Activity didn't go back")
    }
}
