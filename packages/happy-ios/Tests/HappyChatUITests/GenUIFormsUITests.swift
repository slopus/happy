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
        let shot = XCUIScreen.lit.screenshot()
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
        // The composer's own Send is beside or below its text; on an iPad the
        // card's can be just above the composer, low on the screen.
        let composer = app.textViews["composer"].firstMatch.frame.minY
        return all.allElementsBoundByIndex.first { $0.frame.maxY < composer && $0.isHittable } ?? all.firstMatch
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
            let below = frame.height > 0 ? frame.midY > app.screen.frame.height / 2 : !up
            // Drag on the chat margin. Date fields and multiline editors
            // in the middle of the card can consume the gesture themselves.
            let start = app.point(app.clearSides.maxX - 8, app.screen.frame.midY)
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: below ? -220 : 220)),
                        withVelocity: .slow, thenHoldForDuration: 0.1)
            sleep(1)
        }
        if !inView(element) { shoot("unreached") }
        XCTAssertTrue(inView(element), "\(element) at \(element.frame) can't be reached below \(app.navigationBars.firstMatch.frame)")
    }

    /// Hittable and clear of the bar above and the composer below.
    private func inView(_ element: XCUIElement) -> Bool {
        // By its place first: XCTest fails, not answers, for one off the screen.
        let frame = element.frame, bar = app.navigationBars.firstMatch.frame
        return frame.minY > bar.maxY && frame.maxY < app.textViews["composer"].firstMatch.frame.minY - 12 && element.isHittable
    }

    /// Opens the start date's calendar, picks a day in it, and closes it
    /// with a tap away.
    private func pickDay(shot: Bool = true) {
        let start = field("genui-form-start")
        reach(start)
        start.tap()
        let calendar = app.descendants(matching: .any).matching(identifier: "genui-form-calendar").firstMatch
        XCTAssertTrue(calendar.waitForExistence(timeout: 5), "no calendar")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "a keyboard with the calendar")
        sleep(1)
        if shot { shoot("ios-form-date-picker") }
        // A day in the calendar's last row but one, never today.
        let days = calendar.buttons.allElementsBoundByIndex.filter { Int($0.label.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()) != nil && $0.isHittable }
        let day = days[max(0, days.count - 8)]
        day.tap()
        sleep(1)
        // Away from the calendar: high on the screen, or on an iPad, where
        // the calendar can reach up there, in the chat beside it.
        let screen = app.screen.frame, calendarAt = calendar.frame.insetBy(dx: -24, dy: -24)
        let high = CGPoint(x: screen.midX, y: screen.height * 0.15)
        let away = calendarAt.contains(high) ? CGPoint(x: (calendarAt.maxX + screen.maxX) / 2, y: high.y) : high
        XCTAssertFalse(calendarAt.contains(away), "nowhere to tap beside the calendar")
        app.point(away.x, away.y).tap()
        XCTAssertTrue(calendar.waitForNonExistence(timeout: 5), "the calendar stayed")
        XCTAssertNotNil(start.value as? String, "no day picked")
        XCTAssertNotEqual(start.value as? String, "", "no day picked")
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

        // "Other" takes the keyboard in its own box; return moves on to
        // the next typed field, the number, past the date.
        let other = element("Other")
        reach(other)
        other.tap()
        let city = field("genui-form-city-other")
        keyboardShows()
        city.typeText("Porto")
        shoot("ios-form-other-keyboard")
        XCTAssertFalse(app.toolbars.buttons["Done"].exists, "a Done bar sits on the keyboard")
        city.typeText("\n")
        // The number's keyboard, its field above it.
        keyboardShows()
        let people = field("genui-form-people")
        XCTAssertTrue(people.isHittable, "the focused field is hidden under the keyboard")
        people.typeText("\u{8}\u{8}14")
        shoot("ios-form-number-keyboard")
        XCTAssertFalse(app.toolbars.buttons["Done"].exists, "a Done bar sits on the number's keyboard")
        people.typeText("\n")
        let notes = field("genui-form-notes")
        keyboardShows()
        XCTAssertTrue(notes.isHittable, "the notes are hidden under the keyboard")
        // Return writes a new line here.
        notes.typeText("Step-free rooms,\nplease.")
        XCTAssertEqual(notes.value as? String, "Step-free rooms,\nplease.")
        shoot("ios-form-multiline-keyboard")
        XCTAssertFalse(app.toolbars.buttons["Done"].exists, "a Done bar sits on the notes' keyboard")
        // A tap away, on the help under it, lets the keyboard go.
        element("Only the organisers see this.").tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "the keyboard stayed")
        // The date: the system's calendar over its field; a day picked is the answer.
        pickDay()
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

    /// A field's keyboard goes as the composer's does: a finger dragging
    /// the chat down carries it away.
    func testDraggingTheChatTakesAFieldsKeyboardAway() {
        launch("form-approve")
        let note = field("genui-form-note")
        reach(note)
        note.tap()
        keyboardShows()
        shoot("ios-form-field-keyboard")
        // From the chat above the card's field, down past the screen's foot.
        let top = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
        let from = top.withOffset(CGVector(dx: 0, dy: app.navigationBars.firstMatch.frame.maxY + 24))
        from.press(forDuration: 0.05, thenDragTo: top.withOffset(CGVector(dx: 0, dy: app.screen.frame.height - 4)), withVelocity: 250, thenHoldForDuration: 0.3)
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "a drag down the chat left the field's keyboard up")
        sleep(1)
        shoot("ios-form-field-keyboard-dragged-away")
    }

    /// No bar of ours sits on a field's keyboard. A tap away from the
    /// field, on the card's words under it, lets the keyboard go; what was
    /// typed stays.
    func testATapAwayFromAFieldLetsItsKeyboardGo() {
        launch("form-approve")
        let note = field("genui-form-note")
        reach(note)
        note.tap()
        keyboardShows()
        note.typeText("Damaged")
        shoot("ios-form-typed")
        XCTAssertFalse(app.toolbars.buttons["Done"].exists, "a Done bar sits on the field's keyboard")
        element("Or settle it another way").tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "a tap away left the field's keyboard up")
        XCTAssertEqual(note.value as? String, "Damaged", "what was typed went")
        // Another field takes the keyboard from this one.
        note.tap()
        keyboardShows()
    }

    func testTheServersCheckMarksItsField() {
        launch("form-mixed")
        pickDay(shot: false)
        let notes = field("genui-form-notes")
        reach(notes)
        notes.tap()
        keyboardShows()
        notes.typeText("422")
        element("Only the organisers see this.").tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "the keyboard stayed")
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
