import XCTest

/// A conversation the team's Happy credits ran out in, over the stand-in
/// server (Harness/ClusterCredits.swift), with a finger: the card, Add
/// credit's steps, and what the conversation says after them. No Stripe
/// account is behind it: the harness sends the person back itself.
final class CreditsSpentUITests: XCTestCase {
    private func launch(_ extra: [String] = [], fixture: String = "-creditsspent") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-open", "chat", fixture] + extra
            + (ProcessInfo.processInfo.environment["HAPPY_SHOTS_DARK"] == nil ? [] : ["-dark"])
        app.launch()
        return app
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set (`TEST_RUNNER_HAPPY_SHOTS_DIR`).
    private func shoot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }

    private func card(_ app: XCUIApplication, says words: String, line: UInt = #line) {
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20), words, line: line)
    }

    func testAPaidTopUpComesBackToTheConversationWithRetry() {
        let app = launch(["-cardonfile", "-stripe", "done"])
        card(app, says: "Add credit to keep going.")
        let add = app.buttons["Add credit"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == 'Retry' OR label BEGINSWITH 'Switch to'")).firstMatch.exists)
        sleep(1)
        shoot("card-owner")
        add.tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForExistence(timeout: 10))
        sleep(1)
        shoot("top-up")
        app.buttons["onboarding-primary"].tap()
        card(app, says: "The team has credit again")
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForNonExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Add credit"].exists)
        sleep(1)
        shoot("card-after-payment")
    }

    func testWithoutACardTheAmountsComeAtOnceWithNoPromotion() {
        let app = launch(["-stripe", "done"])
        XCTAssertTrue(app.buttons["Add credit"].waitForExistence(timeout: 20))
        app.buttons["Add credit"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForExistence(timeout: 10))
        for amount in ["$5", "$10", "$20"] { XCTAssertTrue(app.buttons[amount].exists, amount) }
        for word in ["bonus", "free", "promotion", "try everything", "Image generation"] {
            XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", word)).firstMatch.exists, word)
        }
        sleep(1)
        shoot("top-up-no-card")
        app.buttons["onboarding-primary"].tap()
        card(app, says: "The team has credit again")
    }

    func testAPaymentNotConfirmedIsNotClaimed() {
        let app = launch(["-cardonfile", "-stripe", "late"])
        XCTAssertTrue(app.buttons["Add credit"].waitForExistence(timeout: 20))
        app.buttons["Add credit"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForExistence(timeout: 10))
        app.buttons["onboarding-primary"].tap()
        let toast = app.staticTexts["warning-toast-text"]
        let confirming = NSPredicate(format: "label == %@", "Confirming your payment with Stripe…")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: confirming, object: toast)], timeout: 15), .completed)
        shoot("top-up-confirming")
        card(app, says: "The team has credit again")
    }

    func testCancelingStaysOnTheTopUp() {
        let app = launch(["-cardonfile", "-stripe", "canceled"])
        XCTAssertTrue(app.buttons["Add credit"].waitForExistence(timeout: 20))
        app.buttons["Add credit"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForExistence(timeout: 10))
        app.buttons["onboarding-primary"].tap()
        sleep(7)
        XCTAssertTrue(app.buttons["onboarding-primary"].isHittable, "ready to try again")
        shoot("top-up-canceled")
        app.buttons["top-up-close"].tap()
        XCTAssertTrue(app.buttons["Add credit"].waitForExistence(timeout: 10))
    }

    func testServerWithoutPaymentsSaysSo() {
        let app = launch(["-cardonfile", "-paymentsdown"])
        XCTAssertTrue(app.buttons["Add credit"].waitForExistence(timeout: 20))
        app.buttons["Add credit"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-credit"].waitForExistence(timeout: 10))
        app.buttons["onboarding-primary"].tap()
        XCTAssertTrue(app.staticTexts["warning-toast-text"].waitForExistence(timeout: 5))
        sleep(1)
        shoot("top-up-unavailable")
    }

    func testAMemberIsToldToAskAnOwner() {
        let app = launch(["-member"])
        card(app, says: "Ask a server owner to add credit.")
        XCTAssertFalse(app.buttons["Add credit"].exists)
        sleep(1)
        shoot("card-member")
    }

    func testTheSpendingCapOffersNoCredit() {
        let app = launch(["-cardonfile", "-capped"])
        card(app, says: "monthly spending cap")
        XCTAssertFalse(app.buttons["Add credit"].exists)
        shoot("card-capped")
    }

    func testTheSpendingCapComesFirstWithTheCreditGoneToo() {
        let app = launch(["-cardonfile", "-cappedspent"])
        card(app, says: "monthly spending cap")
        XCTAssertFalse(app.buttons["Add credit"].exists)
        sleep(1)
        shoot("card-capped-no-credit")
    }

    func testAnOrdinaryUsageLimitIsAsBefore() {
        let app = launch(fixture: "-usagelimit")
        card(app, says: "usage limit reached")
        XCTAssertFalse(app.buttons["Add credit"].exists)
        sleep(1)
        shoot("card-usage-limit")
    }
}
