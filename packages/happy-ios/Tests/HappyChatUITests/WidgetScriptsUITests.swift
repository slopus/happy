import XCTest

/// Widgets with code and with a web page (`Harness/ClusterWidgets.swift`),
/// tapped by a real finger wherever a widget shows: its page, the sidebar
/// and a chat. Needs a build with the widget core.
@MainActor
final class WidgetScriptsUITests: XCTestCase {
    override func setUp() async throws { continueAfterFailure = false }

    private func launch(_ arguments: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-widgetscripts", "-replies", "-online"] + arguments
        app.launch()
        return app
    }

    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func text(_ words: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    /// Each tap changes the progress, the steps and, at the end, the button.
    private func finishRelease(_ app: XCUIApplication, _ name: String) {
        XCTAssertTrue(text("1 of 4", in: app).waitForExistence(timeout: 20))
        sleep(2)
        keep("\(name)-before")
        app.buttons["Mark done"].firstMatch.tap()
        XCTAssertTrue(text("2 of 4", in: app).waitForExistence(timeout: 5), "built without the widget core?")
        keep("\(name)-after")
        app.buttons["Mark done"].firstMatch.tap()
        XCTAssertTrue(text("3 of 4", in: app).waitForExistence(timeout: 5))
        app.buttons["Submit release"].firstMatch.tap()
        XCTAssertTrue(text("Submitted", in: app).waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Submit release"].exists)
        keep("\(name)-submitted")
    }

    func testThePageDrawsEveryKindAndTheirTaps() throws {
        let app = launch(["-open", "widgets", "-widgetmeasure"])
        finishRelease(app, "page")
        app.screen.swipeUp()
        let start = app.buttons["Start"].firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 5), "code only runs once it is seen")
        start.waitToSettle()
        start.tap()
        XCTAssertTrue(app.buttons["Pause"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(text("24:5", in: app).waitForExistence(timeout: 5))
        keep("page-focus")
        app.buttons["Reset"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForExistence(timeout: 5))
        app.screen.swipeUp()
        XCTAssertTrue(text("45 min late", in: app).waitForExistence(timeout: 10), "the web page's own words")
        keep("page-flight")
    }

    func testAPresentedWidgetRunsInTheChat() throws {
        let app = launch(["-open", "chat"])
        finishRelease(app, "chat")
    }

    func testAPinnedWidgetRunsInTheSidebar() throws {
        let app = launch(["-sidebar"])
        let card = app.descendants(matching: .any)["sidebar-widget:release"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20))
        sleep(2)
        keep("sidebar-before")
        let before = card.frame.height
        // The card is one element to VoiceOver; its button is by its foot. The last step takes it away.
        for _ in 0..<3 {
            card.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 1)).withOffset(CGVector(dx: 60, dy: -34)).tap()
            sleep(1)
        }
        XCTAssertLessThan(card.frame.height, before, "the row gives back the button's room")
        keep("sidebar-after")
    }
}
