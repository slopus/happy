import XCTest

/// Walk the account chat using the real transcript and composer, backed by the account fixture.
@MainActor
final class InterviewUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    func testTheSameAgentScreenAndConnectionsInAnOrdinaryChat() {
        for (name, captureName) in [("interview-opening", "ios-regular"), ("21-connections", "ios-regular-cards"), ("22-chatgpt", "ios-regular-chatgpt")] {
            let app = XCUIApplication()
            app.launchArguments = ["-screen", "genuiChat", "-genuiExamples", name, "-genuiCount", "1", "-genuiDirect"]
            app.launch()
            let all = app.descendants(matching: .any)
            let greeting = all.matching(NSPredicate(format: "label CONTAINS %@", "I’ll set up your server")).firstMatch
            let target = name == "21-connections" ? all["cloud-chat-github"] : name == "22-chatgpt" ? all["cloud-chat-chatgpt"] : greeting
            let present = target.waitForExistence(timeout: 15)
            capture(captureName)
            XCTAssertTrue(present)
            if name == "21-connections" { XCTAssertTrue(all["cloud-chat-inference"].exists) }
            app.terminate()
        }
    }

    func testTapOnlyQuestionsAndChatGPT() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-reset", "-letIn", "-interview", "-tapQuestions", "-gates", "profile:done,plugins,inference"]
        app.launch()
        let all = app.descendants(matching: .any)
        for (index, label) in ["Build an app", "Just an idea"].enumerated() {
            let row = all.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch
            let present = row.waitForExistence(timeout: 18)
            XCTAssertTrue(present)
            XCTAssertFalse(all["cloud-chat-disclosure"].exists)
            let last = all.matching(NSPredicate(format: "label CONTAINS %@", index == 0 ? "Just looking around" : "I already have code")).firstMatch
            XCTAssertTrue(last.isHittable)
            XCTAssertLessThanOrEqual(last.frame.maxY, all["cloud-chat-text"].frame.minY + 1)
            XCTAssertFalse(all["cloud-chat-option-0"].exists)
            XCTAssertTrue(all["cloud-chat-text"].exists)
            XCTAssertFalse(app.keyboards.firstMatch.exists)
            capture("ios-\(index + 1)")
            row.tap()
        }
        let connect = all["cloud-chat-chatgpt"]
        XCTAssertTrue(connect.waitForExistence(timeout: 12))
        XCTAssertTrue(all["cloud-chat-complete"].isHittable)
        XCTAssertFalse(all["cloud-chat-inference"].exists)
        XCTAssertFalse(all["cloud-chat-question"].exists)
        capture("ios-3")
        connect.tap()
        XCTAssertTrue(all["onboarding-inference"].waitForExistence(timeout: 24))
        let offered = all["provider-chatgpt-sign-in"].waitForExistence(timeout: 8)
        capture("ios-4")
        XCTAssertTrue(offered)
    }

    func testHappyAvatar() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-reset", "-letIn", "-interview", "-tapQuestions", "-happyAvatar", "-gates", "profile:done,plugins,inference"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Build an app")).firstMatch.waitForExistence(timeout: 18))
        capture("ios-happy-avatar")
    }

    func testFreeFormRepliesAndChatGPT() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-reset", "-letIn", "-interview", "-tapQuestions", "-gates", "profile:done,plugins,inference"]
        app.launch()
        let all = app.descendants(matching: .any)
        let input = app.textViews["cloud-chat-text"]
        let send = all["cloud-chat-send"]
        let offer = all["cloud-chat-chatgpt"]
        let skip = all["cloud-chat-complete"]
        func label(_ text: String) -> XCUIElement { all.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }
        XCTAssertTrue(label("Build an app").waitForExistence(timeout: 18))
        XCTAssertTrue(input.isHittable)
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        XCTAssertTrue(label("Just looking around").isHittable)
        XCTAssertLessThanOrEqual(label("Just looking around").frame.maxY, input.frame.minY)
        capture("ios-reply-1")
        input.tap()
        input.typeText("I want to build a garden planner")
        XCTAssertTrue(send.isHittable)
        capture("ios-reply-2")
        send.tap()
        XCTAssertTrue(offer.waitForExistence(timeout: 12))
        XCTAssertTrue(label("I want to build a garden planner").exists)
        XCTAssertTrue(label("plants need water").exists)
        XCTAssertFalse(label("How far along").exists)
        XCTAssertTrue(skip.isHittable)
        XCTAssertTrue(input.isHittable)
        capture("ios-reply-3")
        input.tap()
        input.typeText("Can it work offline?")
        XCTAssertTrue(offer.isHittable)
        XCTAssertTrue(skip.isHittable)
        send.tap()
        XCTAssertTrue(label("A garden planner can save").waitForExistence(timeout: 12))
        XCTAssertTrue(offer.waitForExistence(timeout: 6))
        XCTAssertTrue(input.isHittable)
        capture("ios-reply-4")
        skip.tap()
        XCTAssertTrue(all["onboarding-plugins"].waitForExistence(timeout: 24))
    }

    func testGithubSuggestionCompletesConnectsThenOpensPluginsBeforeAI() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "waitlistKeep", "-reset", "-letIn", "-interview", "-gates", "profile:done,inference,plugins"]
        app.launch()
        let controls = app.descendants(matching: .any)
        let github = controls["cloud-chat-github"]
        XCTAssertTrue(github.waitForExistence(timeout: 20))
        github.tap()
        let connected = controls["onboarding-plugins"].waitForExistence(timeout: 20)
        capture("ios-plugins")
        XCTAssertTrue(connected)
        app.navigationBars.buttons["onboarding-secondary"].tap()
        XCTAssertTrue(controls["onboarding-inference"].waitForExistence(timeout: 10))
    }

    func testWorkspaceCreatorCanReopenReadOnlyChatInDrawer() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-interview"]
        app.launch()
        let controls = app.descendants(matching: .any)
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 20))
        app.buttons["drawer-menu"].firstMatch.tap()
        let team = controls["row:space:Happy Team"]
        XCTAssertTrue(team.waitForExistence(timeout: 8))
        if !team.isHittable { controls["drawer-list"].swipeUp() }
        capture("ios-drawer")
        team.tap()
        XCTAssertTrue(controls["cloud-chat-transcript"].waitForExistence(timeout: 8))
        let message = controls.matching(NSPredicate(format: "label CONTAINS %@", "A garden planner")).firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 8))
        XCTAssertFalse(controls["cloud-chat-text"].exists)
        XCTAssertFalse(controls["cloud-chat-complete"].exists)
        capture("ios-history")
    }

    func testTextOptionAndSuggestedSetup() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cloud", "-cloudScreen", "chat"]
        app.launch()
        let controls = app.descendants(matching: .any)
        let text = app.textViews["cloud-chat-text"]
        guard text.waitForExistence(timeout: 20) else { return XCTFail("Missing the text prompt") }
        XCTAssertFalse(controls["cloud-chat-disclosure"].exists)
        XCTAssertFalse(controls["cloud-chat-complete"].exists)
        XCTAssertFalse(controls["cloud-chat-github"].exists)
        capture("ios-chat")
        text.tap()
        text.typeText("Acme")
        capture("ios-typing")
        controls["cloud-chat-send"].tap()
        let reply = controls["cloud-chat-option-0"]
        guard reply.waitForExistence(timeout: 12) else { return XCTFail("Missing the option prompt") }
        XCTAssertFalse(text.exists)
        capture("ios-choices")
        reply.tap()
        let github = controls["cloud-chat-github"]
        guard github.waitForExistence(timeout: 12) else { return XCTFail("Missing the suggested setup") }
        XCTAssertFalse(controls["cloud-chat-inference"].exists)
        XCTAssertTrue(controls["cloud-chat-complete"].isHittable)
        XCTAssertFalse(text.exists)
        capture("ios-actions")
        github.tap()
        XCTAssertEqual(controls["cloud-chat-complete"].value as? String, "busy")
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
