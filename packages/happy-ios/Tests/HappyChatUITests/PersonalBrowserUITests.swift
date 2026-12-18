import XCTest

/// The personal browser over the harness's made-up daemon
/// (`-screen personalBrowser`, `PersonalBrowserHarness`): a finger on the
/// computer's page, the phone's keyboard into its fields, its native
/// questions, and the states in place of the page. What the daemon heard is
/// read from the harness's log. Screens are attached, named by step, and
/// written to `PERSONAL_BROWSER_SHOTS` when it is set.
@MainActor
final class PersonalBrowserUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        _ = skipsQuiescence
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
        super.tearDown()
    }

    private func keep(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["PERSONAL_BROWSER_SHOTS"] ?? ProcessInfo.processInfo.environment["TEST_RUNNER_PERSONAL_BROWSER_SHOTS"] {
            try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
            try? shot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private func launch(_ scenario: String) {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "personalBrowser", "-browserScenario", scenario]
        app.launch()
    }

    private var log: XCUIElement { app.staticTexts["personal-browser-harness-log"] }
    private var page: XCUIElement { app.otherElements["personal-browser-page"] }

    /// Waits until the daemon's log holds `text`.
    private func heard(_ text: String, timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let predicate = NSPredicate(format: "label CONTAINS %@", text)
        let found = XCTNSPredicateExpectation(predicate: predicate, object: log)
        if XCTWaiter().wait(for: [found], timeout: timeout) != .completed {
            XCTFail("the daemon never heard \"\(text)\"; it heard:\n\(log.label)", file: file, line: line)
        }
    }

    private func waitGone(_ element: XCUIElement, timeout: TimeInterval = 5) -> Bool {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [gone], timeout: timeout) == .completed
    }

    /// A point on the page by CSS pixels of a page `width` × `height`.
    private func tapPage(x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat) {
        page.coordinate(withNormalizedOffset: CGVector(dx: x / width, dy: y / height)).tap()
    }

    /// Typed into whatever has the keyboard: the hidden key input.
    private func type(_ text: String) { app.typeText(text) }

    func testTakingControlTypingScrollingAndPrompts() {
        launch("live")
        XCTAssertTrue(page.waitForExistence(timeout: 10))
        heard("viewport 402x")
        let banner = app.staticTexts["personal-browser-banner-text"]
        XCTAssertTrue(banner.waitForExistence(timeout: 5))
        XCTAssertEqual(banner.label, "MacBook is in control")
        // The Mac's 1200 × 800 page, letterboxed under the header.
        XCTAssertLessThan(page.frame.height, page.frame.width)
        keep("01-mac-in-control")

        // Take Control: the page takes the phone's size.
        app.buttons["personal-browser-banner-button"].tap()
        heard("control → phone")
        XCTAssertTrue(waitGone(banner))
        let deadline = Date().addingTimeInterval(5)
        while page.frame.height <= page.frame.width, Date() < deadline { usleep(100_000) }
        XCTAssertGreaterThan(page.frame.height, page.frame.width, "the page fills the area once the phone drives it")
        keep("02-phone-in-control")

        // The email field: a tap is a click, focus raises the keyboard.
        let width = page.frame.width, height = page.frame.height
        tapPage(x: 200, y: 118, width: width, height: height)
        heard("mouse up left")
        heard("focus email")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard comes up for the field")
        type("me@x.io")
        heard("text o")
        app.typeText(XCUIKeyboardKey.delete.rawValue)
        heard("key Backspace 0")
        keep("03-email-typing")

        // The password field: a secure keyboard, typed unseen.
        let small = page.frame
        page.coordinate(withNormalizedOffset: CGVector(dx: 200 / small.width, dy: 194 / small.height)).tap()
        heard("focus password")
        type("pw")
        heard("text •")
        keep("04-password-typing")

        // A tap away from the fields blurs: the keyboard goes.
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 300 / small.height)).tap()
        heard("focus none")
        XCTAssertTrue(waitGone(app.keyboards.firstMatch), "the keyboard goes when nothing takes typing")

        // A drag up scrolls the page down.
        let full = page.frame
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)).press(forDuration: 0.05, thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)))
        heard("wheel ")
        keep("05-scrolled")
        // And back to the top for the buttons.
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).press(forDuration: 0.05, thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).press(forDuration: 0.05, thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        heard("→ 0")
        sleep(2)

        // The page's prompt(): a native alert, answered through the API.
        let buttonWidth = (full.width - 32 - 32) / 5
        func button(_ index: Int) { page.coordinate(withNormalizedOffset: CGVector(dx: (16 + (CGFloat(index) + 0.5) * (buttonWidth + 8) - 4) / full.width, dy: 256 / full.height)).tap() }
        button(2)
        heard("prompt Prompt")
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        XCTAssertTrue(alert.staticTexts["What should we call you?"].exists)
        keep("06-prompt-dialog")
        alert.buttons["OK"].tap()
        heard("answer p1 dialog(accept: true, text: Optional(\"Alex\"))")

        // A <select>: an action sheet, its disabled option greyed out.
        button(3)
        heard("prompt Select")
        let sheet = app.sheets.firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 5))
        XCTAssertFalse(sheet.buttons["Lisbon"].isEnabled)
        keep("07-select-sheet")
        sheet.buttons["Berlin"].tap()
        heard("select(index: Optional(1))")

        // A file chooser: Photos or Files, or nothing.
        button(4)
        heard("prompt Upload")
        let chooser = app.sheets.firstMatch
        XCTAssertTrue(chooser.waitForExistence(timeout: 5))
        XCTAssertTrue(chooser.buttons["Choose File"].exists)
        XCTAssertTrue(chooser.buttons["Photo Library"].exists)
        keep("08-file-chooser")
        chooser.buttons["Cancel"].tap()
        heard("file(uploadIds: [])")

        // Long press: a right click, and the edit menu.
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).press(forDuration: 1.0)
        heard("mouse down right")
        XCTAssertTrue(app.menuItems["Copy"].waitForExistence(timeout: 5))
        keep("09-long-press-menu")
        app.menuItems["Copy"].tap()
        heard("copy → ")
    }

    /// A hardware keyboard (a Mac's, in the simulator): Shift with a digit
    /// types its symbol, typing goes on after it, and the on-screen
    /// keyboard coming and going around each key doesn't resize the page.
    func testHardwareKeyboardShiftedSymbols() {
        launch("phone")
        XCTAssertTrue(page.waitForExistence(timeout: 10))
        let width = page.frame.width, height = page.frame.height
        tapPage(x: 200, y: 118, width: width, height: height)
        heard("focus email")
        app.typeKey("a", modifierFlags: [])
        heard("text a")
        sleep(1)
        let before = log.label.components(separatedBy: "viewport").count
        for (key, symbol) in [("1", "!"), ("2", "@")] {
            app.typeKey(key, modifierFlags: .shift)
            heard("text \(symbol)")
        }
        app.typeKey("b", modifierFlags: [])
        heard("text b")
        sleep(1)
        XCTAssertEqual(log.label.components(separatedBy: "viewport").count, before, "the page was resized while typing:\n\(log.label)")
    }

    func testAddressTabsAndToolbar() {
        launch("phone")
        XCTAssertTrue(page.waitForExistence(timeout: 10))
        let address = app.textFields["personal-browser-address"]
        XCTAssertTrue(address.waitForExistence(timeout: 5))
        XCTAssertEqual(address.value as? String, "accounts.example.com")
        address.tap()
        address.typeText("news.ycombinator.com\n")
        heard("route POST /v0/browser/tabs/T1/navigate")
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == 'news.ycombinator.com'"), object: address)
        XCTAssertEqual(XCTWaiter().wait(for: [shown], timeout: 5), .completed)
        // Back is on once the tab has somewhere to go back to.
        XCTAssertTrue(app.buttons["personal-browser-back"].isEnabled)
        app.buttons["personal-browser-back"].tap()
        heard("route POST /v0/browser/tabs/T1/back")
        app.buttons["personal-browser-reload"].tap()
        heard("route POST /v0/browser/tabs/T1/reload")

        app.buttons["personal-browser-tabs"].tap()
        XCTAssertTrue(app.buttons["Hacker News"].waitForExistence(timeout: 5))
        keep("10-tabs-menu")
        app.buttons["Hacker News"].tap()
        heard("route POST /v0/browser/tabs/T2/activate")
        app.buttons["personal-browser-tabs"].tap()
        XCTAssertTrue(app.buttons["New Tab"].waitForExistence(timeout: 5))
        app.buttons["New Tab"].tap()
        heard("route POST /v0/browser/tabs")
        // A new tab asks for its address.
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        address.typeText("example.org\n")
        heard("route POST /v0/browser/tabs/T3/navigate")
        app.buttons["personal-browser-tabs"].tap()
        XCTAssertTrue(app.buttons["Close Tab"].waitForExistence(timeout: 5))
        app.buttons["Close Tab"].tap()
        heard("route DELETE /v0/browser/tabs/T3")

        app.buttons["personal-browser-more"].tap()
        XCTAssertTrue(app.buttons["Open in a Window on the Computer"].waitForExistence(timeout: 5))
        keep("11-more-menu")
        app.buttons["Open in a Window on the Computer"].tap()
        heard("route POST /v0/browser/window")
        let title = app.staticTexts["personal-browser-state-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Open in a window on your computer")
        keep("12-window")
        app.buttons["personal-browser-state-button"].tap()
        heard("route POST /v0/browser/start")
        XCTAssertTrue(waitGone(title))
    }

    func testRotationSaysTheNewViewport() {
        launch("phone")
        heard("viewport 402x")
        XCUIDevice.shared.orientation = .landscapeLeft
        let wide = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label MATCHES %@", "(?s).*viewport [6-9][0-9]{2}x[0-9]{3}@3.*"), object: log)
        XCTAssertEqual(XCTWaiter().wait(for: [wide], timeout: 10), .completed, log.label)
        sleep(1)
        keep("13-landscape")
        XCUIDevice.shared.orientation = .portrait
        heard("viewport 402x")
    }

    func testStatesInPlaceOfThePage() {
        let cases: [(String, String, String?)] = [
            ("stopped", "Chrome isn’t running", "Start Chrome"),
            ("crashed", "Chrome quit unexpectedly", "Start Chrome"),
            ("starting", "Starting Chrome…", nil),
            ("unavailable", "No browser on your computer", nil),
            ("unsupported", "Not on this computer yet", nil),
            ("forbidden", "Only the owner’s browser", nil),
        ]
        for (scenario, words, button) in cases {
            launch(scenario)
            let title = app.staticTexts["personal-browser-state-title"]
            XCTAssertTrue(title.waitForExistence(timeout: 10), scenario)
            XCTAssertEqual(title.label, words, scenario)
            XCTAssertEqual(app.buttons["personal-browser-state-button"].exists, button != nil, scenario)
            keep("20-state-\(scenario)")
            if scenario == "stopped" {
                app.buttons["personal-browser-state-button"].tap()
                heard("route POST /v0/browser/start")
                XCTAssertTrue(page.waitForExistence(timeout: 5))
                XCTAssertTrue(waitGone(title))
            }
            app.terminate()
        }
    }

    func testALostStreamKeepsThePictureAndComesBack() {
        launch("reconnect")
        XCTAssertTrue(page.waitForExistence(timeout: 10))
        heard("attach iPhone #1")
        let banner = app.staticTexts["personal-browser-banner-text"]
        let reconnecting = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'Reconnecting…'"), object: banner)
        XCTAssertEqual(XCTWaiter().wait(for: [reconnecting], timeout: 8), .completed)
        XCTAssertTrue(page.exists, "the last picture stays")
        keep("21-reconnecting")
        heard("attach iPhone #2", timeout: 20)
        let back = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'MacBook is in control'"), object: banner)
        XCTAssertEqual(XCTWaiter().wait(for: [back], timeout: 10), .completed)
    }
}
