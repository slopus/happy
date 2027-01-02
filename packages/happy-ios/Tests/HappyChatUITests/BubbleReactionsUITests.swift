import XCTest

/// The reactions inside a bubble under a finger, over the cluster
/// harness's `-reactions`: a tap on a chip adds or takes back the reader's
/// own, a hold on one lifts the message, a swipe from one answers it. Every
/// touch starts on the message's first chip.
final class BubbleReactionsUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func launch(_ more: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-online", "-reactions"] + more
        app.launch()
        return app
    }

    private func channel() -> XCUIApplication { launch(["-messaging", "-shell", "-replies", "-open", "channel:reactions"]) }

    private func row(_ app: XCUIApplication, _ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label CONTAINS %@", words)).firstMatch
    }

    /// The first chip's middle: `x` from its row's left, or from its right
    /// for one's own (below 0), as rows are wider than an iPhone's on an
    /// iPad and an open Duo; its line, the time's too, 26 over the row's foot (8 and half the chip in the bubble, 4 under it).
    private func chip(_ row: XCUIElement, x: CGFloat) -> XCUICoordinate {
        row.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 1)).withOffset(CGVector(dx: x < 0 ? row.frame.width + x : x, dy: -26))
    }

    private func toggles(_ app: XCUIApplication, _ words: String, x: CGFloat, from: String, to: String) {
        let row = row(app, words)
        XCTAssertTrue(row.waitForExistence(timeout: 25))
        sleep(1)
        app.bringIntoReach(row, dy: row.frame.height - 26)
        XCTAssertTrue(row.label.contains(from), row.label)
        for expected in [to, from] {
            chip(row, x: x).tap()
            let shows = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", expected), object: row)
            XCTAssertEqual(XCTWaiter().wait(for: [shows], timeout: 5), .completed, "\(expected): \(row.label)")
            // Stands once the server has answered, with nothing opened or refused.
            sleep(1)
            XCTAssertTrue(row.label.contains(expected), row.label)
            XCTAssertFalse(app.alerts.firstMatch.exists)
        }
    }

    private func lifts(_ app: XCUIApplication, _ words: String, x: CGFloat, holding: String) {
        let row = row(app, words)
        XCTAssertTrue(row.waitForExistence(timeout: 25))
        sleep(1)
        app.bringIntoReach(row, dy: row.frame.height - 26)
        chip(row, x: x).press(forDuration: 1.2)
        let lifted = app.descendants(matching: .any)["lifted-message"].firstMatch
        XCTAssertTrue(lifted.waitForExistence(timeout: 5))
        XCTAssertTrue(lifted.label.contains(holding), "the hold lifted it and reacted to nothing: \(lifted.label)")
        sleep(1)
        let shot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testATapOnAChipTogglesIt() {
        let app = channel()
        toggles(app, "Done.", x: 83, from: "👍 3", to: "👍 4")
        toggles(app, "Shipped", x: -128, from: "❤️ 2", to: "❤️ 1")
    }

    func testAHoldOnAnothersChipLiftsTheMessage() { lifts(channel(), "Done.", x: 83, holding: "👍 3") }
    func testAHoldOnTheReadersOwnChipLiftsTheMessage() { lifts(channel(), "Shipped", x: -128, holding: "❤️ 2") }

    func testInAnAgentsConversation() {
        let app = launch(["-open", "chat"])
        toggles(app, "Yes.", x: 83, from: "❤️ 2", to: "❤️ 1")
        lifts(app, "Yes.", x: 83, holding: "❤️ 2")
    }

    func testASwipeFromAChipAnswersTheMessage() {
        for (words, x, held) in [("Done.", CGFloat(150), "👍 3"), ("Shipped", CGFloat(-128), "❤️ 2")] {
            let app = channel()
            let row = row(app, words)
            XCTAssertTrue(row.waitForExistence(timeout: 25))
            sleep(1)
            app.bringIntoReach(row, dy: row.frame.height - 26)
            let start = chip(row, x: x)
            start.press(forDuration: 0.06, thenDragTo: start.withOffset(CGVector(dx: -115, dy: 0)), withVelocity: .slow, thenHoldForDuration: 2)
            let bar = app.descendants(matching: .any)["composer-reply-text"]
            XCTAssertTrue(bar.waitForExistence(timeout: 5))
            XCTAssertTrue(bar.label.contains(words == "Done." ? "The notes are in the vault" : words), bar.label)
            XCTAssertTrue(self.row(app, words).label.contains(held), "the swipe reacted to nothing")
            app.terminate()
        }
    }
}
