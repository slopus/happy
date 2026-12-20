import XCTest

/// The agent chat's composer on a phone (`-screen agentChat`): one row
/// while it is left alone, the full card once it is focused, holds text or
/// the transcript is scrolled back down to the newest row; there is no
/// button between the two. On an iPad the full card stays. Each step says
/// `COMPOSER_STEP <name>` so a recording can be cut by it.
@MainActor
final class ComposerOneRowUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = true
        _ = skipsQuiescence
        if !held { XCUIDevice.shared.orientation = .portrait }
    }

    override func tearDown() {
        if !held { XCUIDevice.shared.orientation = .portrait }
        super.tearDown()
    }

    private var held: Bool { name.contains("testAsHeld") }

    /// An iPad or an iPhone Duo open keeps the full card at rest.
    private var isLarge: Bool {
        let size = app.windows.firstMatch.frame.size
        return UIDevice.current.userInterfaceIdiom == .pad || min(size.width, size.height) >= 600
    }

    private func step(_ name: String) {
        print("COMPOSER_STEP \(name)")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func pause(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    /// The harness's probe (`chat-scroll-probe`) says the card's shape and
    /// frame: one read instead of a walk through every button.
    private func probe() -> [String: Any] {
        let element = app.otherElements["chat-scroll-probe"]
        guard element.exists, let text = element.value as? String, let data = text.data(using: .utf8),
              let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return value
    }

    private func isOneRow(_ composer: XCUIElement, _ name: String) -> Bool {
        let value = probe()
        let oneRow = value["composerOneRow"] as? Bool ?? false
        print("COMPOSER_FRAME \(name) card=\(value["card"] ?? "-") safeArea=\(value["safeArea"] ?? "-") keyboardTop=\(value["keyboardTop"] ?? "-") oneRow=\(oneRow)")
        return oneRow
    }

    private func expect(_ composer: XCUIElement, oneRow: Bool, _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        pause(0.6)
        XCTAssertEqual(isOneRow(composer, name), oneRow && !isLarge, "\(name): the card isn't \(oneRow && !isLarge ? "one row" : "full")", file: file, line: line)
        step(name)
    }

    private func dismissKeyboard() {
        // The keyboard dragged away with the transcript, as a person does:
        // from the transcript just above the card down past the screen's foot.
        let window = app.windows.firstMatch
        let composer = app.textViews["composer"]
        let top = max(window.frame.minY + 60, composer.frame.minY - 60)
        let start = window.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: window.frame.midX, dy: top))
        start.press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: window.frame.midX, dy: window.frame.maxY - 2)))
        pause(1)
        if app.keyboards.firstMatch.exists { print("COMPOSER_NOTE keyboard still up after the drag") }
    }

    private func run(orientation: UIDeviceOrientation?, _ tag: String) {
        if let orientation { XCUIDevice.shared.orientation = orientation }
        // A phone on its side has no room for the full card over the
        // keyboard: it stays one row while the keyboard is up.
        pause(1.5)
        let frame = app.windows.firstMatch.frame
        let shortWithKeyboard = frame.width > frame.height && frame.height < 500
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 30), "no composer")
        expect(composer, oneRow: true, "\(tag)-rest")

        composer.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "\(tag): no keyboard")
        expect(composer, oneRow: shortWithKeyboard, "\(tag)-focused")

        composer.typeText("Hello there")
        expect(composer, oneRow: shortWithKeyboard, "\(tag)-typed")

        dismissKeyboard()
        expect(composer, oneRow: false, "\(tag)-text-kept-open")

        // At the text's end, so the deletes take all of it.
        composer.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        pause(0.5)
        for _ in 0..<4 where !(composer.value as? String ?? "").isEmpty {
            composer.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 14))
            pause(0.4)
        }
        XCTAssertEqual(composer.value as? String ?? "", "", "\(tag): the text wasn't cleared")
        expect(composer, oneRow: shortWithKeyboard, "\(tag)-emptied-focused")

        dismissKeyboard()
        expect(composer, oneRow: true, "\(tag)-left-empty")

        // Back through the history, then down to the newest row again.
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
            .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)))
        pause(1)
        expect(composer, oneRow: true, "\(tag)-scrolled-away")
        for _ in 0..<3 {
            window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
                .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
            pause(0.5)
        }
        pause(1)
        expect(composer, oneRow: false, "\(tag)-scrolled-back")

        composer.tap()
        expect(composer, oneRow: shortWithKeyboard, "\(tag)-refocused")
        dismissKeyboard()
        expect(composer, oneRow: true, "\(tag)-done")
    }

    func testTheCardIsOneRowUntilItIsUsed() {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat"]
        app.launch()
        run(orientation: .portrait, "portrait")
        // Both sides: the cutout (or a Duo's bar) is on the other edge.
        run(orientation: .landscapeLeft, "landscape-left")
        run(orientation: .landscapeRight, "landscape-right")
        run(orientation: .portrait, "portrait-again")
    }

    /// As the device is held now (an iPhone Duo folded or open, turned by
    /// `hinge`, which XCUIDevice can't do).
    func testAsHeld() {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat"]
        app.launch()
        run(orientation: nil, ProcessInfo.processInfo.environment["COMPOSER_TAG"] ?? "held")
    }

    func testScrollBackOpensTheCard() {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat"]
        app.launch()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 30), "no composer")
        pause(2)
        let window = app.windows.firstMatch
        print("COMPOSER_NOTE drag away")
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
            .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)))
        pause(1)
        expect(composer, oneRow: true, "sb-away")
        for _ in 0..<3 {
            print("COMPOSER_NOTE drag back")
            window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
                .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
            pause(0.5)
        }
        pause(1)
        expect(composer, oneRow: false, "sb-back")
    }

    /// The swipe back started and let go, and the chat left, with the
    /// keyboard up and down.
    func testNavigatingAwayAndBack() {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "agentChat"]
        app.launch()
        let composer = app.textViews["composer"]
        let window = app.windows.firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 30), "no composer")
        expect(composer, oneRow: true, "nav-rest")

        // A short, slow edge swipe let go: the chat stays, its card as it was.
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.5))
            .press(forDuration: 0.3, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)), withVelocity: 150, thenHoldForDuration: 0.3)
        pause(1)
        XCTAssertTrue(composer.isHittable, "the short swipe back left the chat")
        expect(composer, oneRow: true, "nav-swipe-cancelled")

        composer.tap()
        pause(0.5)
        expect(composer, oneRow: false, "nav-focused")
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.5))
            .press(forDuration: 0.3, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)), withVelocity: 150, thenHoldForDuration: 0.3)
        pause(1)
        XCTAssertTrue(composer.isHittable, "the short swipe back left the chat")
        expect(composer, oneRow: false, "nav-swipe-cancelled-focused")

        // All the way: the chat goes, and the keyboard with it.
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
        pause(1.5)
        step("nav-popped")
        XCTAssertFalse(composer.exists && composer.isHittable, "the swipe back didn't leave the chat")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard outlived the chat")
    }
}
