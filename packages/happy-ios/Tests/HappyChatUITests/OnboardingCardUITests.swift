import XCTest

/// Onboarding's Add a card over the stand-in server (Harness/ClusterHarness.swift),
/// with a finger: Stripe's page opens in the app's browser, and coming back
/// from it moves the walk on once the card is on file; a server without
/// payments leaves Skip for now.
final class OnboardingCardUITests: XCTestCase {
    private func launch(_ extra: [String] = [], gates: String = "profile:done,paymentMethod,teammates", step: String = "card") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-gates", gates] + extra
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-\(step)"].waitForExistence(timeout: 20))
        return app
    }

    func testTappingSkipOnConnectAIOpensRequiredCard() {
        let app = launch(["-paymentsdown"], gates: "inference,paymentMethod,teammates,plugins:done", step: "inference")
        app.navigationBars.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-card"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["onboarding-secondary"].exists)
        app.buttons["onboarding-primary"].tap()
        XCTAssertTrue(app.staticTexts["This server can’t take a card right now. Try again later."].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["onboarding-primary"].isHittable, "retry stays available")
        XCTAssertFalse(app.buttons["onboarding-secondary"].exists, "payment failure must not offer Skip")
    }

    func testConnectedAILeavesCardSkippable() {
        let app = launch(gates: "inference:done,paymentMethod,teammates,plugins:done")
        app.navigationBars.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-teammates"].waitForExistence(timeout: 10))
    }

    func testLostSkipReplyStillOpensCardOnFirstTap() {
        let app = launch(["-lostInferenceSkipReply"], gates: "inference,paymentMethod,plugins:done", step: "inference")
        app.navigationBars.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-card"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["onboarding-secondary"].exists)
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set (`TEST_RUNNER_HAPPY_SHOTS_DIR`).
    private func shoot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }

    func testTheOfferIsSaidAndComingBackFromStripeMovesOn() {
        let app = launch()
        // The selling page: the headline, the reward, and what the credit buys.
        XCTAssertTrue(app.staticTexts["Get $10 in free credit"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Add a card to claim your credit, valid for 30 days. You won’t be charged now."].exists)
        XCTAssertTrue(app.staticTexts["AI for your agents"].exists, "the server's first perk")
        XCTAssertTrue(app.staticTexts["Image generation"].exists)
        XCTAssertTrue(app.buttons["onboarding-primary"].isHittable, "Add card stays in reach over the list")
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

    /// Claimed already: calm words, and still what credit buys (Steve, 2026-12-16).
    func testAClaimedPromotionSaysPlainWordsAndStillSellsTheCredit() {
        let app = launch(["-claimedpromotion"])
        XCTAssertTrue(app.staticTexts["With a card on file, adding credit later takes one step. You won’t be charged now."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Add a card to claim your credit, valid for 30 days. You won’t be charged now."].exists)
        XCTAssertTrue(app.staticTexts["Add a card"].exists)
        XCTAssertTrue(app.staticTexts["AI for your agents"].exists, "the perks show without an offer")
        XCTAssertTrue(app.staticTexts["Image generation"].exists)
        shoot("card-plain")
    }

    /// A 404 leaves the app's own credit perks, without promising a bonus.
    func testWithoutThePromotionTheStepShowsBuiltInPerksAndNoOffer() {
        let app = launch(["-nopromotion"])
        XCTAssertTrue(app.staticTexts["With a card on file, adding credit later takes one step. You won’t be charged now."].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Add a card"].exists)
        XCTAssertFalse(app.staticTexts["Get $10 in free credit"].exists)
        XCTAssertFalse(app.staticTexts["Add a card to claim your credit, valid for 30 days. You won’t be charged now."].exists)
        for perk in ["AI for your agents", "Image generation", "Video models", "External browsers", "Sandboxes", "Voice and audio"] {
            XCTAssertTrue(app.staticTexts[perk].exists, "missing built-in perk: \(perk)")
        }
    }

    /// On the smallest phone the perks scroll alone; the last one comes into view.
    func testThePerksScrollOnASmallPhone() {
        let app = launch()
        let last = app.staticTexts["Voice and audio"]
        let add = app.buttons["onboarding-primary"]
        XCTAssertTrue(last.waitForExistence(timeout: 5))
        // A finger's drag from a row in sight (the card's middle can sit
        // under Add card); XCUI's quick swipe doesn't move this scroll.
        let row = app.staticTexts["Video models"]
        // Above Add card, not under it: the label is there either way.
        for _ in 0..<4 where last.frame.maxY > add.frame.minY {
            let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -250)))
            sleep(1)
        }
        XCTAssertLessThanOrEqual(last.frame.maxY, add.frame.minY)
        XCTAssertTrue(add.isHittable)
        shoot("card-offer-scrolled")
    }

    func testAServerWithoutPaymentsLeavesSkip() {
        let app = launch(["-paymentsdown"])
        let body = app.staticTexts["Add a card to claim your credit, valid for 30 days. You won’t be charged now."]
        let perk = app.staticTexts["Image generation"]
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        let bodyFrame = body.frame, perkFrame = perk.frame
        app.buttons["onboarding-primary"].tap()
        let toast = app.staticTexts["warning-toast-text"]
        XCTAssertTrue(toast.waitForExistence(timeout: 5))
        XCTAssertEqual(toast.label, "This server can’t take a card right now. Skip for now and add one later.")
        XCTAssertEqual(body.frame, bodyFrame)
        XCTAssertEqual(perk.frame, perkFrame)
        let add = app.buttons["onboarding-primary"]
        XCTAssertFalse(add.exists && add.isHittable, "Add card goes; Skip for now stays")
        shoot("card-unavailable")
        app.buttons["warning-toast-close"].tap()
        XCTAssertFalse(toast.isHittable)
        XCTAssertEqual(perk.frame, perkFrame)
        app.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-teammates"].waitForExistence(timeout: 10))
    }
}
