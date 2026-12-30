import XCTest

/// The artifacts tasks hold, under a finger (`-screen cluster
/// -serverdocuments -taskartifacts`): each type under its task's bar, a
/// version made while one is open, an open conversation that becomes one,
/// and what is left once the person may no longer read it.
@MainActor
final class TaskArtifactUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
    }

    private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    private func launch(_ more: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments", "-taskartifacts"] + (pad ? ["-shell"] : []) + more
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = (pad ? "ipad-" : "iphone-") + name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier].firstMatch }
    private func saying(_ app: XCUIApplication, _ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words)).firstMatch
    }

    /// The artifact is the screen's own, and nothing in the bar is the catalog's.
    private func theTasksBar(_ app: XCUIApplication, _ name: String) {
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 60), name)
        XCTAssertEqual(title.value as? String, name)
        XCTAssertTrue(any(app, "server-document-more").exists)
        XCTAssertTrue(any(app, "server-document-sidebar").exists)
        for catalog in ["artifact-share", "artifact-copy-link", "artifact-export", "browser-share", "browser-reload"] { XCTAssertFalse(any(app, catalog).exists, catalog) }
    }

    func testEachTypeShowsUnderItsTasksBar() {
        for dark in [false, true] {
            let look = dark ? "dark" : "light", more = dark ? ["-dark"] : []
            for (id, name, shows) in [("arthtml", "Launch countdown", "Version 1"), ("artmarkdown", "Launch brief", "This is the first draft"), ("artgenui", "Q3 at a glance", "Revenue")] {
                let app = launch(["-open", "task-artifact:\(id)"] + more)
                theTasksBar(app, name)
                XCTAssertTrue(saying(app, shows).waitForExistence(timeout: 30), id)
                sleep(2)
                shot("\(id)-\(look)")
                app.terminate()
            }
            for (id, name, element) in [("artimage", "Poster", "artifact-tile-0"), ("artpdf", "Launch one-pager", "browser-web")] {
                let app = launch(["-open", "task-artifact:\(id)"] + more)
                theTasksBar(app, name)
                XCTAssertTrue(any(app, element).waitForExistence(timeout: 30), id)
                sleep(3)
                shot("\(id)-\(look)")
                app.terminate()
            }
        }
    }

    /// Nobody asks for it: the page, the Markdown, the card and the picture are the new version's.
    func testAVersionMadeWhileItIsOpenShowsByItself() {
        for (id, before, after) in [("arthtml", "Version 1", "Version 2"), ("artmarkdown", "This is the first draft", "The agent just changed this"), ("artgenui", "Q3 at a glance", "Q3, final numbers")] {
            let app = launch(["-open", "task-artifact:\(id)", "-newversion", id, "20"])
            XCTAssertTrue(any(app, "task-artifact").waitForExistence(timeout: 60), id)
            XCTAssertTrue(saying(app, before).waitForExistence(timeout: 15), id)
            sleep(1)
            shot("live-\(id)-before")
            XCTAssertTrue(saying(app, after).waitForExistence(timeout: 40), id)
            sleep(1)
            shot("live-\(id)-after")
            app.terminate()
        }
    }

    /// The same screen stays, and Back is the artifact now; beside it where there is room.
    func testAnOpenConversationBecomesOne() {
        let app = launch(["-open", "agentlink:offsite", "-becomes", "artifact", "20"])
        let field = app.textViews["composer"]
        XCTAssertTrue(field.waitForExistence(timeout: 60), "the plain conversation")
        XCTAssertFalse(any(app, "server-document-title").exists)
        sleep(2)
        shot("becomes-before")
        if pad {
            XCTAssertTrue(app.textFields["server-document-title"].waitForExistence(timeout: 40), "the artifact")
            XCTAssertTrue(field.exists, "its conversation beside it")
        } else {
            XCTAssertTrue(any(app, "chat-about-0").waitForExistence(timeout: 40), "the artifact's conversation")
            shot("becomes-after")
            app.navigationBars.buttons["BackButton"].firstMatch.tap()
        }
        XCTAssertEqual(app.textFields["server-document-title"].value as? String, "Offsite")
        XCTAssertTrue(saying(app, "Version 1").waitForExistence(timeout: 20))
        sleep(1)
        shot("becomes-artifact")
    }

    func testLosingTheTaskLeavesNothingOfIt() {
        let app = launch(["-open", "task-artifact:arthtml", "-accessto", "none", "16"])
        XCTAssertTrue(saying(app, "Version 1").waitForExistence(timeout: 60))
        XCTAssertTrue(app.staticTexts["No longer available"].waitForExistence(timeout: 30))
        XCTAssertTrue(any(app, "browser-web").waitForNonExistence(timeout: 5))
        XCTAssertFalse(saying(app, "days to go").exists)
        shot("lost")
    }

    /// Of a type made after this app, or with the flag off: the conversation it is.
    func testAnUnknownTypeAndAFlagOffAreThePlainConversation() {
        for more in [["-open", "task-artifact:artodd"], ["-open", "agentlink:arthtml", "-documentsoff"]] {
            let app = launch(more)
            XCTAssertTrue(any(app, "composer").waitForExistence(timeout: 60), "\(more)")
            sleep(4)
            XCTAssertFalse(any(app, "server-document-title").exists, "\(more)")
            app.terminate()
        }
    }
}
