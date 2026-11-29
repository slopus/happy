import XCTest

/// The iPhone's drawer on a Happy Cloud server (`-screen cluster`): the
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

    func testTheDrawersAccountSwitcherOpensTheAccountsMenu() {
        let app = launch()
        app.buttons["account-switcher"].firstMatch.tap()
        XCTAssertTrue(list(app).waitForExistence(timeout: 5), "the face didn't open the drawer")
        let switcher = app.otherElements["drawer"].buttons["account-switcher"]
        XCTAssertTrue(switcher.waitForExistence(timeout: 5), "the drawer has no switcher")
        switcher.tap()
        XCTAssertTrue(app.buttons["Add"].waitForExistence(timeout: 5), "the switcher's menu didn't open")
        sleep(1)
        keep("drawer-switcher-menu")
    }
}
