import XCTest

/// Compose opening an empty conversation on both homes, traced frame by
/// frame (`HAPPY_COMPOSE_TRACE`, `ComposeTrace`): the push draws from its
/// first frame on and no frame after that comes late beyond a budget.
/// The agent home's compose opens the New Tab page, whose Thread opens new
/// work, as the legacy compose chat is opened: the keyboard comes up
/// before the push starts, and the push runs in its frame
/// (`KeyboardPush`), the composer riding the keyboard as drawn. Each is
/// opened twice: the first time in the process pays for the setup, the
/// second is warm.
///
/// The empty conversation's header is Back alone; new work's name comes
/// in with its first send. A conversation never has Compose: it is home's.
///
/// The display link runs at the simulator's 60 Hz; a frame is late past
/// 1.5 of its own duration.
@MainActor
final class ComposeOpenUITests: XCTestCase {
    private let app = XCUIApplication()

    /// The push's first drawn frame may have used up this much of it: one
    /// frame (UIKit's own setup of the push), not most of it.
    private let skippedBudget = 0.2
    /// The longest gap between two of the push's frames after its first,
    /// three 60 Hz frames.
    private let gapBudgetMs = 50.0
    /// How far the composer may stray from the keyboard's progress, warm.
    private let strayBudget = 4.0

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        // No waiting for the app to idle around taps, which reads its
        // accessibility tree on its main thread while the push runs.
        _ = skipsQuiescence
    }

    private var trace: XCUIElement { app.otherElements["compose-trace"] }

    private func traced() -> [String: String] {
        let value = trace.value as? String ?? ""
        var fields: [String: String] = [:]
        for part in value.split(separator: " ") {
            let pair = part.split(separator: "=", maxSplits: 1)
            if pair.count == 2 { fields[String(pair[0])] = String(pair[1]) }
        }
        return fields
    }

    private func launch(_ arguments: [String]) {
        app.launchArguments = arguments
        app.launchEnvironment["HAPPY_COMPOSE_TRACE"] = "1"
        app.launch()
        addTeardownBlock { [app] in app.terminate() }
        XCTAssertTrue(app.buttons["compose"].waitForExistence(timeout: 20))
        // Time for a profiler to attach (`HAPPY_PERF_WAIT`, seconds).
        if let wait = ProcessInfo.processInfo.environment["HAPPY_PERF_WAIT"].flatMap(Double.init) {
            Thread.sleep(forTimeInterval: wait)
        }
        sleep(1)
    }

    /// Compose tapped where it is, then nothing asked of the app until the
    /// push is long over.
    private func compose(thread: Bool = false) -> [String: String] {
        if thread {
            app.buttons["compose"].tap()
            XCTAssertTrue(app.buttons["new-tab-thread"].waitForExistence(timeout: 10))
            sleep(1)
        }
        let button = app.buttons[thread ? "new-tab-thread" : "compose"]
        XCTAssertTrue(button.waitForExistence(timeout: 10))
        button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        sleep(2)
        XCTAssertTrue(trace.waitForExistence(timeout: 10))
        let fields = traced()
        print("COMPOSEOPEN \(trace.value as? String ?? "")")
        return fields
    }

    private func back(thread: Bool = false) {
        app.barButton.tap()
        if thread {
            XCTAssertTrue(app.buttons["new-tab-thread"].waitForExistence(timeout: 10), "Back didn't come back to the New Tab page")
            sleep(1)
            app.barButton.tap()
        }
        XCTAssertTrue(app.buttons["compose"].waitForExistence(timeout: 10))
        sleep(1)
    }

    private func assertSmooth(_ fields: [String: String], warm: Bool, keyboard: Bool = true, _ label: String, line: UInt = #line) {
        let skipped = Double(fields["openSkipped"] ?? "") ?? 1
        let longest = Double(fields["openLongestMs"] ?? "") ?? .infinity
        let stray = Double(fields["openStray"] ?? "") ?? .infinity
        XCTAssertLessThanOrEqual(skipped, skippedBudget, "\(label): the push's first drawn frame was \(skipped) of the way in: \(fields)", line: line)
        XCTAssertLessThanOrEqual(longest, gapBudgetMs, "\(label): a frame of the push came \(longest) ms after the one before: \(fields)", line: line)
        if warm, keyboard {
            XCTAssertLessThanOrEqual(stray, strayBudget, "\(label): the composer left the keyboard by \(stray): \(fields)", line: line)
        }
        XCTAssertGreaterThan(Int(fields["openFrames"] ?? "") ?? 0, 15, "\(label): the push wasn't traced: \(fields)", line: line)
        let appeared = Double(fields["appearKeyboard"] ?? "") ?? .infinity
        if keyboard {
            XCTAssertEqual(fields["responder"], "composer", "\(label): the composer didn't take the keyboard: \(fields)", line: line)
            XCTAssertLessThan(appeared, Double(app.windows.firstMatch.frame.height) - 200, "\(label): the keyboard wasn't up as the push ended: \(fields)", line: line)
        } else {
            XCTAssertNotEqual(fields["responder"], "composer", "\(label): the composer took the keyboard: \(fields)", line: line)
            XCTAssertGreaterThanOrEqual(appeared, Double(app.windows.firstMatch.frame.height) - 200, "\(label): the keyboard came up: \(fields)", line: line)
            XCTAssertFalse(app.keyboards.firstMatch.exists, "\(label): the keyboard came up", line: line)
        }
    }

    /// Back alone: no name's capsule, no Compose.
    private func assertEmptyHeader(_ label: String, line: UInt = #line) {
        let bar = app.navigationBars.firstMatch
        XCTAssertTrue(app.backButton.exists, "\(label): no Back", line: line)
        XCTAssertFalse(bar.buttons["compose"].exists, "\(label): the empty conversation has Compose", line: line)
        XCTAssertFalse(app.otherElements["chat-capsule"].exists, "\(label): the empty conversation has a title", line: line)
    }

    func testAgentThreadOpensWithTheKeyboardInOneMotion() {
        launch(["-screen", "groupedHome"])
        let cold = compose(thread: true)
        assertSmooth(cold, warm: false, "cold")
        assertEmptyHeader("cold")
        back(thread: true)
        let warm = compose(thread: true)
        assertSmooth(warm, warm: true, "warm")
        assertEmptyHeader("warm")
    }

    func testLegacyComposeOpensWithTheKeyboardInOneMotion() {
        launch(["-screen", "home", "-freshSettings"])
        let cold = compose()
        guard app.hasDrawer else { return assertOpensInPlace(cold) }
        assertSmooth(cold, warm: false, "cold")
        assertEmptyHeader("cold")
        back()
        let warm = compose()
        assertSmooth(warm, warm: true, "warm")
        assertEmptyHeader("warm")
    }

    /// An iPad's legacy new work takes the panel beside home at once, as
    /// whatever home opens does (`ShellViewController.showInMain`): no push,
    /// the composer with the keyboard, home still there.
    private func assertOpensInPlace(_ fields: [String: String], line: UInt = #line) {
        XCTAssertEqual(fields["openFrames"], "0", "it moved in: \(fields)", line: line)
        XCTAssertEqual(fields["responder"], "composer", "the composer didn't take the keyboard: \(fields)", line: line)
        XCTAssertTrue(app.keyboards.firstMatch.exists, "no keyboard", line: line)
        XCTAssertLessThanOrEqual(app.textViews["composer"].frame.maxY, app.keyboards.firstMatch.frame.minY + 1, "the keyboard covers the composer", line: line)
        XCTAssertFalse(app.backButton.exists, "a panel's first page has Back", line: line)
        XCTAssertFalse(app.otherElements["chat-capsule"].exists, "the empty conversation has a title", line: line)
        XCTAssertTrue(app.buttons["account-switcher"].exists, "home isn't beside it", line: line)
    }

    /// New work's header is Back alone; its first send brings the name in,
    /// and no Compose. Light, or dark with `HAPPY_APPEARANCE=dark`.
    func testNewWorkHeaderComesInWithTheFirstSend() {
        let name = ProcessInfo.processInfo.environment["HAPPY_APPEARANCE"] ?? "light"
        launch(["-screen", "groupedHome", "-\(name)"])
        _ = compose(thread: true)
        assertEmptyHeader(name)
        capture("compose-empty-header-\(name)")
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 5))
        composer.tap()
        for character in "Audit exports" {
            let key = app.keyboards.firstMatch.keys[character == " " ? "space" : String(character)]
            XCTAssertTrue(key.waitForExistence(timeout: 3), "no key \(character)")
            key.tap()
        }
        let send = app.buttons["Send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        send.tap()
        XCTAssertTrue(app.otherElements["chat-capsule"].waitForExistence(timeout: 10), "the name didn't come in with the first send")
        XCTAssertFalse(app.navigationBars.firstMatch.buttons["compose"].waitForExistence(timeout: 2), "a conversation has Compose")
        sleep(1)
        capture("compose-header-after-send-\(name)")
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
