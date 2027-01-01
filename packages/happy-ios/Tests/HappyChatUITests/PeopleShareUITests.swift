import XCTest

/// Sharing a private document and a folder with people, and links as chips
/// in the composers, by a finger and the keyboard (`-peopleshares`, `-chips`).
@MainActor
final class PeopleShareUITests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = false
        _ = skipsQuiescence
    }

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

    /// The sheet says with how many and closes itself 0.9 seconds later,
    /// which a slow look misses; a refusal leaves it up, under an alert.
    private func sent(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["share-send"].waitForNonExistence(timeout: 20), "the sheet closes")
        XCTAssertFalse(app.alerts.firstMatch.exists, "nothing was refused")
        XCTAssertTrue(app.staticTexts["Share folder"].waitForNonExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Share document"].waitForNonExistence(timeout: 10))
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
        sent(app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
    }

    /// A server from before `sharePeople` and `privateDocumentShares`: a
    /// private document offers no Share anywhere, and nothing asks for the
    /// routes it lacks (the harness ends the app if so).
    func testAnOlderServerSharesNoDocument() {
        var app = launch(["-messaging", "-replies", "-sidebar", "-serverdocuments", "-peopleshares", "-oldserver"])
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label == 'Launch plan'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 30))
        row.press(forDuration: 1)
        XCTAssertTrue(any(app, "Remove from sidebar").waitForExistence(timeout: 10), "its menu is up")
        XCTAssertFalse(any(app, "Share…").exists)
        XCTAssertFalse(any(app, "Copy Link").exists)
        keep("old-document-menu")
        app.terminate()

        // Nor in its own menu.
        app = launch(["-shell", "-sidebar", "-serverdocuments", "-peopleshares", "-oldserver", "-open", "document:docplan"])
        let more = app.buttons["server-document-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 60))
        more.tap()
        XCTAssertTrue(any(app, "Rename").waitForExistence(timeout: 10), "its menu is up")
        XCTAssertFalse(any(app, "Share…").exists)
        XCTAssertFalse(any(app, "Copy Link").exists)
        keep("old-document-page-menu")
    }

    /// The same server still shares a folder.
    func testAnOlderServerStillSharesAFolder() {
        let app = launch(["-messaging", "-replies", "-sidebar", "-folders", "-peopleshares", "-oldserver"])
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS 'Mobile launch'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 30))
        row.press(forDuration: 1)
        let share = any(app, "Share…")
        XCTAssertTrue(share.waitForExistence(timeout: 10))
        share.tap()
        XCTAssertTrue(app.staticTexts["Share folder"].waitForExistence(timeout: 10))
        let ben = app.switches.matching(NSPredicate(format: "identifier CONTAINS 'person-ben'")).firstMatch
        XCTAssertTrue(ben.waitForExistence(timeout: 10))
        XCTAssertFalse(any(app, "People with access").exists, "the server doesn't say who has it")
        ben.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        keep("old-folder-picked")
        app.buttons["share-send"].tap()
        sent(app)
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
            // A busy simulator takes the deletes after typeText returns, so
            // each step waits for exactly what should be left.
            func ends(_ what: String, _ test: @escaping (String) -> Bool) {
                let done = NSPredicate { _, _ in test(composer.value as? String ?? "") }
                let result = XCTWaiter().wait(for: [expectation(for: done, evaluatedWith: nil)], timeout: 15)
                XCTAssertEqual(result, .completed, "\(chat), \(what): \((composer.value as? String ?? "").suffix(40).debugDescription)")
            }
            ends("the chip is last") { $0.contains("#general") && !$0.contains(", after") }
            composer.typeText(XCUIKeyboardKey.delete.rawValue)
            ends("the chip is gone") { $0.hasSuffix("Post it in ") }
            keep("backspace-" + chat)
            app.terminate()
        }
    }
}
