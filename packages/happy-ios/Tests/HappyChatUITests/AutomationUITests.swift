import XCTest

/// An automation as a person uses it, over the cluster harness's automata:
/// from its row on the Automations page to its reduced chat, its canvas
/// under real fingers, and a form answered there. With `HAPPY_PREVIEW_DIR`
/// set, it writes the screens.
final class AutomationUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.lit.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private func launch(_ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-automata", "-open", "automaton"] + extra
        app.launch()
        return app
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    /// What only the full chat has.
    private func assertReduced(_ app: XCUIApplication, line: UInt = #line) {
        for word in ["Opus 5", "Medium", "Stop"] {
            XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", word)).firstMatch.exists, "\(word) in an automation's chat", line: line)
        }
        for words in ["Checking the release skill", "git fetch", "Completed in"] {
            XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label CONTAINS %@", words)).firstMatch.exists, "\(words) in an automation's chat", line: line)
        }
    }

    func testFromThePageToTheChatTheCanvasAndItsForm() {
        let app = launch(["-list"])
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Release Captain'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        sleep(1)
        keep("ios-automations-page")
        row.tap()
        let toggle = element(app, "automaton-toggle")
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        XCTAssertTrue(element(app, "automaton-share").exists)
        sleep(2)
        assertReduced(app)
        keep("ios-automation-chat")
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).press(forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85)))
        sleep(2)
        keep("ios-automation-chat-replies")

        toggle.tap()
        let canvas = element(app, "automaton-canvas")
        XCTAssertTrue(canvas.waitForExistence(timeout: 5))
        sleep(2)
        keep("ios-automation-canvas-form")
        let ship = element(app, "automaton-widget:ship")
        XCTAssertTrue(ship.exists)
        // The form, by touch: an option, its foot, its button.
        let option = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Production at 10%'")).allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(option)
        option?.tap()
        let middle = ship.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85))
        middle.press(forDuration: 0.05, thenDragTo: ship.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.05)))
        sleep(2)
        keep("ios-automation-canvas-form-filled")
        let submit = app.buttons.matching(identifier: "Ship it").allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(submit)
        submit?.tap()
        XCTAssertTrue(element(app, "automaton-widget-dismiss").waitForExistence(timeout: 8), "answered, so it may be dismissed")
        sleep(1)
        keep("ios-automation-canvas-form-answered")

        // Panned, pinched, everything fitted, and back to the card.
        let before = ship.frame
        let open = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.85))
        open.press(forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.7)))
        sleep(1)
        XCTAssertLessThan(ship.frame.minY, before.minY - 40, "a finger pans")
        let width = ship.frame.width
        // On its card: over the whole canvas XCTest puts a finger down at its
        // edge, which is the bar's on an iPad or an open Duo.
        ship.pinch(withScale: 0.6, velocity: -1)
        sleep(1)
        XCTAssertLessThan(ship.frame.width, width * 0.9, "two fingers zoom")
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.9)).doubleTap()
        sleep(2)
        keep("ios-automation-canvas-fitted")
        for id in ["plan", "ship", "health", "build", "notes", "act"] {
            XCTAssertTrue(app.screen.frame.contains(element(app, "automaton-widget:\(id)").frame), "\(id) in sight")
        }
        element(app, "automaton-recenter").tap()
        sleep(2)
        keep("ios-automation-canvas-card")
        XCTAssertEqual(element(app, "automaton-card").frame.midX, app.clearSides.midX, accuracy: 4)
        toggle.tap()
        sleep(1)
        XCTAssertFalse(canvas.isHittable)
        app.terminate()
    }

    /// As a notification opens it, the list ten seconds late: nothing of the
    /// full chat meanwhile, then its canvas.
    func testAColdOpenIsNeverTheFullChat() {
        let app = launch(["-cold", "-slowAutomata", "10"])
        let toggle = element(app, "automaton-toggle")
        var looked = 0
        let end = Date().addingTimeInterval(25)
        while Date() < end, !toggle.exists {
            assertReduced(app)
            looked += 1
            if looked == 6 { keep("ios-automation-cold") }
        }
        XCTAssertTrue(toggle.exists)
        XCTAssertGreaterThan(looked, 3)
        app.terminate()
    }

    // MARK: How it looks

    /// A page back through the chat, dragged at its side, clear of what its
    /// bubbles take and of an open Duo's side bar.
    private func readBack(_ app: XCUIApplication, from: CGFloat = 0.3, to: CGFloat = 0.72) {
        let x = app.clearSides.maxX - 12, height = app.screen.frame.height
        app.point(x, height * from).press(forDuration: 0.05, thenDragTo: app.point(x, height * to), withVelocity: .slow, thenHoldForDuration: 0.2)
    }

    /// Every kind of reply (`-looks`), from the newest back to the first:
    /// each run's first reply is signed, the ones after it are not.
    private func looks(_ name: String, _ extra: [String] = []) -> XCUIApplication {
        let app = launch(["-looks"] + extra)
        XCTAssertTrue(element(app, "automaton-toggle").waitForExistence(timeout: 20))
        sleep(2)
        var said: Set<String> = []
        // Back to the first reply: a short window (an open Duo's) takes more pages.
        for page in 0..<14 where page < 7 || !said.contains(where: { $0.contains("On it.") }) {
            assertReduced(app)
            keep("ios-look-\(name)-\(page)")
            for message in app.descendants(matching: .any).matching(identifier: "message").allElementsBoundByIndex { said.insert(message.label) }
            readBack(app)
            sleep(1)
        }
        func signed(_ words: String, _ expected: Bool, line: UInt = #line) {
            let found = said.filter { $0.contains(words) && !$0.contains("Ship 2026") }
            XCTAssertFalse(found.isEmpty, "\(words) never shown in \(said)", line: line)
            for label in found { XCTAssertEqual(label.hasPrefix("Release Captain"), expected, label, line: line) }
        }
        signed("On it.", true)
        signed("iOS build 195", true)
        signed("Android is next", false)
        signed("What changed", false)
        signed("Crash-free users", true)
        signed("Both are above", true)
        signed("Where should Android go", true)
        return app
    }

    func testHowItLooks() { looks("light").terminate() }
    func testHowItLooksDark() {
        let app = looks("dark", ["-dark"])
        element(app, "automaton-toggle").tap()
        XCTAssertTrue(element(app, "automaton-canvas").waitForExistence(timeout: 5))
        sleep(2)
        keep("ios-look-dark-canvas")
        app.terminate()
    }
    func testHowItLooksWithoutBubbles() { looks("plain", ["-plain"]).terminate() }

    /// Another agent's, the same words with its work in sight.
    func testHowAnOrdinaryChatLooks() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-automata", "-looks", "-open", "ordinary"]
        app.launch()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 20))
        sleep(3)
        XCTAssertFalse(element(app, "automaton-toggle").exists)
        for page in 0..<6 {
            keep("ios-look-ordinary-\(page)")
            readBack(app)
            sleep(1)
        }
        app.terminate()
    }

    /// Sent, taken, thought about and answered, then the canvas and back.
    func testSendingAndTheCanvasAndBack() {
        let app = launch(["-looks"])
        let toggle = element(app, "automaton-toggle")
        XCTAssertTrue(toggle.waitForExistence(timeout: 20))
        let composer = app.textViews["composer"]
        composer.tap()
        composer.typeText("Mention the new canvas too")
        keep("ios-look-send-typed")
        app.buttons["Send"].tap()
        let mine = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label CONTAINS 'Mention the new canvas too'")).firstMatch
        XCTAssertTrue(mine.waitForExistence(timeout: 5))
        sleep(1)
        keep("ios-look-send-thinking")
        let answer = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label BEGINSWITH 'Release Captain, Noted.'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 12))
        sleep(2)
        keep("ios-look-send-answered")
        assertReduced(app)
        toggle.tap()
        XCTAssertTrue(element(app, "automaton-canvas").waitForExistence(timeout: 5))
        sleep(2)
        keep("ios-look-canvas")
        toggle.tap()
        sleep(1)
        XCTAssertTrue(answer.isHittable)
        keep("ios-look-back")
        app.terminate()
    }

    /// Touches the chat's button called `label` where it is, dragged clear
    /// of the bar and the composer. By its place: an agent's bubble reads as
    /// one element over the whole of it, so XCTest finds nothing in it to hit.
    private func touch(_ app: XCUIApplication, _ label: String, line: UInt = #line) {
        let button = app.buttons[label].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 10), "no \(label)", line: line)
        for _ in 0..<8 where button.frame.minY < 130 || button.frame.maxY > app.screen.frame.height * 0.85 {
            let start = app.point(app.clearSides.maxX - 8, app.screen.frame.midY)
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: button.frame.minY < 130 ? 180 : -180)), withVelocity: .slow, thenHoldForDuration: 0.1)
            sleep(1)
        }
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: button.frame.midX, dy: button.frame.midY)).tap()
    }

    /// The form in the chat itself, answered there: it says so, its answer
    /// is the person's, and the automation replies.
    func testAnsweringAFormInTheChat() {
        let app = launch(["-looks"])
        XCTAssertTrue(element(app, "automaton-toggle").waitForExistence(timeout: 20))
        sleep(2)
        XCTAssertTrue(app.staticTexts["Not answered yet"].firstMatch.exists)
        touch(app, "Production at 10%")
        sleep(1)
        keep("ios-look-form-filled")
        touch(app, "Ship it")
        let answer = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label BEGINSWITH 'Release Captain, Noted.'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 12))
        sleep(2)
        keep("ios-look-form-answered")
        assertReduced(app)
        XCTAssertTrue(app.staticTexts["Answered"].firstMatch.exists, "the form doesn't say so")
        XCTAssertFalse(app.staticTexts["Not answered yet"].firstMatch.exists)
        readBack(app, from: 0.4, to: 0.7)
        sleep(1)
        keep("ios-look-form-answered-card")
        app.terminate()
    }

    // MARK: Forwards

    /// A channel's message forwarded to an automation the sidebar has no
    /// row for: found by its name, sent with a comment as one message, and
    /// answered in its reduced chat.
    func testAForwardFromAChannel() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-replies", "-sidebar", "-botkinds", "-agentforwards", "-automata", "-looks",
                               "-open", "channel:release", "-act", "rel40", "Forward"]
        app.launch()
        XCTAssertTrue(element(app, "share-modal").waitForExistence(timeout: 25))
        app.searchFields.firstMatch.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8))
        sleep(1)
        app.searchFields.firstMatch.typeText("release cap")
        let found = element(app, "chat-agent-agent-release")
        XCTAssertTrue(found.waitForExistence(timeout: 5), "an automation is no place to forward to")
        sleep(1)
        keep("ios-look-forward-picker")
        found.tap()
        let bar = element(app, "composer-reply-text")
        XCTAssertTrue(bar.waitForExistence(timeout: 25))
        XCTAssertEqual(bar.label, "Forwarding from Olga, Is the build out yet?")
        XCTAssertTrue(element(app, "automaton-toggle").waitForExistence(timeout: 8))
        sleep(2)
        keep("ios-look-forward-bar")
        // After a search XCTest loses sight of who holds the keyboard (in
        // any agent's chat), though the composer does.
        app.textViews["composer"].tap()
        app.textViews["composer"].typeText("Can you answer?")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar.waitForNonExistence(timeout: 5))
        let answer = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label BEGINSWITH 'Release Captain, Noted.'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 12))
        let landed = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Forwarded from Olga'")).firstMatch
        XCTAssertTrue(landed.exists)
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'It is material'")).firstMatch.exists, "the server's words to the model")
        assertReduced(app)
        sleep(1)
        keep("ios-look-forward-sent")
        app.terminate()
    }

    /// A hold on an automation's reply offers what any agent's does: no
    /// Reply and no Forward, which the server takes for channels alone.
    func testAHoldOffersNoReplyOrForward() {
        let app = launch(["-looks"])
        XCTAssertTrue(element(app, "automaton-toggle").waitForExistence(timeout: 20))
        sleep(2)
        let reply = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label CONTAINS 'Where should Android go?'")).firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 5))
        app.bringIntoReach(reply, dy: 45)
        reply.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 110, dy: 45)).press(forDuration: 1.2)
        XCTAssertTrue(app.descendants(matching: .any)["Copy"].firstMatch.waitForExistence(timeout: 5))
        sleep(1)
        keep("ios-look-hold")
        for action in ["Reply", "Forward"] { XCTAssertFalse(app.buttons[action].firstMatch.exists, action) }
        app.terminate()
    }

    // MARK: The other ways in

    /// The app's own shell on a server that searches, shares and keeps an
    /// inbox, its automations listed ten seconds late: what opened the
    /// conversation is all that says what it is.
    private func shell(_ extra: [String] = [], late: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-automata", "-entries", "-shell"] + (late ? ["-slowAutomata", "10"] : []) + extra
        app.launch()
        return app
    }

    /// Reduced from its first frame to its canvas, and named.
    private func assertAutomation(_ app: XCUIApplication, _ name: String, line: UInt = #line, then: () -> Void = {}) {
        let toggle = element(app, "automaton-toggle")
        let end = Date().addingTimeInterval(20)
        while Date() < end, !toggle.exists { assertReduced(app, line: line) }
        XCTAssertTrue(toggle.exists, "not the automation's chat", line: line)
        sleep(2)
        assertReduced(app, line: line)
        XCTAssertTrue(app.staticTexts["Release Captain"].firstMatch.exists || app.buttons["Release Captain"].firstMatch.exists, "unnamed", line: line)
        keep("ios-automation-from-\(name)")
        toggle.tap()
        XCTAssertTrue(element(app, "automaton-canvas").waitForExistence(timeout: 5), "no canvas", line: line)
        then()
        app.terminate()
    }

    /// The Inbox, from the drawer or, on an iPad, which has none, from
    /// compose's New Tab, where its row counts the one entry not read.
    private func openInbox(_ app: XCUIApplication) {
        guard !app.hasDrawer else { return app.openPlace("Inbox", option: "inbox") }
        app.buttons["compose"].firstMatch.tap()
        let row = element(app, "new-tab-go-inbox")
        XCTAssertTrue(row.waitForExistence(timeout: 8), "New Tab has no Inbox")
        XCTAssertLessThan(row.frame.minY, element(app, "new-tab-go-activity").frame.minY, "above Activity, as in the drawer")
        assertInboxCounts(app, 1)
        keep("ios-new-tab-inbox")
        row.tap()
    }

    private func assertInboxCounts(_ app: XCUIApplication, _ count: Int, line: UInt = #line) {
        let row = element(app, "new-tab-go-inbox")
        let counted = NSPredicate { row, _ in
            let value = (row as? XCUIElement)?.value as? String ?? ""
            return !value.isEmpty && value.contains("unread") == (count > 0) && (count == 0 || value.hasPrefix("\(count) unread, "))
        }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: counted, evaluatedWith: row)], timeout: 8), .completed, "Inbox should count \(count): \(row.value ?? "")", line: line)
    }

    /// Read, New Tab's Inbox counts nothing.
    private func assertInboxRead(_ app: XCUIApplication) {
        guard !app.hasDrawer else { return }
        app.buttons["compose"].firstMatch.tap()
        XCTAssertTrue(element(app, "new-tab-go-inbox").waitForExistence(timeout: 8))
        assertInboxCounts(app, 0)
        keep("ios-new-tab-inbox-read")
    }

    func testFromSearch() {
        let app = shell()
        let field = app.searchFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        field.tap()
        field.typeText("release cap")
        let found = element(app, "row:result:Release Captain")
        XCTAssertTrue(found.waitForExistence(timeout: 8))
        keep("ios-automation-in-search")
        found.tap()
        assertAutomation(app, "search")
    }

    func testFromWhatWasShared() {
        let app = shell(["-shared"])
        let row = element(app, "row:space:Release Captain")
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        keep("ios-automation-shared")
        row.tap()
        assertAutomation(app, "shared")
    }

    func testFromTheInbox() {
        let app = shell()
        XCTAssertTrue(app.buttons[app.hasDrawer ? "drawer-menu" : "compose"].firstMatch.waitForExistence(timeout: 20))
        openInbox(app)
        let entry = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'How’s it going?'")).firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 8))
        entry.tap()
        // Signed by its name, which the inbox didn't have.
        let signed = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label BEGINSWITH 'Release Captain'")).firstMatch
        XCTAssertTrue(signed.waitForExistence(timeout: 5), "its replies are unsigned")
        assertAutomation(app, "inbox") { assertInboxRead(app) }
    }

    /// Its automations listed, the inbox names the one it is about.
    func testTheInboxNamesTheAutomation() {
        let app = shell(late: false)
        XCTAssertTrue(app.buttons[app.hasDrawer ? "drawer-menu" : "compose"].firstMatch.waitForExistence(timeout: 20))
        openInbox(app)
        let entry = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Release Captain reacted' AND label CONTAINS 'in Release Captain'")).firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 8), "it says an agent")
        keep("ios-automation-in-inbox")
        entry.tap()
        assertAutomation(app, "inbox-listed") { assertInboxRead(app) }
    }

    func testFromALinkInAnotherChat() {
        let app = shell(["-open", "chat"])
        let message = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label BEGINSWITH 'Release Captain'")).firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 20))
        sleep(1)
        keep("ios-automation-in-chat")
        message.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 100, dy: 20)).tap()
        // The full chat it was tapped in says "Completed in" until it has slid away.
        let asked = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label CONTAINS 'Who is shipping the release?'")).firstMatch
        XCTAssertTrue(asked.waitForNonExistence(timeout: 5), "the link opened nothing")
        assertAutomation(app, "chat-link")
    }

    func testFromALinkOutside() {
        assertAutomation(shell(["-link", "agents/agent-release"]), "outside-link")
    }
}
