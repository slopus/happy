import XCTest

/// Onboarding's Add a card over the stand-in server (Harness/ClusterHarness.swift),
/// with a finger: Stripe's page opens in the app's browser, and coming back
/// from it moves the walk on once the card is on file; a server without
/// payments leaves Skip for now.
final class OnboardingCardUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-gates", "profile:done,paymentMethod,teammates"] + extra
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-card"].waitForExistence(timeout: 20))
        return app
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set (`TEST_RUNNER_HAPPY_SHOTS_DIR`).
    private func shoot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }

    func testTheOfferIsSaidAndComingBackFromStripeMovesOn() {
        let app = launch()
        XCTAssertTrue(app.staticTexts["Get $10 of credit, valid for 30 days. You won’t be charged now."].waitForExistence(timeout: 5))
        shoot("card-offer")
        app.buttons["onboarding-primary"].tap()
        // SFSafariViewController's own Close.
        let close = app.buttons["Close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "Stripe's page in the app's browser")
        sleep(1)
        shoot("card-browser")
        // The glass Close takes a tap at its point; an element tap misses it.
        close.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        // The sync on return finds the card on file: on by itself.
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-teammates"].waitForExistence(timeout: 10))
        shoot("card-moved-on")
    }

    func testWithoutThePromotionTheStepSaysPlainWords() {
        let app = launch(["-claimedpromotion"])
        XCTAssertTrue(app.staticTexts["With a card on file, adding credit later takes one step. You won’t be charged now."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Get $10 of credit, valid for 30 days. You won’t be charged now."].exists)
        shoot("card-plain")
    }

    func testAServerWithoutPaymentsLeavesSkip() {
        let app = launch(["-paymentsdown"])
        app.buttons["onboarding-primary"].tap()
        XCTAssertTrue(app.staticTexts["This server can’t take a card right now. Skip for now and add one later."].waitForExistence(timeout: 5))
        let add = app.buttons["onboarding-primary"]
        XCTAssertFalse(add.exists && add.isHittable, "Add card goes; Skip for now stays")
        shoot("card-unavailable")
        app.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-teammates"].waitForExistence(timeout: 10))
    }
}
