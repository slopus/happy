import XCTest

/// A conversation's Gen UI forms (the cluster's FORMS.md) on a computer
/// whose health says `forms` (`-screen genuiChat`, the harness's `form-*`
/// examples): fields filled with the keyboard in the chat, checked here,
/// sent once through the call; the states the server keeps shown as it
/// says them. With `GENUI_SHOTS` (`TEST_RUNNER_GENUI_SHOTS`) each state's
/// screen is kept there as a picture.
@MainActor
final class GenUIFormsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        app = XCUIApplication()
    }

    private func launch(_ example: String, _ arguments: [String] = []) {
        app.launchArguments = ["-screen", "genuiChat", "-genuiCount", "1", "-genuiExamples", example] + arguments
        app.launch()
    }

    private func shoot(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        guard let folder = ProcessInfo.processInfo.environment["GENUI_SHOTS"] else { return }
        try? shot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
    }

    private func element(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// The card's "Send", not the composer's.
    private var send: XCUIElement {
        let all = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Send"))
        _ = all.firstMatch.waitForExistence(timeout: 20)
        return all.allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY < app.frame.height * 0.8 } ?? all.firstMatch
    }

    private func field(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// Scrolls up to `element` (newest is at the foot) until it can be tapped.
    private func reach(_ element: XCUIElement, up: Bool = true) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), "\(element) never drawn")
        for _ in 0..<12 {
            // Each visibility check queries the app several times. Stop
            // polling as soon as the field clears both bars.
            if inView(element) { return }
            // Under the bar or the composer still counts as hittable: drag
            // gently toward the open middle of the screen.
            let frame = element.frame
            let below = element.isHittable ? frame.midY > app.frame.height / 2 : !up
            // Drag on the chat margin. Date fields and multiline editors
            // in the middle of the card can consume the gesture themselves.
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: below ? -220 : 220)),
                        withVelocity: .slow, thenHoldForDuration: 0.1)
            sleep(1)
        }
        if !inView(element) { shoot("unreached") }
        XCTAssertTrue(inView(element), "\(element) at \(element.frame) can't be reached below \(app.navigationBars.firstMatch.frame)")
    }

    /// Hittable and clear of the bar above and the composer below.
    private func inView(_ element: XCUIElement) -> Bool {
        guard element.isHittable else { return false }
        let frame = element.frame, bar = app.navigationBars.firstMatch.frame
        return frame.minY > bar.maxY && frame.maxY < app.frame.height * 0.8
    }

    private func keyboardShows() {
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "no keyboard")
        sleep(1)
    }

    func testAWaitingFormIsCheckedFilledWithTheKeyboardAndSentOnce() {
        launch("form-mixed")
        reach(element("I can't come"))
        sleep(2)
        shoot("ios-form-open-bottom")
        reach(element("Where?"))
        sleep(1)
        shoot("ios-form-open-top")

        // Sent without its required date: marked, nothing sent.
        reach(element("I can't come"), up: false)
        send.tap()
        XCTAssertTrue(element("Check the marked fields").waitForExistence(timeout: 5))
        XCTAssertTrue(element("Required").waitForExistence(timeout: 5), "the date isn't marked")
        sleep(1)
        shoot("ios-form-invalid")

        // "Other" takes the keyboard in its own box; return moves on.
        let other = element("Other")
        reach(other)
        other.tap()
        let city = field("genui-form-city-other")
        keyboardShows()
        city.typeText("Porto")
        shoot("ios-form-other-keyboard")
        city.typeText("\n")
        // The date's wheels, over the composer, the field in view.
        XCTAssertTrue(app.pickerWheels.firstMatch.waitForExistence(timeout: 5), "no date wheels")
        sleep(1)
        shoot("ios-form-date-picker")
        app.toolbars.buttons["Done"].tap()
        // The number pad, its field above the keyboard.
        keyboardShows()
        let people = field("genui-form-people")
        XCTAssertTrue(people.isHittable, "the focused field is hidden under the keyboard")
        people.typeText("\u{8}\u{8}14")
        shoot("ios-form-number-keyboard")
        app.toolbars.buttons["Done"].tap()
        let notes = field("genui-form-notes")
        keyboardShows()
        XCTAssertTrue(notes.isHittable, "the notes are hidden under the keyboard")
        notes.typeText("Step-free rooms, please.")
        shoot("ios-form-multiline-keyboard")
        // The last field: its bar's Done lets the keyboard go.
        app.toolbars.buttons["Done"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "the keyboard stayed")
        let vegetarian = element("Vegetarian")
        reach(vegetarian, up: false)
        vegetarian.tap()
        element("Gluten-free").tap()
        let guest = field("genui-form-plus_one")
        reach(guest, up: false)
        guest.tap()
        XCTAssertEqual(guest.value as? String, "1", "the guest isn't on")
        reach(element("I can't come"), up: false)
        sleep(1)
        shoot("ios-form-filled")
        send.tap()
        XCTAssertTrue(element("Answered").waitForExistence(timeout: 10), "not answered")
        sleep(1)
        shoot("ios-form-submitted-bottom")
        reach(element("Where?"))
        sleep(1)
        shoot("ios-form-submitted-top")
        XCTAssertFalse(field("genui-form-city-other").isEnabled, "a sent form takes no edits")
    }

    func testAPictureCardSendsTheFormAtOnceAndOnlyOnce() {
        launch("form-pick")
        let forest = element("Forest")
        reach(forest)
        sleep(3)
        shoot("ios-form-pick-open")
        forest.tap()
        XCTAssertTrue(element("Answered").waitForExistence(timeout: 10), "a pick didn't send")
        sleep(1)
        shoot("ios-form-pick-submitted")
        // Picked once: another card does nothing.
        element("Coast").tap()
        sleep(1)
        XCTAssertTrue(element("Answered").exists, "still the first answer")
    }

    func testApproveSendsItsFixedAnswerAndMarksItself() {
        launch("form-approve")
        let approve = element("Approve")
        reach(approve)
        let note = field("genui-form-note")
        reach(note)
        note.tap()
        keyboardShows()
        note.typeText("Sorry it arrived damaged.")
        shoot("ios-form-approve-keyboard")
        note.typeText("\n")
        sleep(1)
        reach(approve, up: false)
        approve.tap()
        XCTAssertTrue(element("Answered").waitForExistence(timeout: 10))
        sleep(1)
        shoot("ios-form-approve-submitted")
    }

    func testTheServersCheckMarksItsField() {
        launch("form-mixed")
        let start = field("genui-form-start")
        reach(start)
        start.tap()
        XCTAssertTrue(app.pickerWheels.firstMatch.waitForExistence(timeout: 5))
        app.toolbars.buttons["Done"].tap()
        app.toolbars.buttons["Done"].tap()
        let notes = field("genui-form-notes")
        keyboardShows()
        notes.typeText("422")
        app.toolbars.buttons["Done"].tap()
        reach(element("I can't come"), up: false)
        send.tap()
        XCTAssertTrue(element("The organisers can’t read “422”.").waitForExistence(timeout: 10), "the server's words aren't shown")
        sleep(1)
        shoot("ios-form-server-invalid")
    }

    func testClosedFormsShowWhatTheServerSays() {
        for (example, line) in [("form-sent", "Answered"), ("form-expired", "This form expired"), ("form-cancelled", "This form was cancelled"),
                                ("form-answered", "Form answered")] {
            app.terminate()
            launch(example)
            let shown = element(line)
            let said = shown.waitForExistence(timeout: 20)
            sleep(2)
            shoot("ios-\(example)")
            XCTAssertTrue(said, "\(example) doesn't say \(line)")
        }
    }

    func testAServerWithoutFormsDrawsThemReadOnly() {
        launch("form-approve", ["-genuiNoForms"])
        XCTAssertTrue(element("This server can’t take answers from here").waitForExistence(timeout: 20))
        XCTAssertFalse(field("genui-form-note").isEnabled)
        sleep(2)
        shoot("ios-form-unsupported")
    }
}
