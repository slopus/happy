import XCTest

/// The effort list's Speed and Harness sections and Ruflo's chip, in a
/// chat on the grouped home (`-screen groupedHome -routeSpeeds`), whose
/// computer serves made-up models: Codex three ways (two with Fast) and
/// Claude two ways (neither). Fast is picked and shows on the chip; a
/// harness without it goes back to Standard and says so; a route without
/// Fast says so, dimmed; Ruflo's chip is Off and its On can't be picked,
/// saying why, and Settings › Ruflo's main switch changes the why. Light
/// and dark. With `HAPPY_PREVIEW_DIR` set, it writes the screens.
@MainActor
final class RouteSpeedUITests: XCTestCase {
    private let app = XCUIApplication()
    private var look = "light"

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
    }

    func testLight() { run(dark: false) }
    func testDark() { run(dark: true) }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = "\(name)-\(look)"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name)-\(look).png"))
        }
    }

    private func chip(_ kind: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(kind): ")).firstMatch
    }

    private func panel(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id] }

    private func row(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label BEGINSWITH %@", "picker-row:", label)).firstMatch
    }

    private func until(_ seconds: TimeInterval, _ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline { if condition() { return true }; Thread.sleep(forTimeInterval: 0.2) }
        return condition()
    }

    private func open(_ chip: XCUIElement, _ id: String) {
        XCTAssertTrue(chip.waitForExistence(timeout: 10), "no \(chip)")
        chip.tap()
        XCTAssertTrue(panel(id).waitForExistence(timeout: 3), "\(chip) opened no \(id)")
        Thread.sleep(forTimeInterval: 1)
    }

    private func closePanel(_ id: String) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
        XCTAssertTrue(until(3) { !self.panel(id).exists }, "\(id) stayed up")
        Thread.sleep(forTimeInterval: 0.5)
    }

    /// A place in the drawer (Settings, Home), or Settings from home's bar
    /// where there is no drawer.
    private func go(_ place: String) {
        let drawer = app.buttons["drawer-menu"]
        if drawer.waitForExistence(timeout: 5) {
            drawer.tap()
            let row = app.descendants(matching: .any)["row:space:\(place)"]
            XCTAssertTrue(row.waitForExistence(timeout: 5), "the drawer has no \(place)")
            row.tap()
        } else if place == "Settings" {
            app.buttons["settings"].tap()
        }
        Thread.sleep(forTimeInterval: 1)
    }

    private func run(dark: Bool) {
        look = dark ? "dark" : "light"
        app.launchArguments = ["-screen", "groupedHome", "-routeSpeeds", "-openChat", "landing-agent", dark ? "-dark" : "-light"]
        app.launch()
        addTeardownBlock { [app] in app.terminate() }

        // The composer: Ruflo · Off before the model, which is as it was.
        let ruflo = app.buttons["Ruflo: Off"]
        XCTAssertTrue(ruflo.waitForExistence(timeout: 20), "no Ruflo chip")
        let model = chip("Model")
        XCTAssertTrue(model.waitForExistence(timeout: 5))
        XCTAssertEqual(model.label, "Model: GPT-6.2 Sol")
        XCTAssertLessThanOrEqual(ruflo.frame.maxX, model.frame.minX, "Ruflo isn't before the model")
        let effort = chip("Effort and speed")
        XCTAssertTrue(effort.waitForExistence(timeout: 5))
        // Whatever the conversation's effort is, its speed is Standard.
        let level = String(effort.label.dropFirst("Effort and speed: ".count))
        XCTAssertFalse(level.contains("·"), effort.label)
        Thread.sleep(forTimeInterval: 1)
        keep("composer")

        // Effort, Speed and Harness: each route with its speeds.
        open(effort, "picker-efforts")
        XCTAssertTrue(panel("picker-heading:Speed").exists)
        XCTAssertTrue(panel("picker-heading:Harness").exists)
        XCTAssertTrue(row("Standard").isSelected)
        XCTAssertEqual(row("Happy Agent · OpenAI").label, "Happy Agent · OpenAI, Standard · Fast")
        XCTAssertEqual(row("Codex CLI · OpenAI").label, "Codex CLI · OpenAI, Standard · Fast")
        XCTAssertEqual(row("OpenCode · OpenAI").label, "OpenCode · OpenAI, Standard")
        keep("effort-speed-harness")
        row("Fast").tap()
        XCTAssertTrue(until(3) { !self.panel("picker-efforts").exists }, "a speed pick left the list up")
        XCTAssertTrue(until(3) { effort.label == "Effort and speed: \(level) · Fast" }, "the chip says \(effort.label)")
        Thread.sleep(forTimeInterval: 1)
        keep("fast-picked")

        // A harness without Fast: back to Standard, said at the list's top.
        open(effort, "picker-efforts")
        row("OpenCode · OpenAI").tap()
        let notice = app.descendants(matching: .any)["Fast isn't offered on OpenCode · OpenAI. Using Standard."]
        XCTAssertTrue(notice.waitForExistence(timeout: 3), "no notice")
        XCTAssertTrue(panel("picker-efforts").exists, "taking a harness closed the list")
        XCTAssertTrue(row("OpenCode · OpenAI").isSelected)
        XCTAssertTrue(until(3) { self.chip("Effort").label == "Effort: \(level)" }, "the chip kept Fast")
        Thread.sleep(forTimeInterval: 1)
        keep("fast-fallback")
        closePanel("picker-efforts")

        // Claude: a route without Fast says so, dimmed; the chip doesn't.
        open(model, "picker-models")
        row("Opus 5.5").tap()
        XCTAssertTrue(until(3) { model.label == "Model: Opus 5.5" })
        let claudeEffort = chip("Effort")
        open(claudeEffort, "picker-efforts")
        row("Claude Code · OmniRoute").tap()
        XCTAssertTrue(until(3) { self.row("Claude Code · OmniRoute").isSelected })
        let dimmed = row("Speed · Standard")
        XCTAssertTrue(dimmed.exists, "no dimmed speed line")
        XCTAssertFalse(dimmed.isEnabled)
        XCTAssertEqual(dimmed.label, "Speed · Standard, Fast isn't offered here")
        XCTAssertFalse(claudeEffort.label.contains("·"), "the chip changed: \(claudeEffort.label)")
        Thread.sleep(forTimeInterval: 1)
        keep("omniroute-effort")
        closePanel("picker-efforts")

        // Ruflo: Off, and On can't be picked while Settings has it off.
        open(ruflo, "picker-ruflo")
        XCTAssertTrue(row("Off").isSelected)
        XCTAssertFalse(row("On").isEnabled)
        XCTAssertEqual(row("On").label, "On, turned off in Settings")
        XCTAssertTrue(app.descendants(matching: .any)["Ruflo is an optional orchestration engine, not a model. It never changes model, effort, speed, or account."].exists)
        keep("ruflo-menu")
        closePanel("picker-ruflo")
        XCTAssertEqual(model.label, "Model: Opus 5.5", "Ruflo changed the model")

        // Settings › Ruflo: off by default; on, the chip says why On still can't be.
        app.buttons["Back"].tap()
        go("Settings")
        let rufloRow = app.descendants(matching: .any)["settings:ruflo"]
        XCTAssertTrue(rufloRow.waitForExistence(timeout: 5), "Settings has no Ruflo")
        XCTAssertTrue(rufloRow.label.contains("Off"), rufloRow.label)
        rufloRow.tap()
        let main = app.switches["settings-toggle:ruflo-enabled"]
        XCTAssertTrue(main.waitForExistence(timeout: 5))
        XCTAssertEqual(main.value as? String, "0")
        for (id, value) in [("ruflo-agents", "4"), ("ruflo-usage", "Standard rate only · stop at limit"), ("ruflo-projects", "None selected"), ("ruflo-off", "Keep work and checkpoints · resume natively")] {
            XCTAssertTrue(app.descendants(matching: .any)["settings:\(id)"].label.contains(value), id)
        }
        Thread.sleep(forTimeInterval: 1)
        keep("settings-ruflo-off")
        main.tap()
        XCTAssertTrue(until(3) { main.value as? String == "1" })
        Thread.sleep(forTimeInterval: 1)
        keep("settings-ruflo-on")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(until(3) { rufloRow.label.contains("On") }, rufloRow.label)
        go("Home")

        let landing = app.descendants(matching: .any)["row:space:Landing page copy"]
        XCTAssertTrue(landing.waitForExistence(timeout: 5))
        landing.tap()
        XCTAssertTrue(ruflo.waitForExistence(timeout: 10), "the chip isn't Off")
        open(ruflo, "picker-ruflo")
        XCTAssertFalse(row("On").isEnabled, "On was offered with no Ruflo to run")
        XCTAssertEqual(row("On").label, "On, not available on this computer")
        keep("ruflo-menu-main-on")
        closePanel("picker-ruflo")
    }
}
