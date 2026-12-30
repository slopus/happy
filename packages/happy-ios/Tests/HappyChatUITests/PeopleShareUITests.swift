import XCTest

/// Sharing a private document and a folder with people, and links as chips
/// in the composers, by a finger and the keyboard (`-peopleshares`, `-chips`).
@MainActor
final class PeopleShareUITests: XCTestCase {
    override func setUp() async throws { continueAfterFailure = false }

    private func launch(_ more: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-online"] + more
        app.launch()
        return app
    }

    private func any(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testAPrivateDocumentIsSharedFromItsRowWithPeopleAlone() {
        let app = launch(["-messaging", "-replies", "-sidebar", "-serverdocuments", "-peopleshares"])
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label == 'Launch plan'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        XCTAssertTrue((row.value as? String)?.contains("Shared") == true, "its row says it is shared")
        row.press(forDuration: 1)
        let share = any(app, "Share…")
        XCTAssertTrue(share.waitForExistence(timeout: 5))
        XCTAssertFalse(any(app, "Copy Link").exists)
        keep("document-menu")
        share.tap()
        XCTAssertTrue(app.staticTexts["Share document"].waitForExistence(timeout: 5))
        XCTAssertFalse(any(app, "Copy link").exists)
        XCTAssertFalse(any(app, "Message").exists, "it sends no message")
        XCTAssertTrue(any(app, "Ann Lee").waitForExistence(timeout: 5))
        let ben = app.switches.matching(NSPredicate(format: "label CONTAINS 'Ben Ortiz' OR identifier CONTAINS 'person-ben'")).firstMatch
        XCTAssertTrue(ben.waitForExistence(timeout: 5))
        ben.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        let send = app.buttons["share-send"]
        XCTAssertTrue(send.isEnabled)
        keep("document-picked")
        send.tap()
        XCTAssertTrue(any(app, "Shared with 1 person").waitForExistence(timeout: 5))
        XCTAssertTrue(row.waitForExistence(timeout: 10))
    }

    func testBackspaceTakesAChipWhole() {
        for chat in ["chat:a-release", "channel:general"] {
            let app = launch(["-shares", "-shell", "-chips", "-open", "share:" + chat])
            let composer = app.textViews["composer"].exists ? app.textViews["composer"] : app.textViews.firstMatch
            XCTAssertTrue(composer.waitForExistence(timeout: 20))
            let filled = NSPredicate { _, _ in (composer.value as? String)?.contains("@Q4 report") == true }
            XCTAssertEqual(XCTWaiter().wait(for: [expectation(for: filled, evaluatedWith: nil)], timeout: 15), .completed, chat)
            composer.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.95)).tap()
            let tail = ", after [our blog](https://example.com/launch)"
            composer.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: tail.count))
            XCTAssertTrue((composer.value as? String)?.contains("#general") == true, chat)
            composer.typeText(XCUIKeyboardKey.delete.rawValue)
            let value = composer.value as? String ?? ""
            XCTAssertTrue(value.hasSuffix("Post it in "), "\(chat): \(value.suffix(40).debugDescription)")
            keep("backspace-" + chat)
            app.terminate()
        }
    }
}
