import XCTest

/// Onboarding's Add credit over the stand-in server (Harness/ClusterHarness.swift),
/// with a finger: the gate's amounts, $10 chosen first, Add saying the one
/// picked, Stripe's page in the app's browser, and coming back from it
/// moves the walk on once the team holds credit; a server without payments
/// leaves Skip for now where the step is optional.
final class OnboardingCreditUITests: XCTestCase {
    private func launch(_ extra: [String] = [], gates: String = "profile:done,payment,teammates") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-gates", gates] + extra
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForExistence(timeout: 20))
        return app
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set (`TEST_RUNNER_HAPPY_SHOTS_DIR`).
    private func shoot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }

    func testTheAmountsAreChosenAndComingBackFromStripeMovesOn() {
        let app = launch()
        XCTAssertTrue(app.staticTexts["Add credit"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Credit pays for Happy Inference, the AI your agents use. Pay once through Stripe. Nothing renews."].exists)
        for amount in ["$5", "$10", "$20"] { XCTAssertTrue(app.buttons[amount].exists, amount) }
        XCTAssertTrue(app.buttons["$10"].isSelected, "$10 first")
        let add = app.buttons["onboarding-primary"]
        XCTAssertEqual(add.label, "Add $10")
        XCTAssertTrue(app.navigationBars.buttons["onboarding-secondary"].exists, "Skip for now while optional")
        shoot("credit")
        app.buttons["$20"].tap()
        XCTAssertTrue(app.buttons["$20"].isSelected)
        XCTAssertFalse(app.buttons["$10"].isSelected)
        XCTAssertEqual(add.label, "Add $20")
        shoot("credit-20")
        add.tap()
        let close = app.buttons["Close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "Stripe's page in the app's browser")
        sleep(1)
        close.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        // The sync on return finds the top-up paid: on by itself.
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-teammates"].waitForExistence(timeout: 10))
    }

    /// Required (Happy Inference with no credit): no Skip, its own words.
    func testARequiredTopUpHasNoSkip() {
        let app = launch(gates: "profile:done,payment:required,teammates")
        XCTAssertTrue(app.staticTexts["Your agents run on Happy Inference, which needs credit to start. Pay once through Stripe. Nothing renews."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["onboarding-secondary"].exists)
        shoot("credit-required")
    }

    func testAServerWithoutPaymentsLeavesSkip() {
        let app = launch(["-paymentsdown"])
        app.buttons["onboarding-primary"].tap()
        let toast = app.staticTexts["warning-toast-text"]
        XCTAssertTrue(toast.waitForExistence(timeout: 5))
        XCTAssertEqual(toast.label, "This server can’t take payments right now. Skip for now and add credit later.")
        app.navigationBars.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-teammates"].waitForExistence(timeout: 10))
    }
}
