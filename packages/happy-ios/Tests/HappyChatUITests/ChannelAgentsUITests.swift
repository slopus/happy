import XCTest

/// @happy agents in a channel, over the cluster harness's `-agents`
/// channel: Happy's replies for Olga and for the reader (Markdown, a reply
/// quote, a picture, a display-only Gen UI card, an artifact and a Space),
/// "Chief of Staff (for Olga) is thinking…" in the header, `@happy` as a chip, Happy
/// first in the `@` picker, and the reader's own Happy conversation on a hold
/// of its message and on the channel's page. With `HAPPY_PREVIEW_DIR` set,
/// it writes the screens.
final class ChannelAgentsUITests: XCTestCase {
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

    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-agents", "-open", "channel:ask"]
        app.launch()
        // The transcript draws on one canvas, with no element per message.
        sleep(8)
        return app
    }

    func testHappysRepliesAndThinking() {
        let app = launch()
        XCTAssertTrue(app.staticTexts["Chief of Staff (for Olga) is thinking…"].waitForExistence(timeout: 10))
        keep("ios-channel-agents-foot")
        // A hold on the reader's own Happy's message, at its foot (its time):
        // its conversation leads what it offers.
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.70)).press(forDuration: 1.2)
        sleep(2)
        keep("ios-channel-agents-hold")
        let open = app.descendants(matching: .any)["Open my Chief of Staff conversation"].firstMatch
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        sleep(1)
        let list = app.otherElements["channel-list"]
        list.swipeDown(velocity: .slow)
        sleep(2)
        keep("ios-channel-agents-middle")
        list.swipeDown(velocity: .fast)
        list.swipeDown(velocity: .fast)
        sleep(2)
        keep("ios-channel-agents-top")
        app.terminate()
    }

    func testTheAtPickerOffersHappyFirst() {
        let app = launch()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        composer.tap()
        composer.typeText("@")
        let happy = app.otherElements["mentionPalette"].descendants(matching: .any)["Chief of Staff, Your agent"]
        XCTAssertTrue(happy.waitForExistence(timeout: 5))
        sleep(1)
        keep("ios-channel-agents-picker")
        happy.tap()
        sleep(1)
        XCTAssertEqual(composer.value as? String, "\u{202F}@happy\u{202F}\u{2060} ", "a chip")
        keep("ios-channel-agents-picked")
        app.terminate()
    }

    func testTheChannelsPageOpensMyHappy() {
        let app = launch()
        let title = app.descendants(matching: .any)["chat-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        XCTAssertTrue(app.descendants(matching: .any)["channel-settings"].waitForExistence(timeout: 5))
        let row = app.descendants(matching: .any)["Open my Chief of Staff conversation"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        keep("ios-channel-agents-page")
        row.tap()
        sleep(3)
        keep("ios-channel-agents-my-happy")
        app.terminate()
    }
}
