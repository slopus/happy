import XCTest

/// The iPhone's drawer on a Happy Cloud server (`-screen cluster`): a swipe
/// in from the leading edge opens it over every screen it opens, and the
/// account switcher at its top opens the accounts' menu. With
/// `HAPPY_PREVIEW_DIR` set, it writes the screens.
@MainActor
final class DrawerUITests: XCTestCase {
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
        app.launchArguments = ["-screen", "cluster", "-botkinds"]
        app.launch()
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 20), "home never showed")
        sleep(1)
        return app
    }

    private func list(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["drawer-list"] }

    /// A swipe in from the leading edge, as a thumb makes it.
    private func swipeIn(_ app: XCUIApplication) {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 2, dy: 0))
        start.press(forDuration: 0.01, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5)), withVelocity: .fast, thenHoldForDuration: 0.05)
    }

    private func waitShut(_ app: XCUIApplication) {
        let shut = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: list(app))
        wait(for: [shut], timeout: 5)
        sleep(1)
    }

    func testASwipeFromTheEdgeOpensTheDrawerOnEveryScreenItOpens() {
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

        // A screen pushed over a place keeps its back swipe.
        app.descendants(matching: .any)["row:space:Settings"].tap()
        waitShut(app)
        let appearance = app.descendants(matching: .any)["settings:appearance"]
        XCTAssertTrue(appearance.waitForExistence(timeout: 5), "Settings has no Appearance")
        appearance.tap()
        sleep(1)
        swipeIn(app)
        sleep(1)
        XCTAssertFalse(list(app).exists, "a swipe over a pushed screen opened the drawer")
        let back = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: appearance)
        wait(for: [back], timeout: 5)
    }

    func testTheDrawersAccountSwitcherOpensTheAccountsMenu() {
        let app = launch()
        app.buttons["account-switcher"].firstMatch.tap()
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "the face didn't open the drawer")
        let switcher = app.otherElements["drawer"].buttons["account-switcher"]
        XCTAssertTrue(switcher.waitForExistence(timeout: 5), "the drawer has no switcher")
        switcher.tap()
        XCTAssertTrue(app.buttons["Connect"].waitForExistence(timeout: 5), "the switcher's menu didn't open")
        sleep(1)
        keep("drawer-switcher-menu")
    }
}
