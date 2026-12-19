import XCTest

/// Web link previews in a channel, over the cluster harness's offline
/// #links (`LinkPreviewFixture`): each card is one VoiceOver button named
/// for its page, and the cards coming in late (`-slowlinks`) keep the first
/// unread on screen where the channel opened on it, the newest row on the
/// composer otherwise. Nothing is fetched, and no card is tapped, which
/// would leave for the browser.
@MainActor
final class ChannelLinkPreviewsUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func launch(_ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-links", "-open", "channel:links"] + extra
        app.launch()
        return app
    }

    private func message(_ app: XCUIApplication, starting words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
    }

    func testEachCardIsOneButtonNamedForItsPage() {
        let app = launch(["-bottom"])
        let cards = app.buttons.matching(identifier: "card")
        XCTAssertTrue(cards.firstMatch.waitForExistence(timeout: 15))
        sleep(2)
        let labels = cards.allElementsBoundByIndex.map { $0.label }
        XCTAssertTrue(labels.contains("Open iOS: link previews in bubbles · Pull Request #99"), "\(labels)")
        XCTAssertTrue(labels.contains("Open Link previews"), "\(labels)")
        // One button a card: the newest message's link is named once.
        XCTAssertEqual(labels.filter { $0.hasSuffix("Pull Request #99") }.count, 1, "\(labels)")
        // A link the server has nothing for has no card.
        XCTAssertFalse(labels.contains { $0.contains("nothing.example.com") }, "\(labels)")
        // The message itself still reads its words, then the card's.
        XCTAssertTrue(message(app, starting: "Last one https://github.com/slopus/happy/pull/99").exists)
        app.terminate()
    }

    func testAShortChannelKeepsItsFirstUnreadAsCardsComeIn() {
        let app = launch(["-slowlinks", "-linkunread"])
        let divider = message(app, starting: "Unread messages")
        XCTAssertTrue(divider.waitForExistence(timeout: 15))
        let before = divider.frame
        // Every card lands within four seconds of the rows showing.
        sleep(8)
        XCTAssertTrue(divider.exists)
        XCTAssertEqual(divider.frame.minY, before.minY, accuracy: 1)
        app.terminate()
    }

    func testAReaderWhoMovedToTheFootStaysThere() {
        let app = launch(["-slowlinks", "-linkunread"])
        let newest = message(app, starting: "Last one")
        XCTAssertTrue(newest.waitForExistence(timeout: 15))
        app.swipeUp()
        let foot = newest.frame.maxY
        sleep(8)
        // The newest row's foot is where it was, on the composer, however much grew above it.
        XCTAssertGreaterThan(newest.frame.height, 200)
        XCTAssertEqual(newest.frame.maxY, foot, accuracy: 2)
        app.terminate()
    }

    func testWithNothingUnreadTheNewestStaysOnTheComposer() {
        let app = launch(["-slowlinks"])
        let newest = message(app, starting: "Last one")
        XCTAssertTrue(newest.waitForExistence(timeout: 15))
        let foot = newest.frame.maxY
        sleep(8)
        XCTAssertGreaterThan(newest.frame.height, 200)
        XCTAssertEqual(newest.frame.maxY, foot, accuracy: 2)
        app.terminate()
    }

    func testALongChannelKeepsItsFirstUnreadWhereItOpened() {
        let app = launch(["-slowlinks", "-linkunread", "-linkfill"])
        let divider = message(app, starting: "Unread messages")
        XCTAssertTrue(divider.waitForExistence(timeout: 15))
        let before = divider.frame
        sleep(8)
        XCTAssertEqual(divider.frame.minY, before.minY, accuracy: 1)
        app.terminate()
    }
}
