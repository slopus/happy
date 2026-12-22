import XCTest

/// Replies and forwards in a channel, over the cluster harness's
/// `-replies` channel: every kind of quote and forwarded message, Reply and
/// Forward on a hold, the composer's bar, a reply sent with its quote, a
/// quote's tap reading a message far up, and the forward sheet, with a chat
/// that refuses once. With `HAPPY_PREVIEW_DIR` set, it writes the screens.
final class ChannelRepliesUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private func launch(_ more: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-replies", "-open", "channel:release"] + more
        app.launch()
        sleep(8)
        return app
    }

    private func element(_ app: XCUIApplication, _ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    private func screens(_ suffix: String, _ more: [String] = []) {
        var app = launch(more)
        keep("transcript-foot-\(suffix)")
        app.otherElements["channel-list"].swipeDown(velocity: .slow)
        sleep(2)
        keep("transcript-quotes-\(suffix)")
        app.terminate()
        app = launch(more + ["-act", "rel42", "Reply"])
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        sleep(2)
        keep("reply-bar-\(suffix)")
        app.terminate()
        app = launch(more + ["-sidebar", "-botkinds", "-act", "rel40", "Forward"])
        XCTAssertTrue(picker(app).waitForExistence(timeout: 8))
        sleep(2)
        keep("forward-picker-\(suffix)")
        app.descendants(matching: .any)["chat-channel-general"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        sleep(2)
        keep("forward-bar-\(suffix)")
        app.terminate()
    }

    func testTheScreensInLight() { screens("light") }

    func testTheScreensInDark() {
        screens("dark", ["-dark"])
    }

    func testTheScreensAtALargeTextSize() {
        screens("large-text", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityM"])
    }

    func testAHoldOffersReplyAndForwardAndNoEditOnAForward() {
        let app = launch()
        let row = element(app, "See you at the demo.")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.press(forDuration: 1.2)
        XCTAssertTrue(app.descendants(matching: .any)["Reply"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["Forward"].firstMatch.exists)
        XCTAssertFalse(app.descendants(matching: .any)["Edit"].firstMatch.exists)
        sleep(1)
        keep("menu-light")
        app.descendants(matching: .any)["Reply"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.buttons["composer-reply-close"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForNonExistence(timeout: 5))
        app.terminate()
    }

    func testAReplyIsSentWithItsQuoteAndTheBarGoes() {
        let app = launch(["-act", "rel40", "Reply"])
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("On it")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "In reply to Olga: Is the build out yet?, On it").waitForExistence(timeout: 5))
        sleep(1)
        keep("reply-sent-light")
        app.terminate()
    }

    func testAReplyToADeletedMessageSaysSoAndStays() {
        let app = launch(["-replygone", "-act", "rel40", "Reply"])
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("On it")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 8))
        XCTAssertTrue(app.alerts.staticTexts["The message you’re replying to was deleted."].exists)
        keep("reply-deleted-alert-light")
        app.alerts.buttons.firstMatch.tap()
        XCTAssertTrue(element(app, "On it").exists)
        app.terminate()
    }

    func testAQuotesTapReadsAMessageFarUp() {
        let app = launch()
        app.otherElements["channel-list"].swipeDown(velocity: .slow)
        sleep(1)
        let row = element(app, "I can take that one.")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        // The quote is over the words, under the name.
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.45)).tap()
        XCTAssertTrue(element(app, "Message 6, long ago.").waitForExistence(timeout: 8))
        let original = element(app, "Who can write the release notes for Friday?")
        XCTAssertTrue(original.waitForExistence(timeout: 5))
        XCTAssertTrue(original.isHittable)
        XCTAssertFalse(element(app, "This message isn’t available").exists)
        keep("quote-opened-light")
        app.terminate()
    }

    private func picker(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["chat-picker"] }
    private func chat(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)["chat-\(id)"].firstMatch }
    private func bar(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["composer-reply-text"] }

    /// The sidebar's order, the source left out, and no keyboard over it.
    func testThePickerIsTheSidebarAndLeavesOutTheChatItIsIn() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        XCTAssertEqual(app.keyboards.count, 0)
        XCTAssertFalse(chat(app, "channel-release").exists)
        XCTAssertLessThan(chat(app, "channel-general").frame.minY, chat(app, "channel-olga").frame.minY)
        XCTAssertLessThan(chat(app, "channel-olga").frame.minY, chat(app, "channel-launch").frame.minY)
        XCTAssertTrue(chat(app, "channel-launch").label.hasPrefix("launch, Happy: Done."), chat(app, "channel-launch").label)
        XCTAssertFalse(chat(app, "agent-t1-agent").exists, "agents only where the server takes forwards there")
        app.buttons["chat-picker-cancel"].tap()
        XCTAssertTrue(picker(app).waitForNonExistence(timeout: 5))
        app.terminate()
    }

    func testAForwardWaitsOnTheChatPickedAndGoesAfterWhatIsTyped() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        chat(app, "channel-general").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertEqual(bar(app).label, "Forwarding from Olga, Is the build out yet?")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.textViews["composer"].typeText("Anyone?")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "Anyone?").waitForExistence(timeout: 5))
        let landed = element(app, "Forwarded from Olga")
        XCTAssertTrue(landed.waitForExistence(timeout: 5))
        XCTAssertLessThan(element(app, "Anyone?").frame.minY, landed.frame.minY)
        sleep(2)
        keep("forward-sent-light")
        app.terminate()
    }

    func testAnEmptyComposerSendsTheForwardAlone() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-olga").waitForExistence(timeout: 8))
        chat(app, "channel-olga").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "Forwarded from Olga").waitForExistence(timeout: 5))
        app.terminate()
    }

    func testTheForwardStaysWithItsChatUntilClosed() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        chat(app, "channel-general").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.navigationBars.buttons.firstMatch.tap()
        // #release again, with no bar of its own.
        XCTAssertTrue(element(app, "See you at the demo.").waitForExistence(timeout: 5))
        XCTAssertFalse(bar(app).isHittable)
        app.navigationBars.buttons.firstMatch.tap()
        let general = element(app, "general")
        XCTAssertTrue(general.waitForExistence(timeout: 5))
        general.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.buttons["composer-reply-close"].tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        app.terminate()
    }

    func testAReplyStaysWithItsDraftAfterLeavingTheChat() {
        let app = launch(["-act", "rel40", "Reply"])
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("On it")
        sleep(1)
        app.navigationBars.buttons.firstMatch.tap()
        let release = element(app, "release")
        XCTAssertTrue(release.waitForExistence(timeout: 5))
        release.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertEqual(bar(app).label, "Replying to Olga, Is the build out yet?")
        XCTAssertEqual(app.textViews["composer"].value as? String, "On it")
        app.terminate()
    }

    func testForwardedFromOpensTheOriginal() {
        let app = launch()
        app.otherElements["channel-list"].swipeDown(velocity: .slow)
        sleep(1)
        let row = element(app, "And the release checklist.")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        // The line is over the words, under the name.
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.45)).tap()
        XCTAssertTrue(element(app, "Here are the hero shot and the walkthrough.").waitForExistence(timeout: 8))
        XCTAssertTrue(element(app, "And the release checklist.").waitForExistence(timeout: 5))
        sleep(1)
        keep("forwarded-from-opened-light")
        app.terminate()
    }

    func testTheChatItIsInIsFoundAndTakesItThere() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(picker(app).waitForExistence(timeout: 8))
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("release")
        XCTAssertTrue(chat(app, "channel-release").waitForExistence(timeout: 5))
        chat(app, "channel-release").tap()
        XCTAssertTrue(picker(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(bar(app).waitForExistence(timeout: 5))
        XCTAssertTrue(element(app, "See you at the demo.").exists)
        app.terminate()
    }

    func testASearchFindsHiddenChatsAndMakesADMWithATeammate() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(picker(app).waitForExistence(timeout: 8))
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("zzz")
        XCTAssertTrue(app.staticTexts["No chats found"].waitForExistence(timeout: 5))
        app.searchFields.firstMatch.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3) + "na")
        XCTAssertTrue(chat(app, "person-member3").waitForExistence(timeout: 5))
        XCTAssertTrue(chat(app, "channel-specn").exists, "hidden from the sidebar")
        sleep(1)
        keep("forward-search-light")
        app.searchFields.firstMatch.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 2) + "ada")
        XCTAssertTrue(chat(app, "person-ada").waitForExistence(timeout: 5))
        chat(app, "person-ada").tap()
        XCTAssertTrue(picker(app).waitForNonExistence(timeout: 8))
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertTrue(element(app, "Ada Lovelace").exists)
        app.terminate()
    }
}
