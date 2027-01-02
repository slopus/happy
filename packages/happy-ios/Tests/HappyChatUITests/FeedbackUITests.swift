import XCTest

/// Feedback in the whole app: every place it opens from, a send that fails
/// and one that gets through, and the words at their longest and largest.
/// Nothing leaves the harness (`FeedbackHarness`): it answers by
/// `-feedback`, or with `HAPPY_FEEDBACK_STUB` set to a stub's origin on
/// this Mac the app sends there, which should refuse its first report. With
/// `HAPPY_PREVIEW_DIR` set, it writes the screens.
@MainActor
final class FeedbackUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private let pad = UIDevice.current.userInterfaceIdiom == .pad
    private var device: String { pad ? "ipad" : "iphone" }

    private func keep(_ name: String) {
        Thread.sleep(forTimeInterval: 0.9)
        let screenshot = XCUIScreen.lit.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(device)-\(name).png"))
        }
    }

    private func launch(_ screen: [String], _ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        let stub = ProcessInfo.processInfo.environment["HAPPY_FEEDBACK_STUB"]
        app.launchArguments = ["-screen"] + screen + (stub.map { ["-HappyCloudAPI", $0] } ?? ["-feedback", "refused,sent"]) + extra
        app.launch()
        return app
    }

    /// Happy Cloud's "acme", Chief of Staff's chat open.
    private let cloud = ["cluster", "-botkinds", "-shell", "-online", "-open", "chat"]

    private func any(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    private func tap(_ element: XCUIElement, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
        guard element.waitForExistence(timeout: 20) else { keep("missing"); return XCTFail("no \(what)", file: file, line: line) }
        element.tap()
    }

    /// The sheet, and that what it says goes along has every one of `parts`.
    private func sheet(_ app: XCUIApplication, says parts: [String], not: [String] = [], file: StaticString = #filePath, line: UInt = #line) {
        let note = any(app, "feedback-note")
        guard note.waitForExistence(timeout: 10) else { keep("missing"); return XCTFail("no sheet", file: file, line: line) }
        for part in parts { XCTAssertTrue(note.label.contains(part), "\(part) in \(note.label)", file: file, line: line) }
        for part in not { XCTAssertFalse(note.label.contains(part), "\(part) in \(note.label)", file: file, line: line) }
    }

    private func close(_ app: XCUIApplication) {
        tap(any(app, "feedback-close"), "close")
        XCTAssertTrue(any(app, "feedback-note").waitForNonExistence(timeout: 10))
    }

    private func scroll(to element: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<12 where !(element.exists && element.isHittable) { app.swipeUp() }
    }

    private func openSheet(_ app: XCUIApplication) {
        if pad {
            tap(app.navigationBars.buttons["feedback-button"].firstMatch, "the chat's megaphone")
        } else {
            // The chat's own page, unless it is open already.
            let row = any(app, "settings:send-feedback")
            if !row.exists { tap(any(app, "chat-capsule"), "the chat's title") }
            XCTAssertTrue(row.waitForExistence(timeout: 10))
            scroll(to: row, in: app)
            row.tap()
        }
    }

    // MARK: Where it opens

    func testItOpensFromTheChatTheFootAndSettingsOnHappyCloud() {
        let app = launch(cloud)
        if pad {
            XCTAssertTrue(app.navigationBars.buttons["feedback-button"].firstMatch.waitForExistence(timeout: 20))
            keep("entry-chat-header")
        } else {
            tap(any(app, "chat-capsule"), "the chat's title")
            let row = any(app, "settings:send-feedback")
            XCTAssertTrue(row.waitForExistence(timeout: 10))
            scroll(to: row, in: app)
            keep("entry-chat-page")
        }
        openSheet(app)
        sheet(app, says: ["0.4.87", "acme", "chat"])
        close(app)
        if pad {
            // The sidebar's, beside Settings'.
            let buttons = app.buttons.matching(identifier: "feedback-button").allElementsBoundByIndex
            guard let foot = buttons.max(by: { $0.frame.maxY < $1.frame.maxY }) else { return XCTFail("no megaphone in the sidebar") }
            XCTAssertGreaterThan(foot.frame.minY, app.frame.midY)
            foot.tap()
            sheet(app, says: ["acme"])
            close(app)
            tap(app.buttons["settings"].firstMatch, "Settings")
        } else {
            for _ in 0..<2 where !app.buttons["drawer-menu"].exists {
                app.navigationBars.buttons.element(boundBy: 0).tap()
                Thread.sleep(forTimeInterval: 1)
            }
            tap(app.buttons["drawer-menu"].firstMatch, "the drawer")
            Thread.sleep(forTimeInterval: 1)
            keep("entry-drawer")
            tap(any(app, "row:space:Send feedback"), "Send feedback")
            sheet(app, says: ["0.4.87"], not: ["acme"])
            close(app)
            tap(app.buttons["drawer-menu"].firstMatch, "the drawer")
            tap(any(app, "row:space:Settings"), "Settings")
        }
        let row = any(app, "settings:send-feedback")
        XCTAssertTrue(any(app, "settings:appearance").waitForExistence(timeout: 10))
        scroll(to: row, in: app)
        keep("entry-settings")
        Thread.sleep(forTimeInterval: 2)
        row.tap()
        sheet(app, says: ["0.4.87", "acme"])
    }

    /// A channel and a direct message: the iPad's header, the page their
    /// title opens on a phone, and on an iPad too. Each sends, so a stub
    /// sees the link.
    func testItOpensFromAChannelAndADirectMessage() {
        for (id, name) in [("general", "channel"), ("trio", "direct-message")] {
            let app = launch(["cluster", "-messaging", "-replies", "-shell", "-online", "-open", "channel:\(id)"])
            XCTAssertTrue(any(app, "channel").waitForExistence(timeout: 30))
            if pad {
                let button = app.navigationBars.buttons["feedback-button"].firstMatch
                XCTAssertTrue(button.waitForExistence(timeout: 20))
                let share = app.navigationBars.buttons["channel-share"].firstMatch
                XCTAssertTrue(share.exists)
                XCTAssertLessThan(button.frame.maxX, share.frame.midX, "leftmost")
                keep("entry-\(name)-header")
                button.tap()
                sheet(app, says: ["0.4.87", "acme", "chat"])
                close(app)
            } else {
                XCTAssertFalse(app.navigationBars.buttons["feedback-button"].exists)
            }
            tap(any(app, "chat-capsule"), "the \(name)'s title")
            let row = any(app, "settings:send-feedback")
            XCTAssertTrue(row.waitForExistence(timeout: 10))
            scroll(to: row, in: app)
            keep("entry-\(name)-page")
            Thread.sleep(forTimeInterval: 2)
            row.tap()
            sheet(app, says: ["0.4.87", "acme", "chat"])
            app.typeText("From the \(name)")
            any(app, "feedback-send").tap()
            XCTAssertTrue(any(app, "feedback-problem").waitForExistence(timeout: 20))
            app.terminate()
        }
    }

    func testItOpensOnAHappyCLIAccount() {
        let app = launch(["split"])
        if pad {
            tap(app.buttons["feedback-button"].firstMatch, "the sidebar's megaphone")
        } else {
            tap(app.buttons["drawer-menu"].firstMatch, "the drawer")
            Thread.sleep(forTimeInterval: 1)
            keep("entry-drawer-happy-cli")
            tap(any(app, "row:space:Send feedback"), "Send feedback")
        }
        sheet(app, says: ["Happy"], not: ["Agent"])
        keep("form-happy-cli")
        close(app)
        // A session, and its info on a phone: no link opens one, so it says the same.
        tap(app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Opening a chat")).firstMatch, "a session")
        if pad {
            tap(app.navigationBars.buttons["feedback-button"].firstMatch, "the session's megaphone")
        } else {
            tap(any(app, "chat-title"), "the session's title")
            let row = any(app, "settings:send-feedback")
            XCTAssertTrue(row.waitForExistence(timeout: 10))
            scroll(to: row, in: app)
            Thread.sleep(forTimeInterval: 2)
            row.tap()
        }
        sheet(app, says: ["Happy"], not: ["Agent", "link"])
        keep("form-happy-cli-session")
    }

    func testItOpensOnAPairedComputer() {
        let app = launch(["split", "-agent", "-open", "ipad-agent"])
        openSheet(app)
        sheet(app, says: ["Happy", "chat"], not: ["Happy Cloud"])
        keep("form-paired-computer")
    }

    func testItOpensBeforeSigningIn() {
        let app = launch(["cluster", "-waitlistOnly"])
        tap(app.buttons["intro-more"].firstMatch, "the first screen's menu")
        let item = app.buttons["Send feedback"].firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 10))
        keep("entry-signed-out")
        item.tap()
        sheet(app, says: ["Happy"], not: ["Agent"])
        keep("form-signed-out")
    }

    // MARK: Sending

    func testItFailsKeepsTheWordsAndIsThankedFor() {
        for dark in [false, true] {
            let look = dark ? "dark" : "light"
            let app = launch(cloud, dark ? ["-dark"] : [])
            openSheet(app)
            sheet(app, says: ["acme"])
            XCTAssertFalse(any(app, "feedback-send").isEnabled)
            keep("form-empty-\(look)")
            // Focused on open.
            app.typeText("The sidebar jumps when I open a chat.")
            close(app)
            openSheet(app)
            let text = app.textViews["feedback-text"]
            XCTAssertTrue(text.waitForExistence(timeout: 10))
            XCTAssertEqual(text.value as? String, "The sidebar jumps when I open a chat.", "closing keeps the draft")
            keep("form-written-\(look)")
            any(app, "feedback-send").tap()
            XCTAssertTrue(any(app, "feedback-problem").waitForExistence(timeout: 20))
            XCTAssertEqual(text.value as? String, "The sidebar jumps when I open a chat.")
            keep("form-failed-\(look)")
            any(app, "feedback-send").tap()
            XCTAssertTrue(any(app, "feedback-thanks").waitForExistence(timeout: 20))
            keep("thanks-\(look)")
            Thread.sleep(forTimeInterval: 3)
            keep("thanks-\(look)-held")
            any(app, "feedback-another").tap()
            XCTAssertTrue(text.waitForExistence(timeout: 10))
            app.terminate()
        }
    }

    /// With a stub alone, where the app's own draft is kept.
    func testTheWordsOutliveTheApp() throws {
        try XCTSkipIf(ProcessInfo.processInfo.environment["HAPPY_FEEDBACK_STUB"] == nil, "needs a stub")
        var app = launch(cloud)
        openSheet(app)
        sheet(app, says: ["acme"])
        app.typeText("Kept over a quit")
        any(app, "feedback-send").tap()
        XCTAssertTrue(any(app, "feedback-problem").waitForExistence(timeout: 20))
        app.terminate()
        app = launch(cloud, ["-feedbackDraftKept"])
        openSheet(app)
        let text = app.textViews["feedback-text"]
        XCTAssertTrue(text.waitForExistence(timeout: 10))
        XCTAssertEqual(text.value as? String, "Kept over a quit")
        any(app, "feedback-send").tap()
        XCTAssertTrue(any(app, "feedback-thanks").waitForExistence(timeout: 20))
    }

    // MARK: Long and large

    func testLongWordsAndTheLargestTextStayWhole() {
        for (name, extra) in [
            ("german", ["-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]),
            ("russian", ["-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU"]),
            ("largest-text", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]),
        ] {
            let app = launch(cloud, extra)
            openSheet(app)
            sheet(app, says: ["acme"])
            app.typeText("abc")
            keep("\(name)-form")
            let send = any(app, "feedback-send")
            if !send.isHittable { app.scrollViews.firstMatch.swipeUp() }
            send.tap()
            let problem = any(app, "feedback-problem")
            XCTAssertTrue(problem.waitForExistence(timeout: 20))
            XCTAssertFalse(problem.frame.intersects(send.frame))
            keep("\(name)-failed")
            app.terminate()
        }
    }
}
