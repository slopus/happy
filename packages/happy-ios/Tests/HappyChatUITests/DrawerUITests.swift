import XCTest

/// The iPhone's drawer on a Happy Cloud server (`-screen cluster`): ☰ in
/// home's bar and a swipe in from the leading edge open it over every
/// screen it opens, a pushed screen keeps its back swipe at the edge and
/// across the screen, and the account
/// switcher, in home's bar and at the drawer's top, opens the accounts'
/// menu, which switches. With `HAPPY_PREVIEW_DIR` set, it writes the
/// screens.
@MainActor
final class DrawerUITests: XCTestCase {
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

    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-botkinds"] + extra
        app.launch()
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 20), "home never showed")
        sleep(1)
        return app
    }

    private func list(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["drawer-list"] }

    /// A swipe in from the leading edge, as a thumb makes it, or from
    /// `from` of the way across.
    private func swipeIn(_ app: XCUIApplication, from: CGFloat = 0) {
        let start = app.screen.coordinate(withNormalizedOffset: CGVector(dx: from, dy: 0.5)).withOffset(CGVector(dx: from == 0 ? 2 : 0, dy: 0))
        start.press(forDuration: 0.01, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5)), withVelocity: .fast, thenHoldForDuration: 0.05)
    }

    /// An account's row in the switcher's menu, whose label goes on to its kind.
    private func menuRow(_ app: XCUIApplication, _ name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    private func waitShut(_ app: XCUIApplication) {
        let shut = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: list(app))
        wait(for: [shut], timeout: 5)
        sleep(1)
    }

    func testASwipeFromTheEdgeOpensTheDrawerOnEveryScreenItOpens() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "an iPad has no drawer")
        let app = launch()
        swipeIn(app)
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "a swipe didn't open the drawer over Home")
        keep("drawer-swiped-home")

        for place in ["Activity", "Artifacts", "Plugins", "Pipelines", "Settings", "Home"] {
            let row = app.descendants(matching: .any)["row:space:\(place)"]
            XCTAssertTrue(row.waitForExistence(timeout: 5), "the drawer has no \(place)")
            row.tap()
            waitShut(app)
            swipeIn(app)
            XCTAssertTrue(list(app).waitForExistence(timeout: 5), "a swipe didn't open the drawer over \(place)")
            keep("drawer-swiped-\(place.lowercased())")
        }

        // Over a pushed screen both iOS 26 gestures belong to Back.
        // A swipe from inside opens the drawer again at the root.
        app.descendants(matching: .any)["row:space:Settings"].tap()
        waitShut(app)
        let appearance = app.descendants(matching: .any)["settings:appearance"]
        XCTAssertTrue(appearance.waitForExistence(timeout: 5), "Settings has no Appearance")
        appearance.tap()
        sleep(1)
        swipeIn(app)
        sleep(1)
        XCTAssertFalse(list(app).exists, "a swipe from the edge over a pushed screen opened the drawer")
        let back = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: appearance)
        wait(for: [back], timeout: 5)
        appearance.tap()
        sleep(1)
        // A complete content pop, as in SwipeBackUITests. The short drawer
        // gesture travels less than half a screen from this starting point.
        let window = app.windows.firstMatch
        func swipeAcross() {
            window.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).press(
                forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)),
                withVelocity: .slow, thenHoldForDuration: 0.1)
        }
        swipeAcross()
        XCTAssertFalse(list(app).exists, "a swipe from inside over a pushed screen opened the drawer")
        if #available(iOS 26, *) {
            let popped = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: appearance)
            wait(for: [popped], timeout: 5)
        } else {
            swipeIn(app)
            XCTAssertTrue(appearance.waitForExistence(timeout: 5))
        }
        swipeAcross()
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "a swipe from inside didn't open the drawer at the root")
        keep("drawer-swiped-root")
        app.descendants(matching: .any)["row:space:Settings"].tap()
        waitShut(app)
        XCTAssertTrue(appearance.waitForExistence(timeout: 5), "picking Settings didn't return to Settings")
    }

    func testTheDrawersAccountSwitcherOpensTheAccountsMenu() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "an iPad has no drawer: HeaderUITests opens its sidebar's")
        let app = launch()
        app.buttons["drawer-menu"].firstMatch.tap()
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "☰ didn't open the drawer")
        keep("drawer-menu-open")
        let switcher = app.otherElements["drawer"].buttons["account-switcher"]
        XCTAssertTrue(switcher.waitForExistence(timeout: 5), "the drawer has no switcher")
        switcher.tap()
        XCTAssertTrue(app.buttons["account-add"].waitForExistence(timeout: 5), "the switcher's menu didn't open")
        sleep(1)
        keep("drawer-switcher-menu")
    }

    /// Two servers in the app's own window (`-accounts`): home's face opens
    /// the menu, not the drawer, and picking the other server switches to
    /// it; so does the drawer's, over a place.
    func testTheSwitcherSwitchesFromHomeAndFromTheDrawer() {
        let app = launch(["-accounts"])
        let face = app.navigationBars.buttons["account-switcher"].firstMatch
        // The offline computer can still be connecting when its face appears.
        func showing(_ name: String) -> NSPredicate {
            NSPredicate(format: "value IN %@", [name, "Connecting…, \(name)"])
        }
        XCTAssertTrue(showing("Acme").evaluate(with: face), "\(String(describing: face.value))")
        keep("switch-home-acme")
        face.tap()
        let globex = menuRow(app, "Globex")
        XCTAssertTrue(globex.waitForExistence(timeout: 5), "the face didn't open the accounts' menu")
        XCTAssertFalse(list(app).exists, "the face opened the drawer")
        keep("switch-menu-from-home")
        globex.tap()
        let switched = expectation(for: showing("Globex"), evaluatedWith: app.navigationBars.buttons["account-switcher"].firstMatch)
        wait(for: [switched], timeout: 10)
        sleep(1)
        keep("switch-home-globex")

        guard app.hasDrawer else {
            // An iPad has no drawer: back by the same face, over a place.
            app.openPlace("Artifacts", option: "artifacts")
            sleep(1)
            app.buttons["account-switcher"].firstMatch.tap()
            let acme = menuRow(app, "Acme")
            XCTAssertTrue(acme.waitForExistence(timeout: 5), "the face didn't open the menu over Artifacts")
            acme.tap()
            let back = expectation(for: showing("Acme"), evaluatedWith: app.buttons["account-switcher"].firstMatch)
            wait(for: [back], timeout: 10)
            return
        }
        // Back to Acme from the drawer, over Artifacts.
        app.buttons["drawer-menu"].firstMatch.tap()
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "☰ didn't open the new home's drawer")
        app.descendants(matching: .any)["row:space:Artifacts"].tap()
        waitShut(app)
        swipeIn(app)
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "a swipe didn't open the drawer over Artifacts")
        app.otherElements["drawer"].buttons["account-switcher"].tap()
        let acme = menuRow(app, "Acme")
        XCTAssertTrue(acme.waitForExistence(timeout: 5), "the drawer's switcher didn't open the menu")
        keep("switch-menu-from-drawer")
        acme.tap()
        let back = expectation(for: showing("Acme"), evaluatedWith: app.navigationBars.buttons["account-switcher"].firstMatch)
        wait(for: [back], timeout: 10)
        XCTAssertFalse(list(app).exists, "the drawer stayed over the new home")
        sleep(1)
        keep("switch-home-acme-again")
    }
}
