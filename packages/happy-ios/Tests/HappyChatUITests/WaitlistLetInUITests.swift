import XCTest

/// Happy Cloud's waitlist let in, with a finger (Harness/WaitlistHarness.swift):
/// home's "You're in!" notice opens its server, and a `happy.cloud.link.v1`
/// push's tap opens the server it links. The push is sent from outside
/// (`xcrun simctl push`) once the test prints `READY_FOR_PUSH`.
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

    func testALinkPushOpensItsServer() {
        reserve()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-home", "-letInAfter", "6", "-push", "-gates", "profile:done,avatar,mobileApp"]
        app.launch()
        let allow = springboard.buttons["Allow"]
        if allow.waitForExistence(timeout: 6) { allow.tap() }
        sleep(2)
        XCUIDevice.shared.press(.home)
        print("READY_FOR_PUSH"); fflush(stdout)
        // The script pushes once the app is in the background. Its banner
        // is tapped where it shows, above the home screen's icons, until the
        // app comes to the front: springboard's queries are too slow to
        // find a banner that lasts seconds.
        var opened = false
        for _ in 0..<30 where !opened {
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.085)).tap()
            sleep(2)
            opened = app.state == .runningForeground
        }
        XCTAssertTrue(opened)
        print("STEP push tapped")
        sleep(8)
    }
}
