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
        app = launch(more + ["-act", "rel40", "Forward"])
        XCTAssertTrue(app.descendants(matching: .any)["forward-picker"].waitForExistence(timeout: 8))
        sleep(2)
        keep("forward-picker-\(suffix)")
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

    func testForwardingNamesTheChatThatRefusedAndTriesItAgain() {
        let app = launch(["-refuseforward", "launch", "-act", "rel40", "Forward"])
        XCTAssertTrue(app.descendants(matching: .any)["forward-picker"].waitForExistence(timeout: 8))
        let search = app.searchFields.firstMatch
        search.tap()
        search.typeText("launch")
        sleep(1)
        keep("forward-search-light")
        app.switches["launch"].firstMatch.tap()
        search.buttons.firstMatch.tap()
        let olga = app.switches["Olga"].firstMatch
        olga.tap()
        XCTAssertEqual(olga.value as? String, "1")
        app.buttons["forward-send"].tap()
        XCTAssertTrue(app.alerts["Couldn’t forward to #launch"].waitForExistence(timeout: 8))
        keep("forward-failed-light")
        app.alerts.buttons.firstMatch.tap()
        sleep(1)
        app.buttons["forward-send"].tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Forwarded")).firstMatch.waitForExistence(timeout: 5))
        keep("forward-done-light")
        XCTAssertTrue(app.descendants(matching: .any)["forward-picker"].waitForNonExistence(timeout: 8))
        app.terminate()
    }

    func testTheForwardSheetClosesInTheMiddleOfASearch() {
        let app = launch(["-act", "rel40", "Forward"])
        XCTAssertTrue(app.descendants(matching: .any)["forward-picker"].waitForExistence(timeout: 8))
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("launch")
        sleep(1)
        app.navigationBars["Forward to…"].buttons.firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["forward-picker"].waitForNonExistence(timeout: 5))
        app.terminate()
    }
}
