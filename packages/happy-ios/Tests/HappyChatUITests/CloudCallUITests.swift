import CallKit
import XCTest

/// Seed only the HTTP server and the media device. Use the same shell,
/// URL construction, session decoder, CallKit and controls as a real call.
@MainActor
final class CloudCallUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-agentcalls"] + extra
        app.launch()
        return app
    }

    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func start(_ app: XCUIApplication, button: String = "voice-call") {
        let start = app.buttons[button]
        XCTAssertTrue(start.waitForExistence(timeout: 12))
        start.tap()
    }

    private func controls(_ app: XCUIApplication, name: String, agent: String? = nil, observer: CXCallObserver? = nil) {
        let mute = app.buttons["call-mute"]
        let leave = app.buttons["call-leave"]
        XCTAssertTrue(leave.waitForExistence(timeout: 10))
        XCTAssertTrue(mute.isHittable && leave.isHittable)
        if let agent {
            XCTAssertTrue(app.staticTexts["call-note"].wait(for: \.label, toEqual: agent, timeout: 5))
            XCTAssertFalse(app.otherElements["call-recording"].exists)
            XCTAssertFalse(app.buttons["call-join"].exists)
            XCTAssertFalse(app.buttons["call-accept"].exists)
        } else {
            XCTAssertTrue(app.otherElements["call-recording"].exists)
        }
        if let observer {
            // The simulator may refuse CallKit. Record which route actually
            // ran so an in-app fallback never counts as a system transaction.
            let outgoing = observer.calls.first { $0.isOutgoing && !$0.hasEnded }
            let result = XCTAttachment(string: "Outgoing system call: \(outgoing != nil)\nConnected: \(outgoing?.hasConnected == true)")
            result.name = "CallKit observation"
            result.lifetime = .keepAlways
            add(result)
        }
        keep(name)
        let before = mute.label
        mute.tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label != %@", before), object: mute)
        XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 4), .completed)
        keep(name + "-muted")
        if name == "cloud-home" {
            XCUIDevice.shared.press(.home)
            XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5) || app.state == .runningBackgroundSuspended)
            app.activate()
            XCTAssertTrue(leave.waitForExistence(timeout: 5))
            XCTAssertNotEqual(before, mute.label)
            keep("cloud-after-background")
        }
        mute.tap()
        XCTAssertTrue(mute.wait(for: \.label, toEqual: before, timeout: 3))
        leave.tap()
        XCTAssertTrue(leave.waitForNonExistence(timeout: 5))
        keep(name + "-ended")
    }

    func testHomeCallsHappyAndSurvivesHomeButton() {
        let app = launch()
        let observer = CXCallObserver()
        start(app)
        controls(app, name: "cloud-home", agent: "Happy", observer: observer)
        XCTAssertFalse(observer.calls.contains { $0.isOutgoing && !$0.hasEnded })
    }

    func testConversationCallsOnlyItsAgent() {
        let app = launch(["-agentforwards", "-open", "forwardtask"])
        XCTAssertTrue(app.staticTexts["Plan the launch"].waitForExistence(timeout: 10))
        start(app)
        controls(app, name: "cloud-chat", agent: "Plan the launch")
    }

    func testHumanCallKeepsRecordingNoticeAndControls() {
        let app = launch(["-calls", "-open", "channel:humans"])
        start(app, button: "call-join")
        let confirm = app.alerts.buttons["Join call"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        keep("human-recording-consent")
        confirm.tap()
        controls(app, name: "human-connected")
    }

    func testUnavailableShowsServerMessageAndNoCall() {
        let app = launch(["-agentcallfailure"])
        start(app)
        XCTAssertTrue(app.alerts.staticTexts["Voice is temporarily unavailable."].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["call-leave"].exists)
        keep("cloud-unavailable")
    }
}
