import XCTest

/// Happy Cloud's waitlist let in, with a finger (Harness/WaitlistHarness.swift):
/// home's notice opens its server. (A link push's tap is driven in the
/// harness, `-tapLinkAfter`: springboard's banner goes before a query finds it.)
final class WaitlistLetInUITests: XCTestCase {
    private func reserve() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-reset"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["cloud-waitlist-secured"].waitForExistence(timeout: 20))
        sleep(4)
        app.terminate()
    }

    func testTheNoticeOpensTheServer() {
        reserve()
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-home", "-letIn", "-gates", "profile:done,avatar,mobileApp"]
        app.launch()
        let card = app.descendants(matching: .any)["announcement-card"]
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        print("STEP notice shown"); sleep(3)
        card.tap()
        print("STEP notice tapped")
        sleep(6)
        XCTAssertFalse(card.isHittable)
    }
}
