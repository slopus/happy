import XCTest

/// The line between a task's content and its conversation, and between home
/// and the main panel: dragged, held to what both sides need, kept, and
/// reset. On an iPad on its side; the first of them on an open iPhone Duo too.
@MainActor
final class PanelDividerUITests: XCTestCase {
    private static let first = "todo:t0" + String(repeating: "x", count: 22)
    private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    }

    /// `fresh`: with no widths kept from before.
    private func launch(_ more: [String], fresh: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments", "-taskartifacts", "-quests", "-chatted"]
            + (pad ? ["-shell"] : []) + (fresh ? ["-freshwidths"] : []) + more
        app.launch()
        return app
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier].firstMatch }

    /// The app's own window: a Duo's main screen is the one folded away.
    private func shot(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: pad ? XCUIScreen.main.screenshot() : app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func panel(_ app: XCUIApplication) throws -> XCUIElement {
        let panel = any(app, "server-document-sidebar-panel")
        guard any(app, "composer").waitForExistence(timeout: 60) else { XCTFail("its conversation"); return panel }
        sleep(2)
        try XCTSkipUnless(panel.exists, "no room for both on this device")
        return panel
    }

    /// Takes hold of the line at `x` and lets go `by` further.
    private func drag(_ app: XCUIApplication, from x: CGFloat, by: CGFloat, y: CGFloat = 0.55) {
        let window = app.windows.firstMatch
        let start = window.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: y)).withOffset(CGVector(dx: x, dy: 0))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: by, dy: 0)), withVelocity: .default, thenHoldForDuration: 0.2)
        sleep(1)
    }

    func testTheConversationIsDrawnWiderAndKeptAndReset() throws {
        var app = launch(["-open", "todolist:listlaunch", "-panel", "chat"])
        var panel = try panel(app)
        let window = app.windows.firstMatch.frame, start = panel.frame
        shot(app, "divider-before")
        drag(app, from: start.minX + 4, by: -60)
        let drawn = panel.frame
        XCTAssertLessThan(drawn.minX, start.minX - 30, "wider")
        XCTAssertEqual(drawn.maxX, window.maxX, accuracy: 1)
        XCTAssertLessThanOrEqual(any(app, Self.first).frame.maxX, drawn.minX + 1, "the list has the rest")
        shot(app, "divider-wider")

        // Never past what either side needs.
        drag(app, from: drawn.minX + 4, by: -2000)
        XCTAssertGreaterThanOrEqual(panel.frame.minX - (pad ? any(app, "home-divider").frame.maxX : 0), pad ? 330 : 360, "the content keeps its least")
        let widest = panel.frame
        shot(app, "divider-widest")
        drag(app, from: widest.minX + 4, by: 2000)
        XCTAssertGreaterThanOrEqual(panel.frame.width, 339, "the conversation keeps a phone's width")
        shot(app, "divider-narrowest")
        // Well past the middle of a Duo's hinge, so the line lands at its far side.
        drag(app, from: panel.frame.minX + 4, by: -70)
        let kept = panel.frame

        // Kept on the device.
        app.terminate()
        app = launch(["-open", "todolist:listlaunch", "-panel", "chat"], fresh: false)
        panel = try self.panel(app)
        XCTAssertEqual(panel.frame.minX, kept.minX, accuracy: 1, "as it was drawn")

        // Tapped twice, as it started. Never in the hinge, which is after the line on a Duo.
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.55)).withOffset(CGVector(dx: panel.frame.minX + (pad ? 4 : -4), dy: 0)).doubleTap()
        sleep(1)
        XCTAssertEqual(panel.frame.minX, start.minX, accuracy: 1, "reset")
    }

    /// The draft, the keyboard and an open page are as they were.
    func testADragKeepsWhatIsWrittenAndThePage() throws {
        let app = launch(["-open", "task-artifact:arthtml", "-panel", "chat"])
        let panel = try panel(app)
        let composer = app.textViews["composer"]
        composer.tap()
        app.typeText("Half a thought")
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 20))
        // From over the page, which has a swipe of its own.
        drag(app, from: panel.frame.minX - 12, by: -50, y: 0.3)
        XCTAssertTrue(page.exists)
        app.typeText(", whole")
        XCTAssertEqual(composer.value as? String, "Half a thought, whole")
        shot(app, "divider-typing")
    }

    /// Turned either way beside its content, the newest message stands on the composer.
    func testTurnedTheNewestMessageStaysInSight() throws {
        try XCTSkipUnless(pad, "an iPad turned")
        let app = launch(["-open", "todolist:listlaunch", "-panel", "chat", "-chatted"])
        let panel = try panel(app), composer = app.textViews["composer"]
        for (step, turn) in [UIDeviceOrientation.portrait, .landscapeLeft, .portrait, .landscapeRight].enumerated() {
            XCUIDevice.shared.orientation = turn
            sleep(2)
            XCTAssertTrue(panel.exists, "beside it at \(step)")
            let newest = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' OR label CONTAINS 'Two things are still open'")).allElementsBoundByIndex.map(\.frame).filter { $0.height > 0 }.max { $0.maxY < $1.maxY }
            shot(app, "turned-\(step)")
            let frame = try XCTUnwrap(newest, "a message at \(step)")
            XCTAssertGreaterThan(frame.minY, panel.frame.minY, "\(step)")
            XCTAssertLessThanOrEqual(frame.maxY, composer.frame.minY + 1, "above the composer at \(step)")
            XCTAssertGreaterThan(frame.maxY, composer.frame.minY - 60, "on the composer at \(step)")
        }
    }

    /// A line across a scroll: up and down there still scrolls, and the line stays.
    func testUpAndDownByTheLineIsNotTheLines() throws {
        let app = launch(["-open", "document:docplan", "-panel", "chat"])
        let panel = try panel(app), start = panel.frame
        let at = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.7)).withOffset(CGVector(dx: start.minX - 6, dy: 0))
        at.press(forDuration: 0.02, thenDragTo: at.withOffset(CGVector(dx: 8, dy: -200)))
        sleep(1)
        XCTAssertEqual(panel.frame, start)
    }

    func testHomeIsDrawnWiderAndKeptAndReset() throws {
        try XCTSkipUnless(pad, "home beside the main panel")
        var app = launch(["-open", "document:docplan", "-panel", "chat"])
        var conversation = try panel(app)
        var line = any(app, "home-divider")
        XCTAssertTrue(line.exists)
        let start = line.frame.midX
        // Its band is mostly home's: 28 of the 44 before the line.
        drag(app, from: line.frame.minX + 20, by: 70)
        let drawn = line.frame.midX
        XCTAssertEqual(drawn - start, 70, accuracy: 25)
        XCTAssertTrue(conversation.exists, "both still beside home")
        shot(app, "home-wider")
        drag(app, from: line.frame.minX + 20, by: 2000)
        XCTAssertTrue(conversation.exists, "however far")
        shot(app, "home-widest")
        drag(app, from: line.frame.minX + 20, by: -2000)
        XCTAssertEqual(line.frame.midX, 340, accuracy: 40, "home keeps its least")
        drag(app, from: line.frame.minX + 20, by: 60)
        let kept = line.frame.midX
        app.terminate()
        app = launch(["-open", "document:docplan", "-panel", "chat"], fresh: false)
        conversation = try panel(app)
        line = any(app, "home-divider")
        XCTAssertEqual(line.frame.midX, kept, accuracy: 1)
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.55)).withOffset(CGVector(dx: line.frame.minX + 26, dy: 0)).doubleTap()
        sleep(1)
        XCTAssertEqual(line.frame.midX, start, accuracy: 1, "reset")
    }

    /// Upright there is no room for all three: home gives way, comes back
    /// with the room, and what is typed goes on.
    func testHomeGivesWayUprightAndComesBack() throws {
        try XCTSkipUnless(pad, "a tablet turns")
        let app = launch(["-open", "document:docplan", "-panel", "chat"])
        let conversation = try panel(app), line = any(app, "home-divider"), home = any(app, "sidebar-toggle")
        drag(app, from: line.frame.minX + 20, by: 40)
        let wide = line.frame.midX
        app.textViews["composer"].tap()
        app.typeText("Still here")
        XCUIDevice.shared.orientation = .portrait
        sleep(3)
        XCTAssertTrue(conversation.exists, "still beside the document")
        XCTAssertFalse(line.exists, "home gave way")
        XCTAssertGreaterThanOrEqual(any(app, "document.text").frame.width, 359)
        app.typeText(", upright")
        shot(app, "upright-both")
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(3)
        XCTAssertTrue(line.exists, "home is back")
        XCTAssertEqual(line.frame.midX, wide, accuracy: 1, "as it was drawn")
        app.typeText(", still typing")
        XCTAssertEqual(app.textViews["composer"].value as? String, "Still here, upright, still typing")
        shot(app, "turned-back")

        // Its button brings it back upright too, for the conversation.
        XCUIDevice.shared.orientation = .portrait
        sleep(3)
        home.tap()
        XCTAssertTrue(conversation.waitForNonExistence(timeout: 5))
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        shot(app, "upright-home")
        // Opened again, home goes again; closed, it comes back by itself.
        any(app, "server-document-sidebar").tap()
        XCTAssertTrue(conversation.waitForExistence(timeout: 5))
        XCTAssertTrue(line.waitForNonExistence(timeout: 5))
        sleep(1)
        any(app, "server-document-sidebar").tap()
        XCTAssertTrue(conversation.waitForNonExistence(timeout: 5))
        XCTAssertTrue(line.waitForExistence(timeout: 5))
    }

    func testRightToLeftTheConversationIsAtTheLeft() throws {
        let app = launch(["-open", "document:docplan", "-panel", "chat", "-AppleTextDirection", "YES", "-NSForceRightToLeftWritingDirection", "YES"])
        let panel = try panel(app), start = panel.frame
        XCTAssertLessThan(start.midX, any(app, "document.text").frame.midX)
        shot(app, "divider-rtl")
        // A Duo's system bar stays at the right: there the conversation starts at its widest.
        drag(app, from: start.maxX - 4, by: pad ? 60 : -60)
        if pad { XCTAssertGreaterThan(panel.frame.maxX, start.maxX + 30, "wider") } else { XCTAssertLessThan(panel.frame.maxX, start.maxX - 30, "narrower") }
        XCTAssertGreaterThanOrEqual(any(app, "document.text").frame.minX, panel.frame.maxX - 1)
        shot(app, "divider-rtl-wider")
        app.terminate()
        _ = launch(["-open", "document:docplan"])
    }
}
