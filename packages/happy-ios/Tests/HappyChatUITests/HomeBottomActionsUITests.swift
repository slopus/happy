import XCTest

@MainActor
final class HomeBottomActionsUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
    }

    func testSearchOpensInTheHeaderAndComposeReturnsHome() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-fullHomeScroll", "-homeActionsOnly"]
        app.launch()
        defer { app.terminate() }
        let field = app.searchFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        let compose = app.buttons["compose"]
        XCTAssertTrue(compose.exists)
        let window = app.windows.firstMatch
        XCTAssertLessThan(field.frame.maxY, window.frame.midY)
        XCTAssertGreaterThan(compose.frame.minY, window.frame.midY)
        capture("home-bottom-actions")
        let header = app.navigationBars.firstMatch.frame

        field.tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        field.typeText("Conversation 12")
        XCTAssertLessThanOrEqual(field.frame.maxY, header.maxY, "the field isn't in the header's row")
        XCTAssertFalse(app.buttons["account-switcher"].exists, "the header is still there under search")
        XCTAssertFalse(compose.exists, "compose is left over the results")
        print("HOME_BOTTOM_ACTIONS search=\(field.frame) keyboard=\(keyboard.frame)")
        capture("home-search-keyboard")

        let close = app.buttons["search-cancel"]
        XCTAssertTrue(close.waitForExistence(timeout: 3))
        close.tap()
        XCTAssertTrue(compose.waitForExistence(timeout: 5))
        compose.tap()
        XCTAssertTrue(app.buttons["new-tab-thread"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.searchFields["search-field"].exists)
        app.barButton.tap()
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertTrue(compose.exists)
        capture("home-bottom-actions-restored")
    }

    func testLastRowClearsComposeAndTheAccountMenuUsesOneLine() {
        let app = XCUIApplication()
        app.launchArguments = ["-fullHomeScroll", "-homeActionsOnly"]
        app.launch()
        defer { app.terminate() }
        let field = app.searchFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        let selector = app.buttons["account-switcher"]
        XCTAssertTrue(selector.exists)
        selector.tap()
        let choice = app.buttons["Personal MacBook Pro, Happy Agent"]
        XCTAssertTrue(choice.waitForExistence(timeout: 5))
        // AccountSwitcher lets long names wrap once. The neighbouring Add
        // action is the single-line reference at the current text size.
        let add = app.buttons["account-add"]
        XCTAssertTrue(add.exists)
        XCTAssertLessThanOrEqual(add.frame.height, 52, "the short action must stay on one line")
        XCTAssertLessThanOrEqual(choice.frame.height, add.frame.height + ceil(UIFont.preferredFont(forTextStyle: .body).lineHeight),
                                 "the full account name must fit in two lines")
        capture("home-account-menu")
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.45)).tap()

        let compose = app.buttons["compose"]
        let last = app.buttons["Conversation 119"]
        // Over compose, or beside it where it stands in an open Duo's side bar.
        func clears() -> Bool {
            last.exists && last.frame.maxY <= app.screen.frame.maxY
                && (last.frame.maxY <= compose.frame.minY - 4 || last.frame.maxX <= compose.frame.minX)
        }
        for _ in 0..<24 {
            if clears() { break }
            app.screen.swipeUp(velocity: .fast)
        }
        XCTAssertTrue(last.exists)
        XCTAssertTrue(clears(), "the entire last row must clear the floating buttons: \(last.frame), compose \(compose.frame)")
        capture("home-last-row-clearance")
    }

    func testSearchCoversHomeAndSupportsCancelledAndCompletedPulls() {
        let app = XCUIApplication()
        app.launchArguments = ["-fullHomeScroll", "-homeActionsOnly"]
        app.launch()
        defer { app.terminate() }
        let field = app.searchFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        let first = app.buttons["Conversation 0"]
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        let original = first.frame
        field.tap()
        let layer = app.scrollViews["search-results-list"]
        XCTAssertTrue(layer.waitForExistence(timeout: 5))
        XCTAssertFalse(first.isHittable, "empty search must cover the home list")
        XCTAssertFalse(app.buttons["account-switcher"].exists && app.buttons["account-switcher"].isHittable, "the header is still there under search")
        capture("home-search-empty-overlay")

        let start = layer.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25))
        start.press(forDuration: 0.05, thenDragTo: layer.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.30)), withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertTrue(layer.exists, "a short pull should return search to its open position")
        capture("home-search-pull-cancelled")
        start.press(forDuration: 0.05, thenDragTo: layer.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.58)), withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 5))
        XCTAssertTrue(layer.waitForNonExistence(timeout: 5), "a complete pull should dismiss search")
        let restored = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in first.exists && first.frame == original }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [restored], timeout: 5), .completed)
        XCTAssertTrue(first.isHittable)
        XCTAssertEqual(first.frame, original, "dismissal must restore the original list position")
        capture("home-search-pull-dismissed")
    }

    private func capture(_ name: String) {
        let screenshot = XCUIScreen.lit.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
