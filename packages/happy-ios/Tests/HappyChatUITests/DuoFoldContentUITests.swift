import XCTest

/// A task's content and its conversation as an iPhone Duo is folded and
/// opened again. Xcode 27.2's tests can't bend a hinge, so someone else does
/// while this waits: skipped unless `HAPPY_FOLDS` says so.
@MainActor
final class DuoFoldContentUITests: XCTestCase {
    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HAPPY_FOLDS"] != nil, "HAPPY_FOLDS: the hinge is bent from outside, to 0 and back to 180")
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier].firstMatch }

    private func says(_ element: XCUIElement, _ value: String) {
        wait(for: [expectation(for: NSPredicate(format: "value == %@", value), evaluatedWith: element)], timeout: 10)
    }

    private func launch(_ open: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments", "-taskartifacts", "-quests", "-chatted", "-freshwidths", "-open", open, "-panel", "chat"]
        app.launch()
        return app
    }

    /// Typed in the conversation: folded, it is what stays in sight, still
    /// typing; opened, it is beside the page again, which is the same page.
    func testADraftGoesOnFoldedAndOpenAgain() {
        let app = launch("task-artifact:arthtml")
        let composer = app.textViews["composer"], panel = any(app, "server-document-sidebar-panel")
        XCTAssertTrue(panel.waitForExistence(timeout: 60))
        let start = panel.frame
        composer.tap()
        app.typeText("Half")
        print("FOLD NOW")
        XCTAssertTrue(panel.waitForNonExistence(timeout: 90), "folded: over the page")
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        sleep(2)
        app.typeText(" a")
        says(composer, "Half a")
        print("OPEN NOW")
        XCTAssertTrue(panel.waitForExistence(timeout: 90), "open: beside it")
        sleep(2)
        app.typeText(" thought")
        says(composer, "Half a thought")
        XCTAssertEqual(panel.frame, start)
        XCTAssertTrue(app.webViews.firstMatch.exists)
    }

    /// Typed in the document: folded, the document stays, and its
    /// conversation is back beside it as it opens.
    func testADocumentTypedInStaysFoldedAndItsConversationComesBack() {
        let app = launch("document:docplan")
        let page = any(app, "document.text"), panel = any(app, "server-document-sidebar-panel")
        XCTAssertTrue(panel.waitForExistence(timeout: 60))
        sleep(1)
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.25)).tap()
        app.typeText("one")
        print("FOLD NOW")
        XCTAssertTrue(panel.waitForNonExistence(timeout: 90), "folded")
        sleep(2)
        XCTAssertTrue(page.exists, "the document stays")
        app.typeText("two")
        print("OPEN NOW")
        XCTAssertTrue(panel.waitForExistence(timeout: 90), "its conversation is back")
        sleep(2)
        app.typeText("three")
        XCTAssertTrue((page.value as? String ?? "").contains("onetwothree"))
    }
}
