import XCTest

/// A question the agent waits on (`-screen agentChat -ask`), answered with
/// a finger: one prompt of two options is docked on the composer's card
/// and a tap sends it; two prompts are answered in the transcript, ticked
/// and sent with Submit. Each with the chat's pages on and off, and with
/// the agent's words above the question, and in the app's shell (an
/// iPad's split view). With `HAPPY_PREVIEW_DIR` set, it
/// writes the screens.
@MainActor
final class QuestionCardUITests: XCTestCase {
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

    private func launch(_ arguments: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat"] + arguments
        app.launch()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 20), "the chat never showed")
        sleep(2)
        return app
    }

    private func answersDocked(_ arguments: [String], name: String) {
        let app = launch(["-ask"] + arguments)
        let allow = app.buttons["Allow"]
        XCTAssertTrue(allow.waitForExistence(timeout: 10), "the question wasn't docked")
        keep("\(name)-1-asked")
        allow.tap()
        XCTAssertTrue(allow.waitForNonExistence(timeout: 5), "a tap on Allow didn't answer the docked question")
        keep("\(name)-2-answered")
    }

    func testDockedQuestionAnswersOnATap() { answersDocked([], name: "dock") }

    func testDockedQuestionAnswersOnATapWithPages() { answersDocked(["-pages"], name: "dock-pages") }

    func testDockedQuestionAnswersOnATapInTheShell() { answersDocked(["-shell"], name: "dock-shell") }

    /// The question's row in the transcript, by what it says.
    private func questionRow(_ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Who should hear about it?")).firstMatch
    }

    private func answersInTranscript(_ arguments: [String], name: String) {
        let app = launch(["-askMany"] + arguments)
        let row = questionRow(app)
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the question never showed in the transcript")
        XCTAssertFalse(app.buttons["Allow"].exists, "two prompts were docked")
        keep("\(name)-1-asked")
        // Allow (the first prompt's second option), QA, then Submit, where
        // the harness says the row takes them (`question-probe`).
        for hit in ["migrate.1", "notify.1"] {
            tap(app, try! XCTUnwrap(frame(app, hit), "no \(hit) on the question"))
            sleep(1)
        }
        keep("\(name)-2-ticked")
        tap(app, try! XCTUnwrap(frame(app, "submit"), "Submit isn't ready after both prompts were ticked"))
        XCTAssertTrue(row.waitForNonExistence(timeout: 5), "Submit didn't send the ticked answer")
        keep("\(name)-3-answered")
    }

    private func tap(_ app: XCUIApplication, _ frame: CGRect) {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX, dy: frame.midY)).tap()
    }

    /// Where the transcript's question takes `hit`, in the window.
    private func frame(_ app: XCUIApplication, _ hit: String) -> CGRect? {
        let probe = app.otherElements["question-probe"]
        guard probe.waitForExistence(timeout: 5), let value = probe.value as? String,
              let frames = try? JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: String],
              let frame = frames[hit] else { return nil }
        return NSCoder.cgRect(for: frame)
    }

    func testTranscriptQuestionTicksAndSubmits() { answersInTranscript([], name: "transcript") }

    func testTranscriptQuestionTicksAndSubmitsWithPages() { answersInTranscript(["-pages"], name: "transcript-pages") }

    func testTranscriptQuestionTicksAndSubmitsInTheShell() { answersInTranscript(["-shell"], name: "transcript-shell") }

    /// The agent's words above a docked question and a transcript one.
    func testContextShows() {
        var app = launch(["-ask", "-askContext"])
        XCTAssertTrue(app.buttons["Allow"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "backfills them")).firstMatch.waitForExistence(timeout: 5), "the docked question's context isn't shown")
        keep("context-dock")
        app.terminate()
        app = launch(["-askMany", "-askContext"])
        XCTAssertTrue(questionRow(app).waitForExistence(timeout: 10))
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "backfills them")).firstMatch.waitForExistence(timeout: 5), "the transcript question's context isn't shown")
        keep("context-transcript")
    }
}
