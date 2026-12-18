import XCTest

/// The personal browser over a real daemon's Chrome on this Mac, through
/// its Unix socket (`-screen localBrowser`, `LocalBrowserHarness`): the
/// app's own client and screen, with only Tailcat swapped out. Runs only
/// with `PERSONAL_BROWSER_SOCKET` set to the daemon's socket and
/// `PERSONAL_BROWSER_PAGE` to `scripts/personal-browser-local/page.html`
/// served where its Chrome can open it (`python3 -m http.server 8765
/// --bind 127.0.0.1 --directory scripts/personal-browser-local`, then
/// `127.0.0.1:8765/page.html`): rows of 11vh (text, password,
/// `<select>`, `alert()`, `confirm()`, `prompt()`, a file input) over
/// lines to scroll, with what it saw written into its title and its
/// address's fragment (the daemon hears of a new title only with a new
/// address). The harness reads both back from `GET /v0/browser` into its
/// log. The control hand-off needs the computer's own viewer,
/// `node scripts/personal-browser-local/handoff.mjs <socket>`, which takes
/// control at 1200 × 800 once the address holds `handoff`.
@MainActor
final class PersonalBrowserLocalUITests: XCTestCase {
    private var app: XCUIApplication!
    private var environment: [String: String] { ProcessInfo.processInfo.environment }

    private func setting(_ name: String) -> String? { environment[name] ?? environment["TEST_RUNNER_\(name)"] }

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
        if let directory = setting("PERSONAL_BROWSER_SHOTS") {
            try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
            try? shot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private var page: XCUIElement { app.otherElements["personal-browser-page"] }
    private var log: XCUIElement { app.staticTexts["local-browser-harness-log"] }

    /// Waits until what the daemon says of the browser holds `fragment`.
    private func says(_ fragment: String, timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) {
        let found = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", fragment), object: log)
        if XCTWaiter().wait(for: [found], timeout: timeout) != .completed {
            XCTFail("the daemon never said \"\(fragment)\"; it said: \(log.label)", file: file, line: line)
        }
    }

    /// A point on the page by fractions of the computer's viewport.
    private func tap(_ x: CGFloat, _ y: CGFloat) {
        page.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
    }

    /// The middle of the test page's row `index`, 11vh each.
    private func row(_ index: Int) -> CGFloat { (CGFloat(index) + 0.5) * 0.11 }

    /// Taps the field in `row` and waits for the keyboard it raises.
    private func focus(_ index: Int, file: StaticString = #filePath, line: UInt = #line) {
        tap(0.5, row(index))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "no keyboard for row \(index)", file: file, line: line)
        sleep(1)
    }

    private func waitGone(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [gone], timeout: timeout) == .completed
    }

    private func go(_ address: String) {
        let field = app.textFields["personal-browser-address"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("\(address)\n")
    }

    func testTheComputersChromeThroughItsSocket() throws {
        guard let socket = setting("PERSONAL_BROWSER_SOCKET"), let address = setting("PERSONAL_BROWSER_PAGE") else {
            throw XCTSkip("PERSONAL_BROWSER_SOCKET and PERSONAL_BROWSER_PAGE are not set")
        }
        app = XCUIApplication()
        app.launchArguments = ["-screen", "localBrowser", "-socket", socket]
        app.launch()
        XCTAssertTrue(log.waitForExistence(timeout: 20))

        // A stopped Chrome says so, and starts from here.
        let title = app.staticTexts["personal-browser-state-title"]
        let start = app.buttons["personal-browser-state-button"]
        if title.waitForExistence(timeout: 10), start.exists {
            keep("50-local-stopped")
            start.tap()
            XCTAssertTrue(waitGone(title, timeout: 60), "Chrome never started")
        }
        XCTAssertTrue(page.waitForExistence(timeout: 60))
        says("status=running")

        // The test page, sized to the phone once the phone drives it.
        go(address)
        says("t=|")
        let banner = app.buttons["personal-browser-banner-button"]
        if banner.exists { banner.tap() }
        says("w=402|")
        sleep(1)
        let window = app.windows.firstMatch.frame
        XCTAssertEqual(page.frame.width, window.width, accuracy: 1, "the page spans the screen")
        XCTAssertGreaterThan(page.frame.height, window.height * 0.6, "the page fills the area under the header")
        keep("51-local-page")

        // A tap is a click, focus raises the keyboard, and Cyrillic and emoji reach the page.
        focus(0)
        says("iPhone*")
        app.typeText("привет 👋")
        says("t=привет 👋|")
        app.typeText(XCUIKeyboardKey.delete.rawValue)
        says("k=Backspace")
        app.typeText("\n")
        says("k=Enter")
        keep("52-local-typed")

        // The password field: secure entry, and the text reaches the page.
        focus(1)
        says("secure=true")
        app.typeText("Secret42")
        says("p=Secret42|")
        keep("53-local-password")

        // A tap on plain text blurs, and the keyboard goes.
        tap(0.5, 0.95)
        XCTAssertTrue(waitGone(app.keyboards.firstMatch), "the keyboard stayed after the blur")
        sleep(1)

        // <select>: a native sheet, the disabled option greyed out.
        tap(0.5, row(2))
        let sheet = app.sheets.firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 10), "no sheet for the select")
        XCTAssertFalse(sheet.buttons["Lisbon"].isEnabled)
        keep("54-local-select")
        sheet.buttons["Berlin"].tap()
        says("s=berlin|")

        // alert(), confirm() and prompt(): native alerts, answered through the API.
        tap(0.5, row(3))
        var alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "no alert for alert()")
        XCTAssertTrue(alert.staticTexts["Hello from the page"].exists)
        keep("55-local-alert")
        alert.buttons["OK"].tap()
        says("a=done|")

        tap(0.5, row(4))
        alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "no alert for confirm()")
        XCTAssertTrue(alert.staticTexts["Keep going?"].exists)
        keep("56-local-confirm")
        alert.buttons["OK"].tap()
        says("c=yes|")

        tap(0.5, row(5))
        alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "no alert for prompt()")
        alert.textFields.firstMatch.tap()
        alert.textFields.firstMatch.typeText("Аня")
        keep("57-local-prompt")
        alert.buttons["OK"].tap()
        says("q=Аня|")

        // A drag scrolls the page.
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85)).press(forDuration: 0.05, thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)))
        let scrolled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "NOT (label CONTAINS '|y=0|')"), object: log)
        XCTAssertEqual(XCTWaiter().wait(for: [scrolled], timeout: 10), .completed, log.label)
        sleep(1)
        keep("58-local-scrolled")

        // The Mac takes control: its banner, its 1200 wide page; Take Control brings the phone's back.
        go("\(address)?handoff")
        says("MacBook*", timeout: 30)
        says("w=1200|")
        let text = app.staticTexts["personal-browser-banner-text"]
        XCTAssertTrue(text.waitForExistence(timeout: 10))
        XCTAssertEqual(text.label, "MacBook is in control")
        // The daemon's first frame at the Mac's size; the phone draws it letterboxed.
        let delivered = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS ' 1200.0x800.0'"), object: log)
        if XCTWaiter().wait(for: [delivered], timeout: 40) == .completed {
            let deadline = Date().addingTimeInterval(3)
            while page.frame.height >= page.frame.width, Date() < deadline { usleep(100_000) }
            XCTAssertLessThan(page.frame.height, page.frame.width, "the Mac's page, letterboxed; \(log.label)")
        } else {
            XCTFail("the daemon sent no 1200 × 800 frame in 40 s after the hand-off; \(log.label)")
        }
        sleep(1)
        keep("59-local-mac-in-control")
        app.buttons["personal-browser-banner-button"].tap()
        says("iPhone*")
        says("w=402|")
        XCTAssertTrue(waitGone(text))
        sleep(1)
        keep("60-local-phone-took-control")

        // Turning the phone: a wider viewport, the page laid out again.
        XCUIDevice.shared.orientation = .landscapeLeft
        let wide = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label MATCHES %@", "(?s).*\\|?w=[6-9][0-9]{2}\\|.*"), object: log)
        XCTAssertEqual(XCTWaiter().wait(for: [wide], timeout: 15), .completed, log.label)
        sleep(2)
        keep("61-local-landscape")
        XCUIDevice.shared.orientation = .portrait
        says("w=402|")
        sleep(1)

        // Google's sign-in, as a person would: an unknown address is told so, not turned away.
        go("https://accounts.google.com/signin")
        says("url=https://accounts.google.com/", timeout: 30)
        sleep(4)
        keep("62-local-google")
        if !app.keyboards.firstMatch.waitForExistence(timeout: 5) {
            tap(0.5, 0.42)
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "no keyboard for Google's email field")
        }
        sleep(1)
        app.typeText("happy.browser.e2e.probe@gmail.com")
        sleep(1)
        keep("63-local-google-typed")
        app.typeText("\n")
        sleep(8)
        XCTAssertFalse(log.label.contains("/signin/rejected"), log.label)
        keep("64-local-google-answer")
    }
}
