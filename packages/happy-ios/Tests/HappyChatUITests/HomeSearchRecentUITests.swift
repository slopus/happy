import XCTest

/// Search on the grouped home (`-screen groupedHome`): focused with nothing
/// typed it shows the conversations last active under the header's row,
/// which it has taken; and closing it, by its button or a pull, brings the
/// header and home back as they were.
@MainActor
final class HomeSearchRecentUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
    }

    func testEmptySearchShowsRecentAndTheHeaderComesBack() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome"]
        app.launch()
        defer { app.terminate() }
        let field = app.searchFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        let switcher = app.buttons["account-switcher"]
        XCTAssertTrue(switcher.waitForExistence(timeout: 10))
        let header = switcher.frame
        let rest = field.frame
        XCTAssertGreaterThan(rest.minY, header.maxY, "search isn't under the header")
        XCTAssertLessThan(rest.maxY, app.descendants(matching: .any)["row:space:Happy"].firstMatch.frame.minY, "search isn't above the list")

        field.tap()
        let results = app.scrollViews["search-results-list"]
        XCTAssertTrue(results.waitForExistence(timeout: 5))
        func row(_ kind: String, _ label: String) -> XCUIElement { results.descendants(matching: .any)["row:\(kind):\(label)"] }
        XCTAssertTrue(row("space", "Fix login crash").waitForExistence(timeout: 5), "an empty search shows nothing")
        XCTAssertEqual(results.descendants(matching: .any).matching(identifier: "row:section:Recent").count, 0, "the recent have a title")
        // Bots and tasks, newest first; a subtask's work counts for its own.
        let order = ["Fix login crash", "Research Assistant", "Landing page copy", "Happy", "Release Bot"]
        let frames = order.map { label -> CGRect in
            let element = row("space", label)
            XCTAssertTrue(element.exists, "\(label) isn't among the recent")
            return element.frame
        }
        XCTAssertEqual(frames.map(\.minY), frames.map(\.minY).sorted(), "the recent aren't newest first")
        // The field is the header's row, ✕ beside it, and the first card
        // stands under them and what search looks for: 2 to that row, its
        // 44, and the grouped list's 8.
        let close = app.buttons["search-cancel"]
        XCTAssertTrue(close.waitForExistence(timeout: 3))
        sleep(1)
        // An iPad's is its sidebar's: the field keeps its rest under the
        // header, which stays, with Cancel beside it.
        let sidebar = UIDevice.current.userInterfaceIdiom == .pad
        let place = sidebar ? rest : header
        XCTAssertEqual(field.frame.midY, place.midY, accuracy: 1, sidebar ? "the field left its place" : "the field isn't in the header's row")
        XCTAssertEqual(close.frame.midY, place.midY, accuracy: 1)
        XCTAssertGreaterThanOrEqual(close.frame.minX, field.frame.maxX, "✕ is over the field")
        XCTAssertEqual(frames[0].minY - field.frame.maxY, 54, accuracy: 2, "the results start \(frames[0].minY - field.frame.maxY) under the field")
        XCTAssertFalse(row("session", "Write the regression test").exists, "a subtask stands alone among the recent")
        XCTAssertEqual(switcher.exists && switcher.isHittable, sidebar, "the header's place under search")
        capture("search-recent")

        field.typeText("release")
        XCTAssertTrue(row("result", "Release Bot").waitForExistence(timeout: 5))
        XCTAssertFalse(row("space", "Fix login crash").exists, "the empty-query recents are still up")
        capture("search-typed")

        app.buttons["search-cancel"].tap()
        XCTAssertTrue(results.waitForNonExistence(timeout: 5), "closing left the results")
        XCTAssertTrue(switcher.waitForExistence(timeout: 3) && switcher.isHittable)
        sleep(1)
        XCTAssertEqual(switcher.frame, header)
        XCTAssertEqual(field.frame, rest)
        capture("search-closed")

        // Again, closed by a pull from the top this time.
        field.tap()
        XCTAssertTrue(results.waitForExistence(timeout: 5))
        XCTAssertTrue(row("space", "Fix login crash").waitForExistence(timeout: 5))
        let start = results.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25))
        start.press(forDuration: 0.05, thenDragTo: results.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)), withVelocity: .slow, thenHoldForDuration: 0.1)
        XCTAssertTrue(results.waitForNonExistence(timeout: 5), "a full pull didn't close search")
        XCTAssertTrue(switcher.waitForExistence(timeout: 3))
        sleep(1)
        XCTAssertEqual(switcher.frame, header)
        XCTAssertEqual(field.frame, rest)
        capture("search-pulled-closed")
    }

    /// A pull from the top takes the keyboard down as it starts, so a pull
    /// that runs on into the keyboard never hands it the finger (UIKit
    /// would spring the list back to its top under it); let go short of
    /// closing, search stays.
    func testAPullTakesTheKeyboardDown() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome"]
        app.launch()
        defer { app.terminate() }
        let field = app.searchFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        field.tap()
        let results = app.scrollViews["search-results-list"]
        XCTAssertTrue(results.waitForExistence(timeout: 5))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        func point(_ y: CGFloat) -> XCUICoordinate { results.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: y)) }

        // A short pull: the keyboard goes, search stays.
        point(0.2).press(forDuration: 0.05, thenDragTo: point(0.26), withVelocity: .slow, thenHoldForDuration: 0.4)
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "a pull left the keyboard up")
        XCTAssertTrue(results.exists, "a short pull closed search")
        capture("search-pull-short")

        // Into the keyboard and on, held there, then let go: search closes.
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        point(0.2).press(forDuration: 0.05, thenDragTo: point(0.95), withVelocity: 150, thenHoldForDuration: 1)
        XCTAssertTrue(results.waitForNonExistence(timeout: 5), "a pull into the keyboard didn't close search")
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
