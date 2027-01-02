import XCTest

/// New work's screen on the grouped home (`-screen groupedHome`), traced
/// (`HAPPY_COMPOSE_TRACE`): compose opens the New Tab page, and its Thread
/// new work, whose keyboard comes up with the push and is up as it ends,
/// as the legacy compose chat's does; a swipe back let go of keeps it up and in the composer; a
/// finished swipe and Back leave alike, to the New Tab page until a message is sent; new work is a task (no Bot for
/// now), which the first message makes; and what it will be sits in the middle of the
/// room between the bar and the composer, keyboard up or down. The legacy
/// account's compose (`-screen home`) is the same screen: the same push,
/// swipe and Back, with its computer and project in the middle instead.
@MainActor
final class NewWorkUITests: XCTestCase {
    private let app = XCUIApplication()
    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
    }

    /// The grouped home, or the legacy account's (`-screen home`), with one
    /// computer or two.
    private enum Home: Equatable { case grouped, legacy(machines: Int) }
    private var home = Home.grouped

    private func launch(_ home: Home = .grouped) {
        self.home = home
        switch home {
        case .grouped: app.launchArguments = ["-screen", "groupedHome"]
        case .legacy(let machines): app.launchArguments = ["-screen", "home", "-freshSettings"] + (machines > 1 ? ["-secondMachine"] : [])
        }
        app.launchEnvironment["HAPPY_COMPOSE_TRACE"] = "1"
        app.launch()
        addTeardownBlock { [app] in app.terminate() }
        XCTAssertTrue(atHome(timeout: 20))
    }

    /// Home is showing: its first row, or on the legacy one its switcher.
    private func atHome(timeout: TimeInterval = 10) -> Bool {
        home == .grouped ? row("Fix login crash").waitForExistence(timeout: timeout) : app.buttons["account-switcher"].waitForExistence(timeout: timeout)
    }

    private func row(_ label: String) -> XCUIElement { app.descendants(matching: .any)["row:space:\(label)"] }
    private func rows(_ label: String) -> Int { app.descendants(matching: .any).matching(identifier: "row:space:\(label)").count }
    /// The composer: on legacy's empty compose, its only text view.
    private var composer: XCUIElement { home == .grouped ? app.textViews["composer"] : app.textViews.firstMatch }
    private var trace: XCUIElement { app.otherElements["compose-trace"] }

    /// The trace's numbers, by name.
    private func traced() -> [String: String] {
        let value = trace.value as? String ?? ""
        var fields: [String: String] = [:]
        for part in value.split(separator: " ") {
            let pair = part.split(separator: "=", maxSplits: 1)
            if pair.count == 2 { fields[String(pair[0])] = String(pair[1]) }
        }
        return fields
    }

    /// Typed on the keyboard's own keys: `typeText` puts the simulator in
    /// its hardware keyboard's mode, which takes the on-screen keyboard
    /// down, as a person's typing never does.
    private func tapKeys(_ text: String) {
        for character in text {
            let key = app.keyboards.firstMatch.keys[character == " " ? "space" : String(character)]
            XCTAssertTrue(key.waitForExistence(timeout: 3), "no key \(character)")
            key.tap()
        }
    }

    /// Send, once the keyboard has settled: a tap on a button still
    /// riding the keyboard lands where it was.
    private func sendWhenStill() {
        let send = app.buttons["Send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        sleep(1)
        send.tap()
    }

    /// Compose, and on the grouped home, whose compose is a list, its
    /// Thread.
    private func compose() {
        let compose = app.buttons["compose"]
        XCTAssertTrue(compose.waitForExistence(timeout: 5))
        compose.tap()
        if home == .grouped {
            XCTAssertTrue(thread.waitForExistence(timeout: 10))
            sleep(1)
            thread.tap()
        }
        XCTAssertTrue(trace.waitForExistence(timeout: 10))
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
    }

    private var thread: XCUIElement { app.buttons["new-tab-thread"] }

    /// On the New Tab page, left before a message was sent, its keyboard
    /// down; then Back again, home.
    private func leavesByTheList(_ how: String) {
        XCTAssertTrue(thread.waitForExistence(timeout: 10), "\(how) didn't come back to the New Tab page")
        sleep(1)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard stayed up after \(how)")
        XCTAssertFalse(trace.exists)
        app.barButton.tap()
        XCTAssertTrue(row("Fix login crash").waitForExistence(timeout: 10), "Back from the New Tab page isn't home")
        sleep(1)
    }

    /// A swipe from the left edge across `fraction` of the screen, let go
    /// of at rest there.
    private func swipeBack(to fraction: CGFloat, hold: TimeInterval) {
        // An iPad's is its main panel's, beside the sidebar: from a little
        // inside it, as its very edge is the sidebar's.
        let screen = app.screen.frame
        let left = UIDevice.current.userInterfaceIdiom == .pad ? trace.frame.minX + 10 : screen.minX
        let width = screen.maxX - left
        // Let go short of half way it is cancelled by its points, not its
        // share: a third of an open Duo's window takes the system all the way.
        let across = fraction < 0.5 ? min(width * fraction, 120) : width * fraction
        let edge = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.45))
        let start = edge.withOffset(CGVector(dx: left - screen.minX + 2, dy: 0))
        let end = edge.withOffset(CGVector(dx: left - screen.minX + across, dy: 0))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: hold)
    }

    func testTheKeyboardComesUpWithThePush() throws {
        launch()
        try assertTheKeyboardComesUpWithThePush("new-work-open")
    }

    func testLegacyTheKeyboardComesUpWithThePush() throws {
        launch(.legacy(machines: 1))
        try assertTheKeyboardComesUpWithThePush("legacy-new-work-open")
    }

    private func assertTheKeyboardComesUpWithThePush(_ name: String) throws {
        compose()
        sleep(1)
        let fields = traced()
        capture(name)
        if isPad, home != .grouped {
            // Beside the sidebar it takes the main panel's place, with no
            // push: the keyboard is up, and the composer over it has the focus.
            let keyboard = app.keyboards.firstMatch
            XCTAssertTrue(keyboard.waitForExistence(timeout: 5), "no keyboard: \(fields)")
            XCTAssertEqual(fields["responder"], "composer")
            XCTAssertLessThanOrEqual(composer.frame.maxY, keyboard.frame.minY + 1, "the keyboard covers the composer")
            return
        }
        // On screen as the push ended, and on screen for part of it.
        let appeared = try XCTUnwrap(fields["appearKeyboard"].flatMap(Double.init), "the keyboard wasn't up as the push ended: \(fields)")
        XCTAssertLessThan(appeared, Double(app.windows.firstMatch.frame.height) - 200, "the keyboard was still coming up as the push ended: \(fields)")
        let pushFrames = Int(fields["pushFrames"] ?? "") ?? 0
        let keyboardFrames = Int(fields["pushKeyboardFrames"] ?? "") ?? 0
        XCTAssertGreaterThan(pushFrames, 5, "the push wasn't traced: \(fields)")
        XCTAssertGreaterThan(keyboardFrames, pushFrames / 4, "the keyboard came after the push: \(fields)")
        XCTAssertEqual(fields["responder"], "composer")
    }

    func testACancelledSwipeBackKeepsTheKeyboardAndTheFocus() {
        launch()
        assertACancelledSwipeBackKeepsTheKeyboardAndTheFocus("new-work-swipe-cancelled")
    }

    func testLegacyACancelledSwipeBackKeepsTheKeyboardAndTheFocus() throws {
        try XCTSkipIf(isPad, "an iPad's legacy new work is its main panel's root, with nothing under it to swipe back to")
        launch(.legacy(machines: 1))
        assertACancelledSwipeBackKeepsTheKeyboardAndTheFocus("legacy-new-work-swipe-cancelled")
    }

    private func assertACancelledSwipeBackKeepsTheKeyboardAndTheFocus(_ name: String) {
        compose()
        sleep(1)
        tapKeys("Kept")
        swipeBack(to: 0.3, hold: 0.4)
        sleep(1)
        XCTAssertTrue(composer.exists, "the swipe went back")
        let fields = traced()
        capture(name)
        XCTAssertGreaterThan(Int(fields["swipeFrames"] ?? "") ?? 0, 0, "no swipe was traced: \(fields)")
        XCTAssertGreaterThan(Int(fields["swipeX"] ?? "") ?? 0, 40, "the swipe didn't move the page: \(fields)")
        XCTAssertEqual(fields["swipeUnfocused"], "0", "the composer lost the focus on the way: \(fields)")
        // Only the swipe's first frame: UIKit then draws the keyboard with
        // the page, out of its own window, where the trace can't follow it.
        // That it is back afterwards is checked below.
        XCTAssertEqual(fields["swipeDrops"], "0", "the keyboard went or lost the composer during the swipe: \(fields)")
        XCTAssertEqual(fields["responder"], "composer", "the composer lost the keyboard: \(fields)")
        XCTAssertTrue(app.keyboards.firstMatch.exists)
        // Back over the keyboard, not under it.
        let keyboardTop = app.keyboards.firstMatch.frame.minY
        XCTAssertLessThanOrEqual(composer.frame.maxY, keyboardTop + 1, "the keyboard covers the composer: \(fields)")
        tapKeys(" on")
        XCTAssertEqual(composer.value as? String, "Kept on")
    }

    func testASwipeBackAndBackLeaveAlike() {
        launch()
        compose()
        sleep(1)
        tapKeys("Swiped")
        swipeBack(to: 0.95, hold: 0)
        leavesByTheList("the swipe")
        capture("new-work-swiped-home")

        compose()
        sleep(1)
        XCTAssertEqual(composer.value as? String, "Swiped", "the draft didn't come back")
        XCTAssertEqual(traced()["responder"], "composer", "reopened, the composer didn't take the keyboard")
        app.barButton.tap()
        leavesByTheList("Back")
        XCTAssertEqual(rows("New Task"), 0, "leaving made a task")
        XCTAssertEqual(rows("Swiped"), 0)
        capture("new-work-back-home")
    }

    /// Legacy's compose leaves the same way by either path; neither starts
    /// a session.
    func testLegacyASwipeBackAndBackLeaveAlike() {
        launch(.legacy(machines: 1))
        compose()
        sleep(1)
        tapKeys("Swiped")
        guard !isPad else { return assertAnIPadsDraftSurvivesAnotherSession() }
        swipeBack(to: 0.95, hold: 0)
        XCTAssertTrue(atHome(), "the swipe didn't go back")
        sleep(1)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard stayed up on home after the swipe")
        XCTAssertFalse(trace.exists)
        capture("legacy-new-work-swiped-home")

        compose()
        sleep(1)
        XCTAssertEqual(composer.value as? String, "Swiped", "the draft didn't come back")
        XCTAssertEqual(traced()["responder"], "composer", "reopened, the composer didn't take the keyboard")
        tapKeys(" and")
        app.barButton.tap()
        XCTAssertTrue(atHome())
        sleep(1)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard stayed up on home after Back")
        XCTAssertFalse(trace.exists)
        XCTAssertFalse(app.staticTexts["Swiped"].exists, "leaving started a session")
        XCTAssertFalse(app.staticTexts["Swiped and"].exists, "leaving started a session")
        capture("legacy-new-work-back-home")
    }

    /// An iPad's legacy new work is the main panel's root, with no way back:
    /// it is left for a session in the sidebar and come back to by compose.
    private func assertAnIPadsDraftSurvivesAnotherSession() {
        let session = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Release notes'")).firstMatch
        XCTAssertTrue(session.waitForExistence(timeout: 5))
        session.tap()
        XCTAssertTrue(trace.waitForNonExistence(timeout: 10), "the session didn't take new work's place")
        sleep(1)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard stayed up over the session")
        capture("legacy-new-work-left-on-ipad")
        compose()
        sleep(1)
        XCTAssertEqual(composer.value as? String, "Swiped", "the draft didn't come back")
        XCTAssertEqual(traced()["responder"], "composer", "reopened, the composer didn't take the keyboard")
        XCTAssertTrue(app.keyboards.firstMatch.exists)
        XCTAssertFalse(app.staticTexts["Swiped"].exists, "leaving started a session")
    }

    /// With a single computer the panel shows it and its most recent project.
    func testLegacyOneMachineShowsTheMachineAndItsFolder() {
        launch(.legacy(machines: 1))
        compose()
        sleep(1)
        let folder = app.buttons["new-work-folder"]
        XCTAssertTrue(folder.waitForExistence(timeout: 5))
        let machine = app.buttons["new-work-machine"]
        XCTAssertTrue(machine.exists)
        XCTAssertTrue((machine.value as? String)?.hasPrefix("Harness Mac") == true, machine.debugDescription)
        XCTAssertEqual(folder.value as? String, "~/happy")
        capture("legacy-new-work-one-machine")
        let fields = traced()
        assertLegacyPanelPlaced(fields)
    }

    /// Two computers: the computer is asked for, and the folder follows it.
    func testLegacyTwoMachinesAskTheMachineAndTheFolderFollows() {
        launch(.legacy(machines: 2))
        compose()
        sleep(1)
        let machine = app.buttons["new-work-machine"]
        let folder = app.buttons["new-work-folder"]
        XCTAssertTrue(machine.waitForExistence(timeout: 5))
        XCTAssertTrue(folder.exists)
        capture("legacy-new-work-two-machines")
        let fields = traced()
        assertLegacyPanelPlaced(fields)
        machine.tap()
        let studio = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Studio Mac'")).firstMatch
        XCTAssertTrue(studio.waitForExistence(timeout: 5), "the computers weren't offered")
        studio.tap()
        let followed = NSPredicate(format: "value == %@", "~/Developer/site")
        expectation(for: followed, evaluatedWith: folder)
        waitForExpectations(timeout: 5)
        XCTAssertTrue((machine.value as? String)?.hasPrefix("Studio Mac") == true, machine.debugDescription)
        capture("legacy-new-work-studio")
    }

    /// New work is a task, with no Task | Bot: no bot is made here for
    /// now (Kirill).
    func testNewWorkIsATaskAndOffersNoBot() {
        launch()
        // A task asks no name: its first message names it.
        compose()
        let name = app.textFields["new-work-name"]
        let art = app.descendants(matching: .any)["new-work-art"]
        XCTAssertTrue(art.waitForExistence(timeout: 5))
        XCTAssertFalse(app.segmentedControls["new-work-kind"].exists, "Task | Bot was offered")
        XCTAssertFalse(app.buttons["Bot"].exists, "Bot was offered")
        XCTAssertFalse(name.exists, "a task asks no name")
        XCTAssertEqual(traced()["responder"], "composer")
        capture("new-work-task-no-bot")
        composer.typeText("Audit the exports")
        sendWhenStill()
        XCTAssertTrue(app.navigationBars.staticTexts["Audit the exports"].waitForExistence(timeout: 10), "the task wasn't named by its first message")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard went down with the first message")
        XCTAssertFalse(art.isHittable, "the panel stayed up")
        capture("new-work-task")
        app.barButton.tap()
        XCTAssertTrue(row("Audit the exports").waitForExistence(timeout: 10))
        XCTAssertEqual(rows("New Task"), 0)
        XCTAssertEqual(rows("New Bot"), 0)
        capture("new-work-home")
    }

    /// Centred in the room between the bar and the composer, with the
    /// keyboard up and once it is down.
    func testThePanelIsCentredWithAndWithoutTheKeyboard() throws {
        launch()
        compose()
        sleep(1)
        let up = traced()
        capture("new-work-centred-keyboard")
        XCTAssertEqual(try XCTUnwrap(Double(up["panelOffset"] ?? "")), 0, accuracy: 0.5, "off centre with the keyboard up: \(up)")
        assertCentredOnScreen()

        // Down: dragged away over the empty transcript.
        let from = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
        from.press(forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)))
        let gone = NSPredicate(format: "exists == false")
        expectation(for: gone, evaluatedWith: app.keyboards.firstMatch)
        waitForExpectations(timeout: 5)
        sleep(1)
        let down = traced()
        capture("new-work-centred")
        XCTAssertEqual(down["responder"], "none")
        // What the trace measures the composer's ride from is where it stands.
        XCTAssertEqual(try XCTUnwrap(Double(down["composerBottom"] ?? "")), try XCTUnwrap(Double(down["composerRest"] ?? "")), accuracy: 0.5, "the composer doesn't rest where its layout says: \(down)")
        XCTAssertEqual(try XCTUnwrap(Double(down["panelOffset"] ?? "")), 0, accuracy: 0.5, "off centre with the keyboard down: \(down)")
        XCTAssertGreaterThan(Int(down["composerTop"] ?? "") ?? 0, Int(up["composerTop"] ?? "") ?? 0, "the composer didn't go down")
        assertCentredOnScreen()
    }

    /// Centred in its room where its height and 12 over and under it fit,
    /// on any device. Short of that (an open Duo with its keyboard up) the
    /// block keeps all it has and stands 12 over the composer, up under the
    /// bar (`NewWorkLayout(givingWay:)`).
    private func assertLegacyPanelPlaced(_ fields: [String: String], line: UInt = #line) {
        let offset = Double(fields["panelOffset"] ?? "") ?? .nan
        let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'new-work-' AND identifier != 'new-work-mode'")).allElementsBoundByIndex.map(\.frame)
        let foot = rows.map(\.maxY).max() ?? .nan, bar = Double(fields["barBottom"] ?? "") ?? .nan, composer = Double(fields["composerTop"] ?? "") ?? .nan
        let height = Double(fields["panelHeight"] ?? "") ?? .nan
        XCTAssertGreaterThan(height, 44, "no panel was measured: \(fields)", line: line)
        // The bar's foot and the composer's top are traced in whole points.
        if height + 24 > composer - bar + 1 {
            print("NEW-WORK legacy panel \(height) high doesn't fit \(composer - bar)")
            XCTAssertEqual(foot, composer - 12, accuracy: 1.5, "not just over the composer: \(fields)", line: line)
            XCTAssertGreaterThanOrEqual(rows.map(\.minY).min() ?? 0, bar - 0.5, "its first control is under the bar: \(fields)", line: line)
        } else {
            XCTAssertEqual(offset, 0, accuracy: 0.5, "off centre: \(fields)", line: line)
            assertCentredOnScreen(line: line)
        }
    }

    /// The panel's middle against the bar's foot and the composer's top,
    /// as the screen shows them.
    private func assertCentredOnScreen(line: UInt = #line) {
        // A task's block is its picture, where there is room, over the kind,
        // then a bot's room left empty: the screen shows only the first two.
        let panel = home == .grouped
            ? [app.descendants(matching: .any)["new-work-art"], app.segmentedControls["new-work-kind"]].filter(\.exists).map(\.frame).reduce(CGRect.null) { $0.union($1) }
            : [app.buttons["new-work-machine"], app.buttons["new-work-folder"]].filter(\.exists).map(\.frame).reduce(CGRect.null) { $0.union($1) }
        let bar = app.navigationBars.firstMatch.frame
        // Legacy's card is the composer text view's: its edge is the room's.
        let input = home == .grouped ? app.otherElements["input"].frame : composer.frame
        XCTAssertGreaterThan(panel.minY, bar.maxY, line: line)
        XCTAssertLessThan(panel.maxY, input.minY, line: line)
        // A legacy block's note runs under its rows, so the block's middle
        // is a little below theirs.
        let room = (bar.maxY + input.minY) / 2
        // The empty room isn't seen; `panelOffset` says the whole block is centred.
        guard home != .grouped else { return }
        XCTAssertEqual(panel.midY, room, accuracy: 40, "the panel isn't in the middle: \(panel) between \(bar.maxY) and \(input.minY)", line: line)
    }

    private func capture(_ name: String) {
        let screenshot = XCUIScreen.lit.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
