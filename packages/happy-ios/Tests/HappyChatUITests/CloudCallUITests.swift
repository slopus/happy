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
        if button == "voice-call" {
            let alert = app.alerts["Start a voice call?"]
            XCTAssertTrue(alert.waitForExistence(timeout: 7))
            XCTAssertTrue(alert.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "$0.12/min", "rounded up to the next cent")).firstMatch.exists)
            keep("voice-confirmation")
            alert.buttons["Start call"].tap()
        }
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

    func testDisabledHidesCallAndVoiceSettingsAllowExplicitOverride() {
        let app = launch(["-voice-disabled", "-open", "voice"])
        let toggle = app.switches["settings-toggle:voice-legacy"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 12))
        XCTAssertFalse(app.buttons["voice-call"].exists)
        XCTAssertEqual(toggle.value as? String, "0")
        let status = app.buttons["settings:voice-plugin-elevenlabs_voice"]
        XCTAssertTrue(status.waitForExistence(timeout: 10))
        XCTAssertTrue(status.label.contains("Disabled"))
        keep("voice-settings-disabled")
        toggle.tap()
        XCTAssertEqual(toggle.value as? String, "1")
        XCTAssertTrue(app.staticTexts["settings:voice-plan"].waitForExistence(timeout: 6))
        keep("voice-settings-legacy")
        // Opt out again without ever tapping the legacy call button.
        toggle.tap()
        XCTAssertEqual(toggle.value as? String, "0")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertFalse(app.buttons["voice-call"].exists)
        keep("voice-home-disabled")
    }

    func testEnabledSettingsShowSelectedProvider() {
        let app = launch(["-open", "voice"])
        let status = app.buttons["settings:voice-plugin-elevenlabs_voice"]
        XCTAssertTrue(status.waitForExistence(timeout: 12))
        XCTAssertTrue(status.label.contains("ElevenLabs Voice, ElevenLabs"))
        XCTAssertTrue(status.label.contains("$0.12/min"))
        XCTAssertTrue(status.label.contains("Enabled"))
        XCTAssertEqual(app.switches["settings-toggle:voice-legacy"].value as? String, "0")
        keep("voice-settings-enabled")
        let toggle = app.switches["settings-toggle:voice-legacy"]
        let route = app.staticTexts["settings:voice-route"]
        toggle.tap()
        XCTAssertTrue(route.wait(for: \.label, toEqual: "Calls use, Legacy ElevenLabs", timeout: 5))
        keep("voice-settings-plugin-overridden")
        toggle.tap()
        XCTAssertTrue(route.wait(for: \.label, toEqual: "Calls use, ElevenLabs Voice", timeout: 5))
    }

    func testDeniedMicrophoneStopsBeforeStarting() {
        let app = launch(["-voice-deny-mic"])
        start(app)
        XCTAssertTrue(app.alerts.staticTexts["Microphone permission was denied. Allow microphone access for Happy in Settings to start a call."].waitForExistence(timeout: 6))
        XCTAssertTrue(app.alerts.buttons["Open Settings"].isHittable)
        XCTAssertTrue(app.alerts.buttons["Cancel"].isHittable)
        XCTAssertFalse(app.buttons["call-leave"].exists)
        keep("voice-microphone-denied")
    }

    func testCancelStartsNothing() {
        let app = launch()
        let phone = app.buttons["voice-call"]
        XCTAssertTrue(phone.waitForExistence(timeout: 12))
        phone.tap()
        let cancel = app.alerts.buttons["Cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 6))
        cancel.tap()
        XCTAssertFalse(app.buttons["call-leave"].exists)
        XCTAssertFalse(app.buttons["call-end"].exists)
    }

    func testCreditsAndRevocationStopBeforeMedia() {
        for (flag, message, name) in [("-voice-no-credit", "Check this server’s credits and monthly spending cap.", "voice-payment-required"),
                                      ("-voice-revoked", "Your access to voice calls was revoked.", "voice-revoked"),
                                      ("-voice-repriced", "The voice price changed. Check the new price before starting a call.", "voice-price-changed")] {
            let app = launch([flag])
            start(app)
            XCTAssertTrue(app.alerts.staticTexts[message].waitForExistence(timeout: 8))
            XCTAssertFalse(app.buttons["call-leave"].exists)
            XCTAssertFalse(app.buttons["call-end"].exists)
            keep(name)
            app.terminate()
        }
    }

    func testUnavailableShowsServerMessageAndNoCall() {
        let app = launch(["-agentcallfailure"])
        start(app)
        XCTAssertTrue(app.alerts.staticTexts["Voice is temporarily unavailable."].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["call-leave"].exists)
        keep("cloud-unavailable")
    }
}
