import XCTest

/// A Gen UI's `billing` actions on a Happy Cloud server, tapped as a finger
/// taps them (`-screen members -open genui`): where `GET /v0/payments`
/// answers, Billing opens; where it is refused (`-member`, 403), Settings
/// opens and nothing says why; one with a field it doesn't have takes no
/// tap; on a screen with no navigation stack, Billing comes in a sheet.
@MainActor
final class GenUIBillingUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        app = XCUIApplication()
    }

    private func launch(_ extra: [String] = []) {
        app.launchArguments = ["-screen", "members", "-open", "genui"] + extra
        app.launch()
    }

    /// The screen, kept in the result as `name`, and with `GENUI_SHOTS`
    /// (`TEST_RUNNER_GENUI_SHOTS`) there as `name`.png.
    private func shoot(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        guard let folder = ProcessInfo.processInfo.environment["GENUI_SHOTS"] else { return }
        try? shot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
    }

    private func element(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func reach(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), "\(element) never drawn")
        sleep(1)
    }

    func testBillingOpensWherePaymentsAnswer() {
        launch()
        let open = element("Open billing")
        reach(open)
        shoot("billing-card")
        open.tap()
        XCTAssertTrue(app.otherElements["billing"].waitForExistence(timeout: 10), "no Billing page")
        XCTAssertTrue(app.navigationBars["Billing"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["settings:subscriptions-retry"].exists)
        sleep(2)
        shoot("billing-page")
    }

    func testSettingsCanStopRenewalWithStripeOffAfterConfirmationOnly() {
        app.launchArguments = ["-screen", "members", "-open", "settings-billing", "-subscriptions"]
        app.launch()
        func row(_ id: String) -> XCUIElement { app.descendants(matching: .any)["settings:\(id)"].firstMatch }
        let billing = row("billing")
        reach(billing)
        billing.tap()
        let plan = row("subscription-3")
        reach(plan)
        if !plan.isHittable { app.swipeUp() }
        XCTAssertTrue(plan.label.contains("+14155550101"))
        plan.tap()
        let stop = row("subscription-cancel")
        reach(stop)
        stop.tap()
        let alert = app.alerts.firstMatch
        reach(alert)
        XCTAssertTrue(alert.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "number permanently")).firstMatch.exists)
        shoot("billing-stop-renewal")
        alert.buttons["Keep service"].tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
        reach(stop)
        XCTAssertFalse(row("subscription-enable").exists)
        stop.tap()
        let confirm = alert.buttons["Turn off auto-renewal"]
        reach(confirm)
        confirm.tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
        XCTAssertTrue(row("subscription-enable").waitForExistence(timeout: 10))
        XCTAssertFalse(stop.exists)
        app.navigationBars.firstMatch.buttons.firstMatch.tap()
        XCTAssertTrue(plan.waitForExistence(timeout: 5))
        XCTAssertTrue(plan.label.contains("Canceled"))
        shoot("billing-canceled")
    }

    func testATapWhileItReadsOpensOneBilling() {
        launch()
        let open = element("Open billing")
        reach(open)
        open.doubleTap()
        XCTAssertTrue(app.otherElements["billing"].waitForExistence(timeout: 10), "no Billing page")
        sleep(2)
        app.navigationBars["Billing"].buttons.firstMatch.tap()
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        sleep(1)
        XCTAssertTrue(open.isHittable, "a second Billing was under the first")
    }

    func testARowOpensBillingToo() {
        launch()
        let row = element("A row that opens billing")
        reach(row)
        row.tap()
        XCTAssertTrue(app.otherElements["billing"].waitForExistence(timeout: 10), "no Billing page")
    }

    func testSettingsOpensWithNoErrorWherePaymentsAreRefused() {
        launch(["-member"])
        let open = element("Open billing")
        reach(open)
        open.tap()
        XCTAssertTrue(app.otherElements["settings"].waitForExistence(timeout: 10), "no Settings page")
        XCTAssertFalse(app.otherElements["billing"].exists)
        XCTAssertEqual(app.alerts.count, 0, "an error was shown")
        sleep(2)
        shoot("billing-refused-settings")
    }

    func testAnActionWithAFieldTakesNoTap() {
        launch()
        let open = element("Open billing with a field")
        reach(open)
        open.tap()
        sleep(3)
        XCTAssertFalse(app.otherElements["billing"].exists, "the action ran")
        XCTAssertFalse(app.otherElements["settings"].exists, "the action ran")
    }

    func testWithNoNavigationStackBillingComesInASheet() {
        app.launchArguments = ["-screen", "members", "-open", "genui-alone"]
        app.launch()
        let open = element("Open billing")
        reach(open)
        open.tap()
        XCTAssertTrue(app.otherElements["billing"].waitForExistence(timeout: 10), "no Billing page")
        sleep(2)
        shoot("billing-sheet")
        let close = app.navigationBars["Billing"].buttons.firstMatch
        XCTAssertTrue(close.exists, "no Close")
        close.tap()
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        XCTAssertFalse(app.otherElements["billing"].waitForExistence(timeout: 2))
    }

    func testWithNoNavigationStackSettingsComesInASheetWherePaymentsAreRefused() {
        app.launchArguments = ["-screen", "members", "-open", "genui-alone", "-member"]
        app.launch()
        let open = element("Open billing")
        reach(open)
        open.tap()
        XCTAssertTrue(app.otherElements["settings"].waitForExistence(timeout: 10), "no Settings page")
        XCTAssertEqual(app.alerts.count, 0, "an error was shown")
        sleep(2)
        shoot("billing-refused-sheet")
    }
}
