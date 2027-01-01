import XCTest

/// The legacy home's bar with its seeded sessions, driven by a finger: the
/// account switcher's native menu lists the account and opens Add Account.
/// With `HAPPY_PREVIEW_DIR` set, it writes the screens.
final class HeaderUITests: XCTestCase {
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

    func testTheAccountSwitcherOpensItsMenu() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "home", "-sessionCount", "40"]
        app.launch()
        let switcher = app.buttons["account-switcher"]
        XCTAssertTrue(switcher.waitForExistence(timeout: 20))
        // An iPhone's settings is the drawer's, behind ☰; an iPad's is at the sidebar's foot.
        XCTAssertTrue(app.buttons[app.hasDrawer ? "drawer-menu" : "settings"].exists)
        let style = ProcessInfo.processInfo.environment["HAPPY_STYLE"] ?? "light"
        sleep(1)
        keep("legacy-home-\(style)")
        app.screen.swipeUp()
        sleep(1)
        keep("legacy-home-scrolled-\(style)")
        switcher.tap()
        XCTAssertTrue(app.buttons["account-add"].waitForExistence(timeout: 5))
        let account = app.buttons.matching(NSPredicate(format: "label ENDSWITH ', Happy CLI' OR label == 'Happy CLI'")).firstMatch
        XCTAssertTrue(account.exists)
        XCTAssertLessThanOrEqual(account.frame.height, 52, "the short account name stays on one line")
        sleep(1)
        keep("account-menu-\(style)")
        app.buttons["account-add"].tap()
        XCTAssertTrue(app.buttons["connect-scan"].waitForExistence(timeout: 5))
        sleep(1)
        keep("add-account-\(style)")
    }

    /// Home stays in the tablet sidebar. Its accounts remain reachable
    /// both beside the empty main panel and beside an open session.
    func testTheSwitcherOpensItsMenuBesideTheSidebar() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "home", "-sessionCount", "40"]
        app.launch()
        let window = app.windows.firstMatch
        XCTAssertTrue(window.waitForExistence(timeout: 20))
        // `TabletBreakpoint`: a narrow window has no shell to test.
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPhone, an open Duo too, has no sidebar: DrawerUITests opens its drawer's switcher")
        try XCTSkipUnless(window.frame.width >= 768, "a phone-wide window has no sidebar")
        let style = ProcessInfo.processInfo.environment["HAPPY_STYLE"] ?? "light"
        let switcher = app.buttons["account-switcher"]
        XCTAssertTrue(switcher.waitForExistence(timeout: 20))
        // The sidebar toggle belongs to the main panel's root. A Back
        // button only appears when something is pushed on top of it.
        let toggle = app.buttons["sidebar-toggle"]
        let composer = app.textViews.firstMatch
        sleep(2)
        XCTAssertTrue(toggle.isHittable)
        XCTAssertFalse(app.buttons["Back"].exists)
        XCTAssertFalse(composer.exists, "nothing is open in the detail yet")
        keep("shell-root-\(style)")

        switcher.tap()
        XCTAssertTrue(app.buttons["account-add"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label ENDSWITH ', Happy CLI' OR label == 'Happy CLI'")).firstMatch.exists)
        sleep(1)
        keep("shell-root-menu-\(style)")
        // Away from the menu, which leaves the shell as it was.
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5)).tap()
        sleep(1)

        // A row speaks its title and metadata together.
        func sessionRow(_ name: String) -> XCUIElement {
            app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", name + ",")).firstMatch
        }
        let row = sessionRow("Session 35")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.tap()
        XCTAssertTrue(composer.waitForExistence(timeout: 20), "no session opened in the detail")
        sleep(2)
        let title = app.descendants(matching: .any)["chat-title"]
        XCTAssertEqual(title.label, "Session 35")
        XCTAssertTrue(toggle.isHittable)
        XCTAssertFalse(app.buttons["Back"].exists)
        keep("shell-detail-\(style)")

        XCTAssertTrue(switcher.exists, "with a session open the accounts are still reachable")
        switcher.tap()
        XCTAssertTrue(app.buttons["account-add"].waitForExistence(timeout: 5))
        sleep(1)
        keep("shell-detail-menu-\(style)")
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5)).tap()
        sleep(1)

        // A sidebar selection replaces the main panel's root. Tap the
        // trailing part of the row, away from its title, then check the
        // session actually changed even though both have a composer.
        let other = sessionRow("Session 33")
        XCTAssertTrue(other.waitForExistence(timeout: 5))
        other.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)).tap()
        let replaced = expectation(for: NSPredicate(format: "label == 'Session 33'"), evaluatedWith: title)
        wait(for: [replaced], timeout: 15)
        XCTAssertTrue(composer.waitForExistence(timeout: 15), "a tap in the row's body, off its title, did not open the session")
        XCTAssertTrue(toggle.isHittable)
        XCTAssertFalse(app.buttons["Back"].exists)
    }
}
