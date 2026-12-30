import XCTest

/// A server's documents and todo lists on an iPad (`-screen cluster -shell
/// -serverdocuments`): the conversation beside the content, both in reach,
/// and a screen of its own over it while the window is too narrow for both.
@MainActor
final class ServerDocumentPadUITests: XCTestCase {
    /// The first todo's row.
    private static let first = "todo:t0" + String(repeating: "x", count: 22)

    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPad's sidebar")
        XCUIDevice.shared.orientation = .landscapeLeft
    }

    private func launch(_ more: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-shell", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments"] + more
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier].firstMatch }

    private func says(_ element: XCUIElement, _ value: String, _ seconds: TimeInterval = 10) {
        wait(for: [expectation(for: NSPredicate(format: "value == %@", value), evaluatedWith: element)], timeout: seconds)
    }

    func testATodoIsTickedBesideTheOpenSidebar() {
        let app = launch(["-open", "todolist:listlaunch"])
        let icon = any(app, "server-document-sidebar")
        XCTAssertTrue(icon.waitForExistence(timeout: 60))
        sleep(2)
        icon.tap()
        let panel = any(app, "server-document-sidebar-panel"), composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 20), "its conversation")
        sleep(1)
        let todo = any(app, Self.first)
        XCTAssertLessThanOrEqual(todo.frame.maxX, panel.frame.minX + 1, "beside the list, not over it")
        shot("pad-list")
        let open = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND value BEGINSWITH 'Not done'", Self.first)).firstMatch
        XCTAssertTrue(open.exists)
        XCTAssertTrue(todo.isHittable)
        // Its circle, where the readable column starts.
        todo.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 43, dy: 0)).tap()
        _ = open.waitForNonExistence(timeout: 5)
        XCTAssertFalse(open.exists, "ticked")
        XCTAssertTrue(composer.exists, "the sidebar stays")
        shot("pad-list-ticked")
        icon.tap()
        XCTAssertTrue(composer.waitForNonExistence(timeout: 5), "closed by the same icon")
    }

    /// Narrowed while a message is being written: the conversation is a
    /// screen over the content, still typing; widened, beside it again.
    func testTheSidebarFollowsTheWindowNarrowAndWide() {
        let app = launch(["-open", "todolist:listlaunch", "-panel", "chat", "-resize", "600", "24", "0", "40", "600", "56", "0", "72"])
        let composer = app.textViews["composer"], panel = any(app, "server-document-sidebar-panel"), todo = any(app, Self.first)
        XCTAssertTrue(panel.waitForExistence(timeout: 60))
        sleep(1)
        composer.tap()
        app.typeText("Half a thought")
        says(composer, "Half a thought")
        shot("pad-wide")
        for round in 1...2 {
            XCTAssertTrue(panel.waitForNonExistence(timeout: 30), "narrow \(round)")
            XCTAssertTrue(composer.waitForExistence(timeout: 5), "its conversation, over the list")
            XCTAssertTrue(todo.waitForNonExistence(timeout: 5))
            sleep(1)
            app.typeText(" n\(round)")
            shot("pad-narrow-\(round)")
            XCTAssertTrue(panel.waitForExistence(timeout: 30), "wide \(round)")
            XCTAssertTrue(todo.waitForExistence(timeout: 5), "beside the list again")
            sleep(1)
            app.typeText(" w\(round)")
            shot("pad-wide-\(round)")
        }
        says(composer, "Half a thought n1 w1 n2 w2")
    }

    /// What is typed in the content stays in sight, the sidebar closing;
    /// and the document goes on being saved after it changed stacks.
    func testADocumentTypedInStaysAndIsSavedAsTheWindowChanges() {
        let app = launch(["-open", "document:docplan", "-panel", "chat", "-resize", "600", "20", "0", "34"])
        let panel = any(app, "server-document-sidebar-panel"), page = any(app, "document.text")
        XCTAssertTrue(panel.waitForExistence(timeout: 60))
        sleep(1)
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.3)).tap()
        XCTAssertTrue(panel.waitForNonExistence(timeout: 30), "narrow")
        sleep(1)
        XCTAssertTrue(page.exists, "the document stays")
        XCTAssertFalse(app.textViews["composer"].exists)
        shot("pad-document-narrow")
        let updates = any(app, "harness-document-updates")
        for (step, place) in ["narrow", "wide"].enumerated() {
            if step == 1 {
                wait(for: [expectation(for: NSPredicate { page, _ in ((page as? XCUIElement)?.frame.width ?? 0) > 640 }, evaluatedWith: page)], timeout: 30)
                sleep(1)
            }
            let before = Int(updates.value as? String ?? "") ?? 0
            page.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.3)).tap()
            app.typeText("x")
            sleep(3)
            XCTAssertGreaterThan(Int(updates.value as? String ?? "") ?? 0, before, "saved, \(place)")
        }
        shot("pad-document-wide")
    }

    func testLosingItClosesTheSidebar() {
        let app = launch(["-open", "document:docplan", "-panel", "chat", "-accessto", "none", "10"])
        XCTAssertTrue(any(app, "server-document-sidebar-panel").waitForExistence(timeout: 60))
        XCTAssertTrue(app.staticTexts["No longer available"].waitForExistence(timeout: 30))
        XCTAssertTrue(any(app, "server-document-sidebar-panel").waitForNonExistence(timeout: 5))
        shot("pad-lost")
    }

    /// The main panel says what it lost; the sidebar beside it still opens a document.
    func testLosingAnOpenVaultLeavesTheDocumentsBesideIt() {
        let app = launch(["-withvault", "-loses", "vault", "launchfiles/items", "6"])
        func row(_ name: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS %@", name)).firstMatch }
        XCTAssertTrue(row("Launch files").waitForExistence(timeout: 60))
        sleep(1)
        row("Launch files").tap()
        let file = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Announcement'")).firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 20))
        shot("pad-vault")
        XCTAssertTrue(file.waitForNonExistence(timeout: 30), "its files are gone")
        XCTAssertTrue(row("Launch files").waitForNonExistence(timeout: 10), "off the sidebar")
        shot("pad-vault-lost")
        row("Launch plan").tap()
        XCTAssertTrue(any(app, "document.text").waitForExistence(timeout: 20))
    }
}
