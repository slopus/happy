import XCTest

/// Home's search narrowed to one kind of thing by the row under its field
/// (`Harness/ClusterSearch.swift`).
@MainActor
final class HomeSearchScopesUITests: XCTestCase {
    private let app = XCUIApplication()

    private func launch(_ more: [String] = []) {
        continueAfterFailure = false
        app.launchArguments = ["-screen", "cluster", "-messaging", "-search", "-find", "launch"] + more
        app.launch()
        XCTAssertTrue(app.searchFields["search-field"].waitForExistence(timeout: 20))
        XCTAssertTrue(scope("everything").waitForExistence(timeout: 5))
    }

    private func scope(_ name: String) -> XCUIElement { app.descendants(matching: .any)["search-scope-\(name)"].firstMatch }

    private func found(_ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
    }

    private func gone(_ words: String) -> Bool {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: found(words))
        return XCTWaiter.wait(for: [gone], timeout: 5) == .completed
    }

    func testEachSectionShowsItsKindAndKeepsTheQueryAndTheKeyboard() {
        launch()
        defer { app.terminate() }
        XCTAssertTrue(scope("everything").isSelected)
        XCTAssertTrue(found("launch-partners").waitForExistence(timeout: 10))
        for (name, shown, hidden) in [("channels", "launch-partners", "Launch retro"), ("agents", "Launch retro", "launch-partners"), ("artifacts", "Launch FAQ", "Launch retro")] {
            scope(name).tap()
            XCTAssertTrue(found(shown).waitForExistence(timeout: 5), name)
            XCTAssertTrue(gone(hidden), "\(name) shows \(hidden)")
            XCTAssertTrue(scope(name).isSelected)
            XCTAssertFalse(scope("everything").isSelected)
            XCTAssertGreaterThanOrEqual(scope(name).frame.height, 44)
            XCTAssertGreaterThanOrEqual(scope(name).frame.minX, app.screen.frame.minX, "\(name) is whole in sight")
            XCTAssertLessThanOrEqual(scope(name).frame.maxX, app.screen.frame.maxX, "\(name) is whole in sight")
            XCTAssertEqual(app.searchFields["search-field"].value as? String, "launch")
            XCTAssertTrue(app.keyboards.firstMatch.exists)
        }
        // Closed and opened again, it looks for everything.
        app.buttons["search-cancel"].tap()
        sleep(1)
        let field = app.searchFields["search-field"], button = app.buttons["search"].firstMatch
        if field.exists, field.isHittable { field.tap() } else { button.tap() }
        XCTAssertTrue(scope("everything").waitForExistence(timeout: 5))
        XCTAssertTrue(scope("everything").isSelected)
    }

    func testAChannelsMessageOpensItsChannel() {
        launch(["-scope", "channels"])
        defer { app.terminate() }
        let message = found("I’ve started a checklist")
        XCTAssertTrue(message.waitForExistence(timeout: 10))
        message.tap()
        let reply = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "can you review the final screenshots")).firstMatch
        let opened = reply.waitForExistence(timeout: 10)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "search-channel-message"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(opened, "the channel didn't open")
        XCTAssertFalse(app.searchFields["search-field"].isHittable)
    }

    /// Everything's answer, still on its way as People is picked, never shows there.
    func testALateAnswerForAnotherSectionNeverShows() {
        launch(["-searchslow"])
        defer { app.terminate() }
        XCTAssertTrue(found("Plan the launch").waitForExistence(timeout: 5), "the phone's own at once")
        XCTAssertFalse(found("launch-partners").exists, "the answer came early: nothing is tested")
        scope("artifacts").tap()
        XCTAssertTrue(found("Launch FAQ").waitForExistence(timeout: 5))
        let late = found("launch-partners")
        XCTAssertFalse(late.waitForExistence(timeout: 5), "another section's answer showed")
        XCTAssertTrue(found("Launch FAQ").exists)
    }
}
