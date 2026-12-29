import XCTest

/// Widgets in their three shapes (`Harness/ClusterWidgets.swift`), tapped by
/// a real finger wherever a widget shows: its page, the sidebar and a chat.
/// Needs a build with the widget core; without it only the snapshot draws.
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

    private func requireScripts(_ app: XCUIApplication) throws {
        XCTAssertTrue(text("Drawn by its code alone", in: app).waitForExistence(timeout: 20))
        if text("Unavailable here", in: app).waitForExistence(timeout: 2) { throw XCTSkip("built without the widget core") }
    }

    func testThePageDrawsAllThreeShapesAndTheirTaps() throws {
        let app = launch(["-open", "widgets", "-widgetmeasure"])
        try requireScripts(app)
        XCTAssertTrue(app.staticTexts["4"].firstMatch.waitForExistence(timeout: 5), "the code changed the server's three steps to four")
        keep("page-before")
        app.buttons["Finish a step"].firstMatch.tap()
        XCTAssertTrue(text("Done: Changelog", in: app).waitForExistence(timeout: 5))
        app.swipeUp()
        let add = app.buttons["Add one"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 5), "code only runs once it is seen")
        for _ in 0..<5 { add.tap() }
        XCTAssertTrue(app.staticTexts["5"].firstMatch.waitForExistence(timeout: 5), "every tap counted, a tick between them or not")
        keep("page-after")
    }

    func testAPresentedWidgetRunsInTheChat() throws {
        let app = launch(["-open", "chat"])
        let finish = app.buttons["Finish a step"].firstMatch
        XCTAssertTrue(finish.waitForExistence(timeout: 20))
        sleep(2)
        keep("chat-before")
        finish.tap()
        XCTAssertTrue(text("Done: Changelog", in: app).waitForExistence(timeout: 5))
        app.buttons["Add one"].firstMatch.tap()
        sleep(1)
        keep("chat-after")
    }

    func testAPinnedWidgetRunsInTheSidebar() throws {
        let app = launch(["-sidebar"])
        let card = app.descendants(matching: .any)["sidebar-widget:both"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20))
        sleep(2)
        keep("sidebar-before")
        let before = card.frame.height
        // The card is one element to VoiceOver; its button is by its foot.
        card.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 1)).withOffset(CGVector(dx: 60, dy: -34)).tap()
        sleep(1)
        XCTAssertGreaterThan(card.frame.height, before, "a line more, and the row makes room for it")
        keep("sidebar-after")
    }
}
