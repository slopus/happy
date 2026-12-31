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
        // Wide enough there for the artifact and its conversation, side by side.
        XCUIDevice.shared.orientation = pad ? .landscapeLeft : .portrait
        addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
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
            let app = launch(["-open", "task-artifact:\(id)", "-newversion", id, "40"])
            XCTAssertTrue(any(app, "task-artifact").waitForExistence(timeout: 60), id)
            XCTAssertTrue(saying(app, before).waitForExistence(timeout: 30), id)
            shot("live-\(id)-before")
            XCTAssertTrue(saying(app, after).waitForExistence(timeout: 60), id)
            sleep(1)
            shot("live-\(id)-after")
            app.terminate()
        }
    }

    /// The same for a picture and a PDF, whose words nothing reads out: seen in the screenshots.
    func testANewPictureAndANewPDFShowByThemselves() {
        for (id, element) in [("artimage", "artifact-tile-0"), ("artpdf", "browser-web")] {
            let app = launch(["-open", "task-artifact:\(id)", "-newversion", id, "30"])
            XCTAssertTrue(any(app, element).waitForExistence(timeout: 60), id)
            shot("live-\(id)-before")
            sleep(35)
            XCTAssertTrue(any(app, element).exists, id)
            shot("live-\(id)-after")
            app.terminate()
        }
    }

    /// A page that asks to run as an app is under its task's bar as every
    /// other type, nothing over it, its new version too.
    func testAnAppRunsUnderItsTasksBar() {
        let app = launch(["-open", "task-artifact:artapp", "-newversion", "artapp", "40"])
        theTasksBar(app, "Dot Chase")
        XCTAssertTrue(saying(app, "Version 1").waitForExistence(timeout: 30))
        shot("app-before")
        XCTAssertTrue(saying(app, "Version 2").waitForExistence(timeout: 60))
        shot("app-after")
        for over in ["artifact-app", "artifact-app-close", "artifact-app-open"] { XCTAssertFalse(any(app, over).exists, over) }
        XCTAssertGreaterThanOrEqual(app.webViews.firstMatch.frame.minY, app.textFields["server-document-title"].frame.maxY, "below the bar")
        any(app, "server-document-sidebar").tap()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 15), "its conversation in reach")
        shot("app-chat")
    }

    /// The same screen stays, and Back is the artifact now; beside it where there is room.
    func testAnOpenConversationBecomesOne() {
        let app = launch(["-open", "agentlink:offsite", "-becomes", "artifact", "30"])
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
            // An open Duo has the artifact beside it already.
            if !any(app, "server-document-sidebar-panel").exists { app.navigationBars.buttons["BackButton"].firstMatch.tap() }
        }
        XCTAssertEqual(app.textFields["server-document-title"].value as? String, "Offsite")
        XCTAssertTrue(saying(app, "Version 1").waitForExistence(timeout: 20))
        sleep(1)
        shot("becomes-artifact")
    }

    /// A card's button says its words in the task's conversation, once, and
    /// the conversation comes into view; not for someone who may only read.
    func testACardsButtonIsSentToTheTasksConversation() {
        let app = launch(["-open", "task-artifact:artgenui"])
        let button = app.buttons["Break down by plan"].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 60))
        XCTAssertTrue(button.isEnabled)
        shot("message-before")
        button.tap()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 15), "its conversation")
        let sent = any(app, "harness-document-updates")
        let once = expectation(for: NSPredicate(format: "value == '1'"), evaluatedWith: sent)
        wait(for: [once], timeout: 20)
        sleep(2)
        XCTAssertEqual(sent.value as? String, "1")
        XCTAssertTrue(saying(app, "Break down by plan").exists)
        shot("message-after")
        app.terminate()

        let reader = launch(["-open", "task-artifact:artgenui", "-access", "read"])
        let off = reader.buttons["Break down by plan"].firstMatch
        XCTAssertTrue(off.waitForExistence(timeout: 60))
        // A card's disabled button is dimmed with a hint, which no test can read here: pressing it does nothing.
        shot("message-reader")
        off.tap()
        sleep(3)
        XCTAssertEqual(any(reader, "harness-document-updates").value as? String, "0", "nothing is sent")
        XCTAssertTrue(off.exists, "the card stays where it was")
    }

    /// An iPad upright, with home beside the card and no conversation showing.
    func testACardsButtonBringsTheConversationUprightToo() throws {
        try XCTSkipUnless(pad, "an iPad upright")
        XCUIDevice.shared.orientation = .portrait
        let app = launch(["-open", "task-artifact:artgenui"])
        let button = app.buttons["Break down by plan"].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 60))
        XCTAssertFalse(app.textViews["composer"].exists)
        shot("message-upright-before")
        button.tap()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 15), "its conversation")
        sleep(2)
        XCTAssertTrue(composer.isHittable)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(composer.frame))
        XCTAssertEqual(any(app, "harness-document-updates").value as? String, "1", "sent once")
        shot("message-upright-after")
    }

    func testLosingTheTaskLeavesNothingOfIt() {
        let app = launch(["-open", "task-artifact:arthtml", "-accessto", "none", "40"])
        // Not its words: with a page's to look through, one look can take half a minute on an iPad.
        XCTAssertTrue(any(app, "browser-web").waitForExistence(timeout: 30))
        XCTAssertTrue(app.staticTexts["No longer available"].waitForExistence(timeout: 60))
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
