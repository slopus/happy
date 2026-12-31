import XCTest

/// Agents' tools in the whole app (`-screen clientTools`,
/// `ClientToolsHarness`): the prompt and its answers, the moves an agent
/// makes, and Settings' list. With `HAPPY_PREVIEW_DIR` set
/// (`TEST_RUNNER_HAPPY_PREVIEW_DIR` through xcodebuild) it writes what it
/// saw there.
@MainActor
final class ClientToolsUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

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

    private func launch(_ calls: String, dark: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "clientTools", "-calls", calls] + (dark ? ["-dark"] : [])
        app.launch()
        return app
    }

    private func log(_ app: XCUIApplication) -> String { app.descendants(matching: .any)["client-tools-log"].firstMatch.value as? String ?? "" }

    /// Waits until the server heard `line`.
    private func hears(_ line: String, _ app: XCUIApplication, file: StaticString = #filePath, at: UInt = #line) {
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline {
            if log(app).contains(line) { return }
            Thread.sleep(forTimeInterval: 0.25)
        }
        keep("client-tools-failed")
        XCTFail("the server never heard \(line): \(log(app))", file: file, line: at)
    }

    func testThePromptAsksAndTheirAnswerDecides() {
        for dark in [false, true] {
            let app = launch("page,page,page", dark: dark)
            let allow = app.buttons["client-tool-allow-once"]
            XCTAssertTrue(allow.waitForExistence(timeout: 30), log(app))
            Thread.sleep(forTimeInterval: 1)
            keep("client-tools-prompt-\(dark ? "dark" : "light")")
            app.buttons["client-tool-dont-allow"].tap()
            hears("page0:denied", app)
            XCTAssertFalse(log(app).contains("page0:running"))
            // Closed by a swipe, it is Don't allow.
            XCTAssertTrue(allow.waitForExistence(timeout: 20))
            Thread.sleep(forTimeInterval: 1)
            let bar = app.navigationBars["Agent actions in this app"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
            bar.press(forDuration: 0.05, thenDragTo: bar.withOffset(CGVector(dx: 0, dy: 500)), withVelocity: .fast, thenHoldForDuration: 0)
            hears("page1:denied", app)
            XCTAssertTrue(allow.waitForExistence(timeout: 20))
            Thread.sleep(forTimeInterval: 1)
            allow.tap()
            hears("page2:completed", app)
            Thread.sleep(forTimeInterval: 1)
            keep("client-tools-page-\(dark ? "dark" : "light")")
            app.terminate()
        }
    }

    func testAnAgentMovesAroundTheApp() {
        for dark in [false, true] {
            let app = launch("view,link,view,draft,draft,settings,view,home,newtask,view", dark: dark)
            hears("link1:completed", app)
            hears("view2:completed", app)
            keep("client-tools-link-\(dark ? "dark" : "light")")
            hears("draft4:completed", app)
            Thread.sleep(forTimeInterval: 1)
            keep("client-tools-draft-\(dark ? "dark" : "light")")
            hears("view6:completed", app)
            keep("client-tools-settings-\(dark ? "dark" : "light")")
            hears("view9:completed", app)
            Thread.sleep(forTimeInterval: 1)
            keep("client-tools-newtask-\(dark ? "dark" : "light")")
            let heard = log(app)
            let view = heard.split(separator: "\n").filter { $0.hasPrefix("view") && $0.contains("completed") }.map(String.init)
            XCTAssertEqual(view.count, 4, heard)
            XCTAssertTrue(view[0].contains(#""kind":"home""#), heard)
            XCTAssertTrue(view[1].contains("Plan the launch") && view[1].contains("launch-agent"), heard)
            XCTAssertTrue(view[2].contains(#""kind":"settings""#), heard)
            XCTAssertTrue(view[3].contains(#""kind":"new_task""#), heard)
            XCTAssertFalse(heard.contains("failed"), heard)
            app.terminate()
        }
    }

    func testAlwaysAllowIsOfferedOnlyForTheirOwnRunsAndTakenBackInSettings() {
        let app = launch("askdraft,page,page,settings")
        XCTAssertTrue(app.buttons["client-tool-allow-once"].waitForExistence(timeout: 30), log(app))
        XCTAssertFalse(app.buttons["client-tool-always-allow"].exists, "an unattended run")
        Thread.sleep(forTimeInterval: 1)
        keep("client-tools-unattended")
        app.buttons["client-tool-dont-allow"].tap()
        let always = app.buttons["client-tool-always-allow"]
        XCTAssertTrue(always.waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 1)
        always.tap()
        // The next one is not asked about, though the page is still open.
        hears("page2:completed", app)
        XCTAssertFalse(app.buttons["client-tool-allow-once"].exists)
        hears("settings3:completed", app)
        Thread.sleep(forTimeInterval: 1)
        let privacy = app.descendants(matching: .any)["settings:privacy-settings"].firstMatch
        for _ in 0..<6 where !privacy.exists || !privacy.isHittable { app.screen.swipeUp() }
        privacy.waitToSettle()
        privacy.tap()
        let row = app.descendants(matching: .any)["settings:agent-actions"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        let page = app.descendants(matching: .any)["settings-toggle:agent-action-open_web_page"].firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1)
        keep("client-tools-allowed")
        page.tap()
        XCTAssertTrue(app.descendants(matching: .any)["settings:agent-actions-empty"].firstMatch.waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1)
        keep("client-tools-none")
    }
}
