import XCTest

/// An automation as a person uses it, over the cluster harness's automata:
/// from its row on the Automations page to its reduced chat, its canvas
/// under real fingers, and a form answered there. With `HAPPY_PREVIEW_DIR`
/// set, it writes the screens.
final class AutomationUITests: XCTestCase {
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

    private func launch(_ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-automata", "-open", "automaton"] + extra
        app.launch()
        return app
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    /// What only the full chat has.
    private func assertReduced(_ app: XCUIApplication, line: UInt = #line) {
        for word in ["Opus 5", "Medium", "Stop"] {
            XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", word)).firstMatch.exists, "\(word) in an automation's chat", line: line)
        }
    }

    func testFromThePageToTheChatTheCanvasAndItsForm() {
        let app = launch(["-list"])
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Release Captain'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        sleep(1)
        keep("ios-automations-page")
        row.tap()
        let toggle = element(app, "automaton-toggle")
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        XCTAssertTrue(element(app, "automaton-share").exists)
        sleep(2)
        assertReduced(app)
        keep("ios-automation-chat")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85)))
        sleep(2)
        keep("ios-automation-chat-replies")

        toggle.tap()
        let canvas = element(app, "automaton-canvas")
        XCTAssertTrue(canvas.waitForExistence(timeout: 5))
        sleep(2)
        keep("ios-automation-canvas-form")
        let ship = element(app, "automaton-widget:ship")
        XCTAssertTrue(ship.exists)
        // The form, by touch: an option, its foot, its button.
        let option = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Production at 10%'")).allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(option)
        option?.tap()
        let middle = ship.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85))
        middle.press(forDuration: 0.05, thenDragTo: ship.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.05)))
        sleep(2)
        keep("ios-automation-canvas-form-filled")
        let submit = app.buttons.matching(identifier: "Ship it").allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(submit)
        submit?.tap()
        XCTAssertTrue(element(app, "automaton-widget-dismiss").waitForExistence(timeout: 8), "answered, so it may be dismissed")
        sleep(1)
        keep("ios-automation-canvas-form-answered")

        // Panned, pinched, everything fitted, and back to the card.
        let before = ship.frame
        let open = app.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.85))
        open.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.7)))
        sleep(1)
        XCTAssertLessThan(ship.frame.minY, before.minY - 40, "a finger pans")
        let width = ship.frame.width
        canvas.pinch(withScale: 0.6, velocity: -1)
        sleep(1)
        XCTAssertLessThan(ship.frame.width, width * 0.9, "two fingers zoom")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.9)).doubleTap()
        sleep(2)
        keep("ios-automation-canvas-fitted")
        for id in ["plan", "ship", "health", "build", "notes", "act"] {
            XCTAssertTrue(app.frame.contains(element(app, "automaton-widget:\(id)").frame), "\(id) in sight")
        }
        element(app, "automaton-recenter").tap()
        sleep(2)
        keep("ios-automation-canvas-card")
        XCTAssertEqual(element(app, "automaton-card").frame.midX, app.frame.midX, accuracy: 4)
        toggle.tap()
        sleep(1)
        XCTAssertFalse(canvas.isHittable)
        app.terminate()
    }

    /// As a notification opens it, the list ten seconds late: nothing of the
    /// full chat meanwhile, then its canvas.
    func testAColdOpenIsNeverTheFullChat() {
        let app = launch(["-cold", "-slowAutomata", "10"])
        let toggle = element(app, "automaton-toggle")
        var looked = 0
        let end = Date().addingTimeInterval(25)
        while Date() < end, !toggle.exists {
            assertReduced(app)
            looked += 1
            if looked == 6 { keep("ios-automation-cold") }
        }
        XCTAssertTrue(toggle.exists)
        XCTAssertGreaterThan(looked, 3)
        app.terminate()
    }
}
