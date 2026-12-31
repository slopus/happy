import XCTest

/// A server's documents and todo lists under a finger (`-screen cluster
/// -serverdocuments`): compose's list makes one, whose title is typed
/// at once; a list's agent chat opens over it; and
/// what someone wrote as their access went is handed back to them.
@MainActor
final class ServerDocumentUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
    }

    private func launch(_ more: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments"] + more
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

    func testComposeMakesADocumentAndItsTitleIsTypedAtOnce() {
        let app = launch()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS 'Launch plan'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 60), "its row in the sidebar")
        let compose = any(app, "compose")
        XCTAssertTrue(compose.waitForExistence(timeout: 10))
        compose.tap()
        let make = any(app, "new-tab-document")
        XCTAssertTrue(make.waitForExistence(timeout: 10), "compose's list")
        XCTAssertTrue(any(app, "new-tab-todoList").exists)
        shot("compose-menu")
        make.tap()
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 20))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "the title is being typed")
        app.typeText("Offsite ideas\n")
        XCTAssertEqual(title.value as? String, "Offsite ideas", "its name now")
        XCTAssertTrue(any(app, "server-document-sidebar").waitForExistence(timeout: 10), "the bar is back")
        shot("document-named")
    }

    private func openList(_ app: XCUIApplication) {
        let compose = any(app, "compose")
        XCTAssertTrue(compose.waitForExistence(timeout: 60))
        sleep(2)
        compose.tap()
        XCTAssertTrue(any(app, "new-tab-thread").waitForExistence(timeout: 10), "compose's list")
        sleep(1)
    }

    /// Two taps make one, and Back from it is home, not the list.
    func testADoubleTapMakesOneAndBackIsHome() {
        let app = launch()
        openList(app)
        let ids = ["thread", "channel", "dm", "document", "todoList", "go-spaces"]
        let tops = ids.map { any(app, "new-tab-" + $0).frame.minY }
        XCTAssertEqual(tops, tops.sorted(), "in order")
        any(app, "new-tab-todoList").doubleTap()
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 20))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20))
        app.typeText("Groceries\n")
        sleep(1)
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(any(app, "compose").waitForExistence(timeout: 10), "home")
        XCTAssertFalse(any(app, "new-tab-thread").exists, "not the list")
        func rows(_ name: String) -> Int { app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS %@", name)).count }
        XCTAssertEqual(rows("Untitled list"), 0, "a second one was made")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS 'Groceries'")).firstMatch.waitForExistence(timeout: 10), "its row")
    }

    /// It says so and stays on the list, which makes it when asked again.
    func testOneThatCannotBeMadeStaysOnTheList() {
        let app = launch(["-createfails"])
        openList(app)
        any(app, "new-tab-document").tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 20), "it says so")
        XCTAssertTrue(alert.label.contains("create"), alert.label)
        alert.buttons.firstMatch.tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 10))
        XCTAssertTrue(any(app, "new-tab-document").isHittable, "still the list")
        any(app, "new-tab-document").tap()
        XCTAssertTrue(app.textFields["server-document-title"].waitForExistence(timeout: 20))
    }

    private func back(_ app: XCUIApplication) { app.navigationBars.buttons["BackButton"].firstMatch.tap() }

    /// The conversation is beside the content where there is room for both,
    /// on an iPad, and a screen over it on a phone.
    private func isBeside(_ app: XCUIApplication) -> Bool { any(app, "server-document-sidebar-panel").exists }

    /// Away from the conversation, back to the content alone: the icon that
    /// opened it closes it beside the content, Back leaves its screen.
    private func closeChat(_ app: XCUIApplication) {
        if isBeside(app) { any(app, "server-document-sidebar").tap() } else { back(app) }
    }

    private func edgeSwipe(_ app: XCUIApplication) {
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
    }

    /// On a phone it is a screen of its own over the content: Back and the
    /// edge's swipe go back to it. On an iPad it is beside the content, and
    /// its icon closes it. Either way what was being written is there the
    /// next time.
    func testTheAgentsChatIsAScreenOverTheListOrBesideIt() {
        let app = launch(["-open", "todolist:listlaunch"])
        let icon = any(app, "server-document-sidebar")
        XCTAssertTrue(icon.waitForExistence(timeout: 60))
        icon.tap()
        XCTAssertTrue(any(app, "chat-about-0").waitForExistence(timeout: 20), "what to ask first")
        let first = any(app, "todo:t0" + String(repeating: "x", count: 22))
        let beside = UIDevice.current.userInterfaceIdiom == .pad
        XCTAssertEqual(isBeside(app), beside)
        if beside {
            XCTAssertTrue(first.isHittable, "the list is still there")
        } else {
            XCTAssertTrue(first.waitForNonExistence(timeout: 5), "the whole screen")
        }
        shot("chat-screen")
        app.textViews["composer"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.typeText("Half a thought")
        closeChat(app)
        XCTAssertTrue(app.textViews["composer"].waitForNonExistence(timeout: 10), "its conversation is closed")
        XCTAssertTrue(first.waitForExistence(timeout: 10), "the list")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
        icon.tap()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10))
        let kept = expectation(for: NSPredicate(format: "value == 'Half a thought'"), evaluatedWith: app.textViews["composer"])
        wait(for: [kept], timeout: 10)
        if beside { closeChat(app) } else { edgeSwipe(app) }
        XCTAssertTrue(app.textViews["composer"].waitForNonExistence(timeout: 10), "closed again")
        XCTAssertTrue(first.waitForExistence(timeout: 10), "the list, by the swipe")
        XCTAssertTrue(first.isHittable)
        first.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 43, dy: 0)).tap()
        XCTAssertTrue(first.waitForNonExistence(timeout: 10), "ticked by a finger")
        shot("list-ticked")
    }

    /// The content is where it was scrolled to.
    func testADocumentKeepsItsPlaceUnderTheChat() {
        let app = launch(["-open", "document:docplan", "-long"])
        let page = any(app, "document.text")
        XCTAssertTrue(page.waitForExistence(timeout: 60))
        sleep(2)
        app.swipeUp()
        app.swipeUp()
        sleep(5)
        let before = XCUIScreen.main.screenshot()
        shot("scrolled-before")
        any(app, "server-document-sidebar").tap()
        XCTAssertTrue(any(app, "chat-about-0").waitForExistence(timeout: 20))
        closeChat(app)
        XCTAssertTrue(app.textViews["composer"].waitForNonExistence(timeout: 10))
        XCTAssertTrue(any(app, "server-document-sidebar").waitForExistence(timeout: 10))
        sleep(2)
        shot("scrolled-after")
        XCTAssertTrue(Self.same(before, XCUIScreen.main.screenshot()), "the same lines in the same place")
    }

    /// The middle of the screen, clear of the bar and the clock, pixel for pixel.
    private static func same(_ one: XCUIScreenshot, _ other: XCUIScreenshot) -> Bool {
        func middle(_ shot: XCUIScreenshot) -> Data? {
            guard let image = shot.image.cgImage else { return nil }
            let box = CGRect(x: 0, y: Double(image.height) * 0.3, width: Double(image.width) * 0.9, height: Double(image.height) * 0.5)
            return image.cropping(to: box).flatMap { UIImage(cgImage: $0).pngData() }
        }
        return middle(one) != nil && middle(one) == middle(other)
    }

    /// Opened by its agent alone, as from a notification, it is the
    /// document, never a conversation of its own, which is behind the icon.
    func testALinkToTheAgentOpensTheDocumentWithItsConversationBehindTheIcon() {
        let app = launch(["-open", "agentlink:docplan", "-chatted"])
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 60))
        XCTAssertEqual(title.value as? String, "Launch plan")
        sleep(2)
        XCTAssertFalse(any(app, "composer").exists, "opened without its conversation")
        shot("agent-link")
        any(app, "server-document-sidebar").tap()
        XCTAssertTrue(any(app, "composer").waitForExistence(timeout: 20), "its conversation")
    }

    /// A document someone may no longer read leaves the screen, whatever
    /// was being typed in it.
    func testLosingADocumentBeingTypedInTakesItAway() {
        let app = launch(["-open", "document:docplan", "-accessto", "none", "14"])
        let page = any(app, "document.text")
        XCTAssertTrue(page.waitForExistence(timeout: 60))
        sleep(2)
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.3)).tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        shot("document-before-lost")
        XCTAssertTrue(app.staticTexts["No longer available"].waitForExistence(timeout: 30))
        XCTAssertTrue(page.waitForNonExistence(timeout: 5), "its words are gone")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
        shot("document-lost")
    }

    /// Someone who may only read has the same conversation, and keeps it
    /// when that is all they are left with.
    func testAViewersChatStaysOpenAsEditingGoes() {
        let app = launch(["-open", "todolist:listlaunch", "-panel", "chat", "-accessto", "read", "8"])
        XCTAssertTrue(any(app, "chat-about-0").waitForExistence(timeout: 60))
        let asks = app.staticTexts["Ask anything about this list."]
        XCTAssertTrue(asks.waitForExistence(timeout: 30), "what a reader may ask")
        shot("viewer-chat")
        closeChat(app)
        XCTAssertTrue(any(app, "server-document-note").waitForExistence(timeout: 10))
        XCTAssertEqual(any(app, "server-document-note").label, "View only")
    }

    func testLosingItClosesTheChatToo() {
        let app = launch(["-open", "todolist:listlaunch", "-panel", "chat", "-accessto", "none", "8"])
        XCTAssertTrue(any(app, "chat-about-0").waitForExistence(timeout: 60))
        XCTAssertTrue(app.staticTexts["No longer available"].waitForExistence(timeout: 30))
        XCTAssertTrue(any(app, "composer").waitForNonExistence(timeout: 10))
        shot("lost-with-chat")
    }

    func testATodoRefusedIsHandedBack() {
        let app = launch(["-open", "todolist:listlaunch", "-panel", "refused"])
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 60), "it says the todo was not saved")
        shot("not-saved")
        alert.buttons.element(boundBy: 1).tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 10))
        let left = NSPredicate(format: "label CONTAINS 'Order the cake'")
        XCTAssertFalse(app.descendants(matching: .any).matching(left).firstMatch.exists, "the server's list stands")
        XCTAssertTrue(any(app, "server-document-note").waitForExistence(timeout: 5), "view only")
        shot("not-saved-after")
    }

    /// Its first line would be a change, which the server refuses a reader.
    func testAReaderOpensAnEmptyDocumentInPeace() {
        let app = launch(["-open", "document:docempty", "-access", "read"])
        XCTAssertTrue(any(app, "server-document-note").waitForExistence(timeout: 60))
        XCTAssertFalse(app.alerts.firstMatch.waitForExistence(timeout: 8), "nothing was written, so nothing was refused")
        XCTAssertEqual(any(app, "server-document-note").label, "View only")
    }

    // MARK: Opening is no change

    private func updates(_ app: XCUIApplication) -> String? { any(app, "harness-document-updates").value as? String }

    /// Opened, a caret put in it, and closed: nothing is sent. What is
    /// typed then is there once.
    func testOpeningFocusingAndClosingOneSendsNothing() {
        for id in ["docempty", "docplan", "docbare"] {
            let app = launch(["-open", "document:" + id])
            let page = any(app, "document.text")
            XCTAssertTrue(page.waitForExistence(timeout: 60), id)
            sleep(2)
            page.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.3)).tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "\(id): being typed in")
            sleep(3)
            XCTAssertEqual(updates(app), "0", "\(id): open, with a caret in it")
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(any(app, "compose").waitForExistence(timeout: 20), "home")
            sleep(3)
            XCTAssertEqual(updates(app), "0", "\(id): closed again")
            shot("opened-\(id)")
            app.terminate()
        }
    }

    // MARK: Named, or made one, while it is open

    /// The server's name comes into a title field that has the keyboard and
    /// is empty: the keyboard stays, and leaving the field saves nothing.
    func testANameArrivesWhileTheEmptyTitleHasTheKeyboard() {
        let app = launch(["-named", "10"])
        openList(app)
        any(app, "new-tab-document").tap()
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 20))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20))
        let named = expectation(for: NSPredicate(format: "value == 'Ideas for the offsite'"), evaluatedWith: title)
        wait(for: [named], timeout: 30)
        XCTAssertTrue(app.keyboards.firstMatch.exists, "still typing")
        shot("named-while-typing")
    }

    func testATitleBeingTypedWinsOverTheNameThatArrives() {
        let app = launch(["-named", "12"])
        openList(app)
        any(app, "new-tab-document").tap()
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 20))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20))
        app.typeText("Mine")
        sleep(14)
        XCTAssertEqual(title.value as? String, "Mine")
        app.typeText("\n")
        sleep(2)
        XCTAssertEqual(title.value as? String, "Mine")
    }

    /// A plain conversation, with a message half written, becomes a
    /// document: the same screen stays, keyboard and caret included, and
    /// Back is the document now.
    func testAnOpenConversationBecomesADocumentAndKeepsTheMessage() {
        let app = launch(["-open", "agentlink:offsite", "-becomes", "document", "20"])
        let field = app.textViews["composer"]
        XCTAssertTrue(field.waitForExistence(timeout: 60), "the plain conversation")
        XCTAssertFalse(any(app, "server-document-title").exists)
        sleep(2)
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.typeText("Half a thought")
        shot("becomes-before")
        XCTAssertTrue(any(app, "chat-about-0").waitForExistence(timeout: 40), "the document's conversation")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "still typing")
        app.typeText(" more")
        XCTAssertEqual(field.value as? String, "Half a thought more")
        shot("becomes-after")
        closeChat(app)
        let title = app.textFields["server-document-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 10), "the document")
        XCTAssertEqual(title.value as? String, "Offsite")
        shot("becomes-back")
        back(app)
        XCTAssertTrue(any(app, "compose").waitForExistence(timeout: 10), "home, with no conversation between")
    }

    /// One of a kind made after this app, or on a server with the flag
    /// off, is the plain conversation it is.
    func testAnUnknownKindAndAFlagOffAreThePlainConversation() {
        for more in [["-open", "agentlink:offsite", "-becomes", "whiteboard", "5"], ["-open", "agentlink:docplan", "-documentsoff"]] {
            let app = launch(more)
            XCTAssertTrue(any(app, "composer").waitForExistence(timeout: 60), "\(more)")
            sleep(8)
            XCTAssertTrue(any(app, "composer").exists, "\(more)")
            XCTAssertFalse(any(app, "server-document-title").exists, "\(more)")
            app.terminate()
        }
    }

    // MARK: Beside a vault

    private func row(_ app: XCUIApplication, _ name: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS %@", name)).firstMatch
    }

    private func labelled(_ app: XCUIApplication, _ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words)).firstMatch
    }

    private func openVault(_ app: XCUIApplication) {
        let vault = row(app, "Launch files")
        XCTAssertTrue(vault.waitForExistence(timeout: 60), "its row in the sidebar")
        sleep(1)
        vault.tap()
        XCTAssertTrue(any(app, "vault-list").waitForExistence(timeout: 20), "the vault")
        XCTAssertTrue(labelled(app, "Announcement").waitForExistence(timeout: 20), "its files")
    }

    func testAVaultAndItsFilesOpenBesideTheDocuments() {
        let app = launch(["-withvault"])
        openVault(app)
        shot("vault")
        labelled(app, "Timeline").tap()
        XCTAssertTrue(any(app, "vault-preview-text").waitForExistence(timeout: 20), "its lines")
        sleep(1)
        shot("vault-text")
        back(app)
        XCTAssertTrue(labelled(app, "Announcement").waitForExistence(timeout: 10))
        sleep(1)
        labelled(app, "Announcement").tap()
        XCTAssertTrue(labelled(app, "Documents and todo lists are here").waitForExistence(timeout: 20), "Markdown, read")
        shot("vault-markdown")
        back(app)
        back(app)
        let document = row(app, "Launch plan")
        XCTAssertTrue(document.waitForExistence(timeout: 10), "home")
        sleep(1)
        document.tap()
        XCTAssertTrue(any(app, "document.text").waitForExistence(timeout: 20), "a document from the same sidebar")
    }

    /// Its files go from the screen and it from the sidebar; the documents stay.
    func testLosingAnOpenVaultTakesItAwayAndLeavesTheDocuments() {
        let app = launch(["-withvault", "-loses", "vault", "launchfiles/items", "5"])
        openVault(app)
        XCTAssertTrue(labelled(app, "Announcement").waitForNonExistence(timeout: 30), "its files are gone")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'This folder isn’t here'")).firstMatch.waitForExistence(timeout: 5), "it says so")
        shot("vault-lost")
        back(app)
        XCTAssertTrue(row(app, "Launch plan").waitForExistence(timeout: 10))
        XCTAssertTrue(row(app, "Launch files").waitForNonExistence(timeout: 10), "off the sidebar")
        sleep(1)
        row(app, "Launch plan").tap()
        XCTAssertTrue(any(app, "document.text").waitForExistence(timeout: 20), "a document still opens")
        shot("vault-lost-document-open")
    }

    func testLosingTheVaultOfAnOpenFileTakesItsWordsAway() {
        for name in ["Timeline", "Announcement"] {
            let app = launch(["-withvault", "-loses", "vault", "/content", "6"])
            openVault(app)
            labelled(app, name).tap()
            // The lines say nothing to accessibility: they are there, or not.
            let words = name == "Timeline" ? any(app, "vault-preview-text") : labelled(app, "Documents and todo lists are here")
            XCTAssertTrue(words.waitForExistence(timeout: 20), name)
            XCTAssertTrue(words.waitForNonExistence(timeout: 30), "\(name): its words are gone")
            XCTAssertTrue(app.staticTexts["This item isn’t in the vault anymore."].waitForExistence(timeout: 5), name)
            shot("vault-file-lost-\(name)")
            app.terminate()
        }
    }

    /// Each is lost alone: the open one stays as it is.
    func testLosingOneLeavesTheOtherOpen() {
        var app = launch(["-withvault", "-open", "document:docplan", "-loses", "vault", "docplan/state", "3"])
        let page = any(app, "document.text")
        XCTAssertTrue(page.waitForExistence(timeout: 60))
        sleep(8)
        XCTAssertTrue(page.exists, "the document stays")
        XCTAssertFalse(app.staticTexts["No longer available"].exists)
        back(app)
        XCTAssertTrue(row(app, "Launch plan").waitForExistence(timeout: 10))
        XCTAssertFalse(row(app, "Launch files").exists, "the vault was lost")
        app.terminate()

        app = launch(["-withvault", "-loses", "docplan", "/content", "3"])
        openVault(app)
        labelled(app, "Timeline").tap()
        XCTAssertTrue(any(app, "vault-preview-text").waitForExistence(timeout: 20))
        sleep(8)
        XCTAssertTrue(any(app, "vault-preview-text").exists, "the file stays")
        back(app)
        back(app)
        XCTAssertTrue(row(app, "Launch files").waitForExistence(timeout: 10))
        XCTAssertFalse(row(app, "Launch plan").exists, "the document was lost")
    }

    func testSearchShowsDocumentsListsAndTheVaultWithItsFiles() {
        let app = launch(["-withvault", "-find", "launch"])
        for name in ["Launch plan", "Launch checklist", "Launch files", "Timeline"] { XCTAssertTrue(labelled(app, name).waitForExistence(timeout: 30), name) }
        shot("search-both")
        labelled(app, "Timeline").tap()
        XCTAssertTrue(any(app, "vault-preview-text").waitForExistence(timeout: 20), "the file it found")
    }
}
