import XCTest

/// Real software keyboard and editor identity across composer overlays.
/// The probe's continuous counters catch transient blur/re-focus that a
/// before/after first-responder check alone would miss.
@MainActor
final class ComposerPanelKeyboardUITests: XCTestCase {
    private let draft = "Panel validation keeps this draft and selection \(UUID().uuidString.prefix(8))."
    private var app: XCUIApplication!

    private func read() throws -> [String: Any] {
        let element = app.otherElements["composer-keyboard-probe"]
        XCTAssertTrue(element.waitForExistence(timeout: 10))
        let value = try XCTUnwrap(element.value as? String)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: Any])
    }

    private func waitForState(_ predicate: ([String: Any]) -> Bool) throws -> [String: Any] {
        let deadline = Date().addingTimeInterval(12)
        var latest: [String: Any] = [:]
        repeat {
            latest = try read()
            if predicate(latest) { return latest }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        } while Date() < deadline
        XCTFail("Composer state did not settle: \(latest.filter { $0.key != "frames" })")
        return latest
    }

    private func rectangle(_ value: Any?) throws -> CGRect {
        let numbers = try XCTUnwrap(value as? [Double])
        XCTAssertEqual(numbers.count, 4)
        return CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
    }

    private func start(arguments: [String], orientation: UIDeviceOrientation = .portrait, environment: [String: String] = [:], row: String? = nil) throws -> [String: Any] {
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = orientation
        app = XCUIApplication()
        app.launchArguments = arguments + ["-composerKeyboardProbe", "-composerProbeDraft", draft, "-composerProbeRange", "6,10"]
        app.launchEnvironment = environment
        app.launch()
        if let row {
            let task = app.descendants(matching: .any).matching(identifier: "row:space:\(row)").firstMatch
            XCTAssertTrue(task.waitForExistence(timeout: 30), "the isolated synthetic task is missing")
            task.tap()
        }
        let ready = try waitForState { $0["ready"] as? Bool == true }
        let editor = try rectangle(ready["editorFrame"])
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: editor.midX, dy: editor.midY)).tap()
        app.typeKey("a", modifierFlags: .command)
        app.typeText(draft)
        let baseline = try waitForState { $0["firstResponder"] as? Bool == true && $0["keyboardVisible"] as? Bool == true && $0["selectionSeeded"] as? Bool == true }
        XCTAssertEqual(baseline["draft"] as? String, draft)
        XCTAssertEqual(baseline["selection"] as? [Int], [6, 10])
        XCTAssertTrue(app.keyboards.firstMatch.exists, "a first responder with only a hardware keyboard is insufficient")
        return baseline
    }

    private func preserve(_ baseline: [String: Any], phase: String) throws -> [String: Any] {
        let current = try read()
        XCTAssertEqual(current["editorID"] as? String, baseline["editorID"] as? String, phase)
        XCTAssertEqual(current["responderID"] as? String, baseline["responderID"] as? String, phase)
        XCTAssertEqual(current["firstResponder"] as? Bool, true, phase)
        XCTAssertEqual(current["keyboardVisible"] as? Bool, true, phase)
        XCTAssertEqual(current["draft"] as? String, baseline["draft"] as? String, phase)
        XCTAssertEqual(current["selection"] as? [Int], baseline["selection"] as? [Int], phase)
        for counter in ["keyboardHides", "editingEnds", "lostResponderFrames", "missingKeyboardFrames"] {
            XCTAssertEqual(current[counter] as? Int, baseline[counter] as? Int, "\(phase): \(counter)")
        }
        for key in ["keyboardFrame", "cardFrame"] {
            let old = try rectangle(baseline[key])
            let new = try rectangle(current[key])
            XCTAssertEqual(new.minY, old.minY, accuracy: 1, "\(phase): \(key)")
            XCTAssertEqual(new.height, old.height, accuracy: 1, "\(phase): \(key)")
        }
        let attachment = XCTAttachment(string: String(data: try JSONSerialization.data(withJSONObject: current), encoding: .utf8)!)
        attachment.name = phase
        attachment.lifetime = .keepAlways
        add(attachment)
        let screenshot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
        screenshot.name = phase
        screenshot.lifetime = .keepAlways
        add(screenshot)
        return current
    }

    private func assertPanel(_ id: String, in state: [String: Any]) throws {
        let panels = try XCTUnwrap(state["panels"] as? [[String: Any]])
        let panel = try XCTUnwrap(panels.first { $0["id"] as? String == id }, "\(id) is not visible")
        let frame = try rectangle(panel["visibleFrame"])
        let keyboard = try rectangle(state["keyboardFrame"])
        let window = try rectangle(state["window"])
        let safe = try XCTUnwrap(state["safeArea"] as? [Double])
        XCTAssertGreaterThan(frame.width, 0)
        XCTAssertGreaterThan(frame.height, 0)
        XCTAssertGreaterThanOrEqual(frame.minX, window.minX + safe[1] - 1)
        XCTAssertLessThanOrEqual(frame.maxX, window.maxX - safe[3] + 1)
        XCTAssertGreaterThanOrEqual(frame.minY, window.minY + safe[0] - 1)
        XCTAssertLessThanOrEqual(frame.maxY, keyboard.minY + 1, "the panel overlaps the software keyboard")
    }

    override func tearDown() {
        app?.terminate()
        XCUIDevice.shared.orientation = .portrait
        super.tearDown()
    }

    func testProbeCapturesSoftwareKeyboardDraftAndNonemptySelection() throws {
        let baseline = try start(arguments: ["-fixture", "long"])
        _ = try preserve(baseline, phase: "focused editor baseline")
    }

    private func startAgent(orientation: UIDeviceOrientation = .portrait) throws -> [String: Any] {
        let environment = ProcessInfo.processInfo.environment
        guard environment["COMPOSER_PANEL_QA"] == "1" else {
            throw XCTSkip("Opt-in synthetic fixture: set TEST_RUNNER_COMPOSER_PANEL_QA, AGENT_PORT, AGENT_TOKEN and COMPOSER_PANEL_ROW")
        }
        let port = try XCTUnwrap(environment["AGENT_PORT"].flatMap { UInt16($0) }.flatMap { $0 > 0 ? $0 : nil },
                                 "Set TEST_RUNNER_AGENT_PORT to the fixture's assigned TCP port")
        let token = try XCTUnwrap(environment["AGENT_TOKEN"], "Set TEST_RUNNER_AGENT_TOKEN")
        let row = try XCTUnwrap(environment["COMPOSER_PANEL_ROW"], "Set TEST_RUNNER_COMPOSER_PANEL_ROW")
        return try start(arguments: ["-screen", "agent", "-agentPort", String(port)], orientation: orientation,
                         environment: ["HAPPY_AGENT_FIXTURE_TOKEN": token], row: row)
    }

    private func tapChip(_ kind: String, state: [String: Any]) throws {
        let chips = try XCTUnwrap(state["chips"] as? [[String: Any]])
        let chip = try XCTUnwrap(chips.first { $0["kind"] as? String == kind })
        let frame = try rectangle(chip["frame"])
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX, dy: frame.midY)).tap()
    }

    private func hasPanel(_ id: String, _ state: [String: Any]) -> Bool {
        (state["panels"] as? [[String: Any]] ?? []).contains { $0["id"] as? String == id }
    }

    private func outsidePanel(_ id: String, state: [String: Any]) throws {
        let panel = try XCTUnwrap((state["panels"] as? [[String: Any]])?.first { $0["id"] as? String == id })
        let frame = try rectangle(panel["visibleFrame"])
        let safe = try XCTUnwrap(state["safeArea"] as? [Double])
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: safe[1] + 2, dy: frame.midY)).tap()
    }

    func testTapAfterModelControlsFocusesDraft() throws {
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
        app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat", "-composerKeyboardProbe", "-draft", draft]
        app.launch()
        let ready = try waitForState { $0["draft"] as? String == self.draft && $0["compact"] as? Bool == false }
        XCTAssertEqual(ready["firstResponder"] as? Bool, false)
        // The offline chat has no model catalog. The chip should still take its own tap.
        try tapChip("model", state: ready)
        XCTAssertEqual(try read()["firstResponder"] as? Bool, false)
        let chips = try XCTUnwrap(ready["chips"] as? [[String: Any]])
        let end = try XCTUnwrap(chips.map { try rectangle($0["frame"]).maxX }.max())
        let send = try rectangle(ready["primaryFrame"])
        XCTAssertGreaterThan(send.minX, end)
        let gap = CGVector(dx: (end + send.minX) / 2, dy: send.midY)
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(gap).tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "Gap tap left the keyboard closed")
        let focused = try read()
        XCTAssertEqual(focused["firstResponder"] as? Bool, true)
        XCTAssertEqual(focused["draft"] as? String, draft)
    }

    func testMainModelPanelPreservesKeyboardDraftAndSelection() throws {
        let baseline = try startAgent()
        try tapChip("model", state: baseline)
        _ = try waitForState { self.hasPanel("picker-models", $0) }
        let opened = try preserve(baseline, phase: "model panel open")
        try assertPanel("picker-models", in: opened)
        let choices = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "picker-row:model\t"))
        let choice = try XCTUnwrap(choices.allElementsBoundByIndex.first { $0.isEnabled && $0.isHittable }, "no selectable synthetic model")
        choice.tap()
        _ = try waitForState { !self.hasPanel("picker-models", $0) }
        let selected = try preserve(baseline, phase: "model selected")
        try tapChip("model", state: selected)
        let reopened = try waitForState { self.hasPanel("picker-models", $0) }
        try outsidePanel("picker-models", state: reopened)
        _ = try waitForState { !self.hasPanel("picker-models", $0) }
        _ = try preserve(baseline, phase: "model outside dismissal")
    }

    /// Telegram's attachment menu puts the keyboard away while it is up
    /// and gives the same editor its keyboard, draft and selection back
    /// once it closes, by its circle or a tap on the dim over the chat.
    func testMainAttachmentMenuPutsTheKeyboardAwayAndGivesItBack() throws {
        let baseline = try startAgent()
        let add = app.buttons["Add a picture"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        add.tap()
        let opened = try waitForState { self.hasPanel("attach-sheet", $0) && $0["keyboardVisible"] as? Bool == false }
        XCTAssertEqual(opened["draft"] as? String, baseline["draft"] as? String, "the menu changed the draft")
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "attach-paste").firstMatch.exists, "the menu still pastes")
        app.buttons["attach-close"].tap()
        _ = try waitForState { !self.hasPanel("attach-sheet", $0) && $0["keyboardVisible"] as? Bool == true }
        try restored(baseline, phase: "attachment close")
        add.tap()
        let reopened = try waitForState { self.hasPanel("attach-sheet", $0) && $0["keyboardVisible"] as? Bool == false }
        // The top six percent is inside the status bar on newer phones.
        // Tap the dim between the safe area and the sheet itself.
        let sheet = try XCTUnwrap((reopened["panels"] as? [[String: Any]])?.first { $0["id"] as? String == "attach-sheet" })
        let frame = try rectangle(sheet["visibleFrame"])
        let top = try XCTUnwrap((reopened["safeArea"] as? [Double])?.first)
        XCTAssertGreaterThan(frame.minY, top)
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX, dy: (top + frame.minY) / 2)).tap()
        _ = try waitForState { !self.hasPanel("attach-sheet", $0) && $0["keyboardVisible"] as? Bool == true }
        try restored(baseline, phase: "attachment outside dismissal")
    }

    /// After an overlay that put the keyboard away: the same editor has it
    /// again, with the draft and selection it had.
    @discardableResult
    private func restored(_ baseline: [String: Any], phase: String) throws -> [String: Any] {
        let current = try waitForState { $0["firstResponder"] as? Bool == true && $0["keyboardVisible"] as? Bool == true }
        XCTAssertEqual(current["editorID"] as? String, baseline["editorID"] as? String, phase)
        XCTAssertEqual(current["draft"] as? String, baseline["draft"] as? String, phase)
        XCTAssertEqual(current["selection"] as? [Int], baseline["selection"] as? [Int], phase)
        let screenshot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
        screenshot.name = phase
        screenshot.lifetime = .keepAlways
        add(screenshot)
        return current
    }

    func testTheDetailsPermissionModeKeepsTheDraft() throws {
        let baseline = try startAgent()
        // Back and the name alone: compose is home's.
        XCTAssertFalse(app.navigationBars.firstMatch.buttons["compose"].exists, "a conversation has Compose")
        XCTAssertFalse(app.buttons["chat-more"].exists, "Back and the name alone")
        let titleFrame = try rectangle(baseline["headerTitleFrame"])
        XCTAssertLessThanOrEqual(titleFrame.maxX, app.windows.firstMatch.frame.maxX, "title must fit on screen")
        let headerFrames = XCTAttachment(string: "title=\(titleFrame)")
        headerFrames.name = "actual portrait header frames"
        headerFrames.lifetime = .keepAlways
        add(headerFrames)
        func keep(_ phase: String) {
            let screenshot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
            screenshot.name = phase
            screenshot.lifetime = .keepAlways
            add(screenshot)
        }

        // The permission mode is on the detail the name opens.
        app.descendants(matching: .any)["chat-title"].tap()
        let permission = app.buttons["profile-permission-mode"]
        XCTAssertTrue(permission.waitForExistence(timeout: 5), app.debugDescription)
        keep("detail permission row")
        permission.tap()
        let key = "permission\tfull_access"
        let choice = app.buttons[key]
        XCTAssertTrue(choice.waitForExistence(timeout: 3), app.debugDescription)
        XCTAssertTrue(choice.isEnabled)
        keep("detail permission choices")
        choice.tap()
        XCTAssertFalse(choice.exists)
        permission.tap()
        XCTAssertTrue(app.buttons[key].waitForExistence(timeout: 3))
        XCTAssertTrue(app.buttons[key].isSelected, "the chosen permission must be checked on reopening")
        keep("detail permission checked")
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()
        RunLoop.current.run(until: Date().addingTimeInterval(0.6))
        app.barButton.tap()
        let back = try waitForState { $0["ready"] as? Bool == true }
        XCTAssertEqual(back["draft"] as? String, baseline["draft"] as? String, "the detail keeps the draft")
        app.buttons["Back"].tap()
        let row = try XCTUnwrap(ProcessInfo.processInfo.environment["COMPOSER_PANEL_ROW"])
        let task = app.descendants(matching: .any).matching(identifier: "row:space:\(row)").firstMatch
        XCTAssertTrue(task.waitForExistence(timeout: 10))
        task.tap()
        let restored = try waitForState { $0["ready"] as? Bool == true && $0["draft"] as? String == self.draft }
        XCTAssertEqual(restored["draft"] as? String, draft, "normal Back must preserve the synthetic draft")
    }

    func testEffortPanelPreservesKeyboardDraftAndSelection() throws {
        let baseline = try startAgent()
        try tapChip("effort", state: baseline)
        _ = try waitForState { self.hasPanel("picker-efforts", $0) }
        let opened = try preserve(baseline, phase: "effort panel open")
        try assertPanel("picker-efforts", in: opened)
        let choices = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "picker-row:effort\t"))
        try XCTUnwrap(choices.allElementsBoundByIndex.first { $0.isEnabled && $0.isHittable }, "no selectable synthetic effort").tap()
        _ = try waitForState { !self.hasPanel("picker-efforts", $0) }
        _ = try preserve(baseline, phase: "effort selected")
    }

    /// A phone held sideways with the keyboard up has room for the one row
    /// alone: add, the text and send, with no options button or chips. The
    /// attachment menu gives its keyboard back, and with the keyboard down
    /// the draft opens the full card, whose chips open the model's and the
    /// effort's panels.
    func testCompactLandscapeIsOneRowAttachmentsKeepKeyboardAndTheFullCardHasModelAndEffort() throws {
        let baseline = try startAgent(orientation: .landscapeLeft)
        XCTAssertEqual(baseline["compact"] as? Bool, true)
        XCTAssertFalse(app.buttons["composer-options"].exists, "an options button in the one row")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Model: '")).allElementsBoundByIndex.contains { $0.isHittable }, "the model chip in the one row")
        app.buttons["Add a picture"].tap()
        let attachment = try waitForState { self.hasPanel("attach-sheet", $0) && $0["keyboardVisible"] as? Bool == false }
        let panel = try XCTUnwrap((attachment["panels"] as? [[String: Any]])?.first { $0["id"] as? String == "attach-sheet" })
        let scrolls = try XCTUnwrap(panel["scrolls"] as? [[String: Any]])
        XCTAssertTrue(scrolls.contains { $0["scrollEnabled"] as? Bool == true }, "compact attachment content must scroll")
        app.buttons["attach-close"].tap()
        _ = try waitForState { !self.hasPanel("attach-sheet", $0) }
        try restored(baseline, phase: "landscape attachment dismissed")

        // The keyboard dragged away with the transcript.
        let editor = try rectangle(baseline["editorFrame"])
        let window = try rectangle(baseline["window"])
        let corner = app.screen.coordinate(withNormalizedOffset: .zero)
        corner.withOffset(CGVector(dx: window.midX, dy: max(20, editor.minY - 40))).press(
            forDuration: 0.05, thenDragTo: corner.withOffset(CGVector(dx: window.midX, dy: window.maxY - 4)), withVelocity: .slow, thenHoldForDuration: 0.2
        )
        let full = try waitForState { $0["keyboardVisible"] as? Bool == false && $0["compact"] as? Bool == false }
        XCTAssertEqual(full["draft"] as? String, baseline["draft"] as? String)
        for (chip, id) in [("model", "picker-models"), ("effort", "picker-efforts")] {
            try tapChip(chip, state: try read())
            let opened = try waitForState { self.hasPanel(id, $0) }
            try outsidePanel(id, state: opened)
            _ = try waitForState { !self.hasPanel(id, $0) }
        }
        XCTAssertEqual(try read()["draft"] as? String, baseline["draft"] as? String)
    }
}
