import XCTest

/// Settings › Language rebuilds the screens in the chosen language at once,
/// and System brings the device's back. Screenshots of home, the drawer,
/// Settings, the Language page and a chat in each language go to
/// `HAPPY_PREVIEW_DIR` when it is set (`TEST_RUNNER_HAPPY_PREVIEW_DIR` to
/// xcodebuild).
final class LanguageSwitchUITests: XCTestCase {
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

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }

    /// Settings, the drawer's foot, whatever language names it. The
    /// drawer's row says Settings only in English.
    private func openSettings(_ app: XCUIApplication, _ language: String, shot: Bool = false) {
        guard app.hasDrawer else {
            app.openSettingsPlace()
            return XCTAssertTrue(app.settingsPage.waitForExistence(timeout: 5))
        }
        app.buttons["drawer-menu"].firstMatch.tap()
        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:space:'"))
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))
        let settings = rows.allElementsBoundByIndex.max { $0.frame.minY < $1.frame.minY }!
        XCTAssertEqual(any(app, "row:space:Settings").exists, language == "en", "the drawer's Settings in \(language)")
        if shot {
            sleep(1)
            keep("\(language)-drawer")
        }
        settings.tap()
        XCTAssertTrue(app.settingsPage.waitForExistence(timeout: 5))
    }

    /// Opens Settings › Language from home.
    private func openLanguage(_ app: XCUIApplication, _ language: String, shot: Bool = false) {
        openSettings(app, language, shot: shot)
        if shot {
            sleep(1)
            keep("\(language)-settings")
        }
        let row = any(app, "settings:language")
        for _ in 0..<6 where !row.isHittable { app.screen.swipeUp() }
        row.tap()
        XCTAssertTrue(any(app, "settings:app-language:auto").waitForExistence(timeout: 5))
    }

    /// Chooses `code` on the Language page, which builds the screens again
    /// from home.
    private func choose(_ code: String, in app: XCUIApplication, from language: String) {
        openLanguage(app, language)
        any(app, "settings:app-language:\(code)").tap()
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.settingsPage.exists, "still on Settings after choosing \(code)")
    }

    /// Home, the drawer, Settings, the Language page and a chat, in the
    /// language the screens speak now.
    private func tour(_ app: XCUIApplication, _ language: String) {
        sleep(1)
        keep("\(language)-home")
        openLanguage(app, language, shot: true)
        sleep(1)
        keep("\(language)-language")
        // Back to Settings, home from the drawer (an iPad has it in view), then into a chat.
        app.barButton.tap()
        sleep(1)
        if app.hasDrawer {
            app.buttons["drawer-menu"].firstMatch.tap()
            let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:space:'"))
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))
            rows.allElementsBoundByIndex.min { $0.frame.minY < $1.frame.minY }!.tap()
        }
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 5))
        // The seeded chats' titles are theirs, in every language.
        let chat = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Opening a chat'")).firstMatch
        XCTAssertTrue(chat.waitForExistence(timeout: 5))
        chat.tap()
        sleep(2)
        keep("\(language)-chat")
        // Its title opens what the chat is: ages, counts and states.
        let title = any(app, "chat-title")
        if title.waitForExistence(timeout: 3) {
            title.tap()
            sleep(2)
            keep("\(language)-chat-title")
        }
        for _ in 0..<3 where !app.buttons["account-switcher"].exists {
            app.barButton.tap()
            sleep(1)
        }
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 5))
    }

    func testChoosingLanguagesRebuildsTheScreens() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "home", "-sessionCount", "4", "-archiveCount", "3"]
        app.launch()
        XCTAssertTrue(app.buttons["account-switcher"].waitForExistence(timeout: 20))
        tour(app, "en")
        var shown = "en"
        // `HAPPY_LANGUAGES` (comma-separated) tours others.
        let languages = ProcessInfo.processInfo.environment["HAPPY_LANGUAGES"]?.split(separator: ",").map(String.init) ?? ["ru", "ja", "pl"]
        for code in languages {
            choose(code, in: app, from: shown)
            shown = code
            tour(app, code)
        }
        choose("auto", in: app, from: shown)
        sleep(1)
        keep("system-home")
        openSettings(app, "en")
    }
}
