import XCTest

/// Every change of the panels, one after the other with a rest between, for
/// a recording made from outside to be read frame by frame. Skipped without
/// `HAPPY_MOTION`.
@MainActor
final class PanelMotionUITests: XCTestCase {
    private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        guard ProcessInfo.processInfo.environment["HAPPY_MOTION"] != nil else { throw XCTSkip("HAPPY_MOTION plays the motions") }
        if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier].firstMatch }

    /// Said in the test's log, by the wall clock the recording has too.
    private func step(_ name: String, _ change: () -> Void) {
        NSLog("MOTION %@ %.3f", name, Date().timeIntervalSince1970)
        change()
        Thread.sleep(forTimeInterval: 2.5)
    }

    func testThePanels() throws {
        for (kind, open) in [("document", "document:docplan"), ("todo", "todolist:listlaunch"), ("card", "task-artifact:artgenui"), ("web", "task-artifact:arthtml")] {
            if let only = ProcessInfo.processInfo.environment["HAPPY_MOTION_KIND"], only != kind { continue }
            let app = XCUIApplication()
            app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments", "-taskartifacts", "-quests", "-chatted", "-freshwidths", "-open", open] + (pad ? ["-shell"] : [])
            app.launch()
            let icon = any(app, "server-document-sidebar"), panel = any(app, "server-document-sidebar-panel"), window = app.windows.firstMatch
            XCTAssertTrue(icon.waitForExistence(timeout: 60))
            Thread.sleep(forTimeInterval: 4)
            func at(_ x: CGFloat) -> XCUICoordinate { window.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.55)).withOffset(CGVector(dx: x, dy: 0)) }
            // By the line, on the side of it that is not a Duo's hinge.
            func drag(_ from: CGFloat, _ by: CGFloat) { at(from).press(forDuration: 0.05, thenDragTo: at(from + by), withVelocity: 260, thenHoldForDuration: 0.4) }
            step("\(kind)-open") { icon.tap() }
            guard panel.exists else { app.terminate(); continue }
            step("\(kind)-drag") { drag(panel.frame.minX + (pad ? 4 : 8), -90) }
            step("\(kind)-reset") { at(panel.frame.minX + (pad ? 4 : 8)).doubleTap() }
            step("\(kind)-close") { icon.tap() }
            if pad {
                step("\(kind)-home-drag") { drag(any(app, "home-divider").frame.minX + 20, 70) }
                step("\(kind)-home-reset") { at(any(app, "home-divider").frame.minX + 28).doubleTap() }
                step("\(kind)-reopen") { icon.tap() }
                step("\(kind)-turn-up") { XCUIDevice.shared.orientation = .portrait }
                step("\(kind)-home-back") { any(app, "sidebar-toggle").tap() }
                step("\(kind)-open-up") { icon.tap() }
                step("\(kind)-close-up") { icon.tap() }
                step("\(kind)-open-up-again") { icon.tap() }
                step("\(kind)-turn-back") { XCUIDevice.shared.orientation = .landscapeLeft }
            }
            app.terminate()
        }
    }

    /// A plain conversation, as home beside it is drawn, goes and comes back.
    func testAPlainChatBesideHome() throws {
        guard pad else { throw XCTSkip("home is beside it on an iPad") }
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments", "-taskartifacts", "-quests", "-chatted", "-freshwidths", "-open", "agentlink:offsite", "-shell"]
        app.launch()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 60))
        Thread.sleep(forTimeInterval: 4)
        let home = any(app, "home-divider"), window = app.windows.firstMatch
        func at(_ x: CGFloat) -> XCUICoordinate { window.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.55)).withOffset(CGVector(dx: x, dy: 0)) }
        if home.exists {
            step("chat-home-drag") { at(home.frame.minX + 20).press(forDuration: 0.05, thenDragTo: at(home.frame.minX + 90), withVelocity: 260, thenHoldForDuration: 0.4) }
            step("chat-home-reset") { at(home.frame.minX + 28).doubleTap() }
        }
        step("chat-home-gone") { any(app, "sidebar-toggle").tap() }
        step("chat-home-back") { any(app, "sidebar-toggle").tap() }
        app.terminate()
    }
}
