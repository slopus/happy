import XCTest

/// A question the agent waits on, docked on the composer (`-screen
/// agentChat -ask`: one prompt, Deny or Allow). A tap on an option ticks it
/// and sends it; the computer is away, so the tick stays on the dock.
@MainActor
final class QuestionDockUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
    }

    func testADockedOptionAnswersATap() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat", "-ask", "-chatLight"]
        app.launch()
        let allow = app.buttons["Allow"]
        XCTAssertTrue(allow.waitForExistence(timeout: 30), "the question never docked")
        XCTAssertFalse(allow.isSelected)
        allow.tap()
        let picked = NSPredicate(format: "isSelected == true")
        expectation(for: picked, evaluatedWith: allow)
        waitForExpectations(timeout: 5)
        XCTAssertFalse(app.buttons["Deny"].isSelected)
    }
}
