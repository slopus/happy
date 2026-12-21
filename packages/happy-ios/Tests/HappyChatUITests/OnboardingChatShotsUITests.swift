import XCTest

/// The onboarding chat's multi-select, attachments, picture options and
/// terms over the fake chat (`-cloudScreen chatMulti | chatAttachments |
/// chatAvatar | chatTerms`), with a finger, for review: shots only where
/// `HAPPY_SHOTS_DIR` is set (`TEST_RUNNER_HAPPY_SHOTS_DIR`).
@MainActor
final class OnboardingChatShotsUITests: XCTestCase {
    private lazy var app = XCUIApplication()

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func launch(_ screen: String) {
        app.launchArguments = ["-screen", "cloud", "-cloudScreen", screen]
        app.launch()
        XCTAssertTrue(element("cloud-onboarding-chat").waitForExistence(timeout: 20), "no chat")
    }

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id] }

    private func waitFor(_ element: XCUIElement, value: String, timeout: TimeInterval) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    private func shoot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }

    /// Safari's sheet over the chat, then its own Close.
    private func expectBrowser(_ name: String) {
        let close = app.buttons["Close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "the link in the app's browser")
        sleep(8)
        shoot(name)
        close.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    func testTwoTickedThenContinue() {
        launch("chatMulti")
        let next = element("cloud-chat-options-continue")
        XCTAssertTrue(next.waitForExistence(timeout: 10))
        XCTAssertFalse(next.isEnabled, "Continue waits for a tick")
        element("cloud-chat-option-0").tap()
        element("cloud-chat-option-2").tap()
        XCTAssertTrue(next.isEnabled)
        sleep(1)
        shoot("multi-ticked")
        next.tap()
        XCTAssertTrue(element("cloud-chat-complete").waitForExistence(timeout: 10), "the answer went")
        sleep(1)
        shoot("multi-sent")
    }

    func testAttachmentsOpenInTheApp() {
        launch("chatAttachments")
        XCTAssertTrue(element("cloud-chat-media-0").waitForExistence(timeout: 10))
        XCTAssertTrue(element("cloud-chat-media-1").exists, "the recording")
        sleep(4)
        shoot("attachments")
        element("cloud-chat-media-0").tap()
        sleep(2)
        shoot("attachments-picture")
        app.swipeDown(velocity: .fast)
        sleep(1)
        element("cloud-chat-media-1").tap()
        sleep(4)
        shoot("attachments-video")
        app.terminate()
        launch("chatAttachments")
        let link = element("cloud-chat-link-2")
        XCTAssertTrue(link.waitForExistence(timeout: 10))
        link.tap()
        expectBrowser("attachments-link")
    }

    func testAvatarTiles() {
        launch("chatAvatar")
        let bold = element("cloud-chat-option-1")
        XCTAssertTrue(bold.waitForExistence(timeout: 10))
        XCTAssertEqual(bold.label, "Bold")
        XCTAssertTrue(element("cloud-chat-option-3").exists, "Try again, without a picture")
        sleep(2)
        shoot("avatar-tiles")
        bold.tap()
        XCTAssertTrue(element("cloud-chat-complete").waitForExistence(timeout: 10), "the pick went")
        sleep(1)
        shoot("avatar-picked")
    }

    func testTermsOverComplete() {
        launch("chatTerms")
        let terms = element("cloud-chat-link-0")
        XCTAssertTrue(terms.waitForExistence(timeout: 10))
        XCTAssertTrue(element("cloud-chat-complete").waitForExistence(timeout: 10))
        XCTAssertLessThan(terms.frame.maxY, element("cloud-chat-complete").frame.minY, "the terms sit over Complete")
        sleep(1)
        shoot("terms")
        terms.tap()
        expectBrowser("terms-link")
    }

    /// YouTube's own player inline; play goes full screen; its title opens in the app's sheet.
    /// Needs the network: without it the thumbnail's place stays dark and only the first shot is kept.
    func testYouTubeInItsOwnPlayer() {
        launch("chatYoutube")
        let player = element("cloud-chat-youtube-0")
        XCTAssertTrue(player.waitForExistence(timeout: 10), "the player, not a link row")
        XCTAssertTrue(element("cloud-chat-link-1").exists, "the link after it")
        // The player is in once YouTube's page is (a cold simulator takes a while).
        XCTAssertTrue(waitFor(player, value: "ready", timeout: 60), "YouTube's player loaded")
        sleep(2)
        shoot("youtube")
        guard ProcessInfo.processInfo.environment["HAPPY_YOUTUBE_PLAY"] != nil else { return }
        // YouTube's title, top left of its player.
        player.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.1)).tap()
        if app.buttons["Close"].waitForExistence(timeout: 10) {
            sleep(5)
            shoot("youtube-title")
            app.buttons["Close"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            sleep(2)
        }
        // YouTube's play button, in the middle.
        player.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        sleep(10)
        shoot("youtube-playing")
    }

    /// A video YouTube's player can't play becomes a link row, opening in the app's sheet.
    func testAYouTubeVideoThatCantPlayIsALink() {
        launch("chatYoutubeGone")
        let row = element("cloud-chat-link-0")
        XCTAssertTrue(row.waitForExistence(timeout: 60), "a link row once the player errs")
        XCTAssertFalse(element("cloud-chat-youtube-0").exists)
        sleep(1)
        shoot("youtube-gone")
        row.tap()
        expectBrowser("youtube-gone-link")
    }
}
