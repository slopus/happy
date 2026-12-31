import XCTest

/// Happy Cloud's waitlist let in, with a finger (Harness/WaitlistHarness.swift):
/// home's notice opens its server, on the walk's last page: notifications
/// are asked for in the chat alone (`Onboarding.notificationsInChat`). (A link push's tap is driven in the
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

    private func admitted(withOtherAccount: Bool) -> XCUIApplication {
        reserve()
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-home", "-letIn", "-gates", "profile:done,avatar,notifications"]
        if withOtherAccount { app.launchArguments.append("-other") }
        app.launch()
        return app
    }

    func testWithNoAccountOpenTheServerOpensDirectly() {
        let app = admitted(withOtherAccount: false)
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-chief"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.descendants(matching: .any)["announcement-card"].exists)
    }

    func testTheNoticeOpensTheServer() {
        let app = admitted(withOtherAccount: true)
        let card = app.descendants(matching: .any)["announcement-card"]
        XCTAssertTrue(card.waitForExistence(timeout: 15))
        card.tap()
        XCTAssertTrue(app.descendants(matching: .any)["onboarding-chief"].waitForExistence(timeout: 15))
        XCTAssertFalse(card.isHittable)
    }
}
