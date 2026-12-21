import XCTest

/// The onboarding chat's setup-step cards with a finger, over the stand-in
/// server (Harness/OnboardingChatStepsHarness.swift): each card's action
/// reaches the step host and opens what it opens (Stripe's page for Add a
/// card and Add credit, in the app's browser).
@MainActor
final class OnboardingChatStepCardsUITests: XCTestCase {
    private lazy var app = XCUIApplication()

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        app.launchArguments = ["-screen", "cluster", "-gates", "computer,inference,paymentMethod,payment", "-open", "chatSteps"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["cloud-onboarding-chat"].waitForExistence(timeout: 30), "no chat")
    }

    private func shoot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }

    private func primary(_ step: String) -> XCUIElement {
        let card = app.descendants(matching: .any)["setup-step-\(step)"]
        XCTAssertTrue(card.waitForExistence(timeout: 20), "no \(step) card")
        return card.descendants(matching: .any)["setup-step-primary"]
    }

    /// Stripe's page in the app's browser, then its own Close.
    private func expectStripe(_ name: String) {
        let close = app.buttons["Close"]
        XCTAssertTrue(close.waitForExistence(timeout: 15), "Stripe's page in the app's browser")
        sleep(2)
        shoot(name)
        close.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        sleep(2)
    }

    func testAddACardOpensStripe() {
        let add = primary("paymentMethod")
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        // Not dimmed, and the topmost view at its centre takes the tap.
        XCTAssertTrue(add.isEnabled, "Add a card is enabled")
        sleep(2)
        shoot("steps-cards")
        add.tap()
        expectStripe("steps-card-stripe")
    }

    func testAddCreditOpensStripe() {
        let add = primary("payment")
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        XCTAssertTrue(add.isEnabled, "Add credit is enabled")
        add.tap()
        expectStripe("steps-credit-stripe")
    }

    func testAIOpensItsSignIn() {
        let connect = primary("inference")
        XCTAssertTrue(connect.waitForExistence(timeout: 10))
        XCTAssertTrue(connect.isEnabled)
        connect.tap()
        sleep(4)
        shoot("steps-ai")
        // Something comes up over the chat: a provider's sheet or its sign-in page.
        XCTAssertFalse(app.descendants(matching: .any)["cloud-chat-transcript"].isHittable, "AI's sign-in over the chat")
    }

    func testTheComputerOpensTheScanner() {
        let scan = primary("computer")
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertTrue(scan.isEnabled)
        scan.tap()
        sleep(3)
        shoot("steps-computer")
        XCTAssertFalse(app.descendants(matching: .any)["cloud-chat-transcript"].isHittable, "the scanner over the chat")
    }
}
