import XCTest

/// Drives the app against a local happy-cluster (`-screen live`, Harness/LiveClusterHarness.swift)
/// from a script, for end-to-end checks no fixture can stand in for: another person acts on the
/// server between steps (the gym's CLI) and this one taps, types and records what it saw.
///
/// `HAPPY_LIVE_SCRIPT` (`TEST_RUNNER_HAPPY_LIVE_SCRIPT` through xcodebuild) names a JSON file:
/// `{ "arguments": [...], "out": "<dir>", "steps": [...] }`. Each step is one object:
/// `{"tap": "<identifier or label>"}`, `{"tapAt": [x, y]}` (points in the window),
/// `{"hold": "<identifier or label>"}`, `{"drag": "<from>", "to": "<onto>"}` (held, then carried), `{"type": "<text>"}`, `{"wait": "<identifier or label>"}`,
/// `{"gone": "<identifier or label>"}`, `{"sleep": <seconds>}`, `{"shot": "<name>"}`,
/// `{"tree": "<name>"}` (the accessibility tree, as a missing element writes it too),
/// `{"swipe": "up" | "down" | "left" | "right"}`, `{"run": "<shell line>"}` (written to
/// `<out>/pending` and waited for: the host runs it and removes the file),
/// `{"background": "<shell line>"}` (the app away while the host runs it, then back),
/// `{"relaunch": "<shell line>"}` (the app ended while the host runs it, then launched anew), and
/// `{"record": "start" | "stop"}` (the host records the screen while `<out>/recording` exists).
/// Unset, the test is skipped: it is a tool, not part of the suite.
@MainActor
final class LiveDriverUITests: XCTestCase {
    func testRunLiveScript() throws {
        guard let path = ProcessInfo.processInfo.environment["HAPPY_LIVE_SCRIPT"] else { throw XCTSkip("no HAPPY_LIVE_SCRIPT") }
        continueAfterFailure = false
        let script = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as! [String: Any]
        let out = URL(fileURLWithPath: script["out"] as! String)
        try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        let app = XCUIApplication()
        app.launchArguments = script["arguments"] as? [String] ?? []
        app.launch()
        var log: [String] = []
        defer { try? log.joined(separator: "\n").write(to: out.appendingPathComponent("log.txt"), atomically: true, encoding: .utf8) }
        for (index, step) in (script["steps"] as? [[String: Any]] ?? []).enumerated() {
            log.append("\(index): \(step)")
            if let name = step["tap"] as? String { try find(app, name).tap() }
            if let point = step["tapAt"] as? [Double] {
                app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point[0], dy: point[1])).tap()
            }
            if let name = step["button"] as? String {
                let button = app.buttons.matching(NSPredicate(format: "label == %@", name)).element(boundBy: max(0, app.buttons.matching(NSPredicate(format: "label == %@", name)).count - 1))
                _ = button.waitForExistence(timeout: 10)
                button.tap()
            }
            if let name = step["toggle"] as? String { app.switches.matching(NSPredicate(format: "label == %@", name)).firstMatch.tap() }
            if let name = step["hold"] as? String { try find(app, name).press(forDuration: 1.0) }
            if let point = step["holdAt"] as? [Double] {
                app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point[0], dy: point[1])).press(forDuration: 1.0)
            }
            if let name = step["drag"] as? String, let onto = step["to"] as? String {
                try find(app, name).press(forDuration: 0.8, thenDragTo: try find(app, onto), withVelocity: .slow, thenHoldForDuration: 0.6)
            }
            if let text = step["type"] as? String { app.typeText(text) }
            if let name = step["wait"] as? String { _ = try find(app, name, timeout: step["timeout"] as? Double ?? 20) }
            if let name = step["gone"] as? String {
                let element = match(app, name)
                let deadline = Date().addingTimeInterval(step["timeout"] as? Double ?? 20)
                while element.exists, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
                XCTAssertFalse(element.exists, "\(name) is still there")
            }
            if let name = step["tree"] as? String {
                try app.debugDescription.write(to: out.appendingPathComponent("\(name).txt"), atomically: true, encoding: .utf8)
            }
            if let seconds = step["sleep"] as? Double { Thread.sleep(forTimeInterval: seconds) }
            if let name = step["shot"] as? String {
                try XCUIScreen.main.screenshot().pngRepresentation.write(to: out.appendingPathComponent("\(name).png"))
            }
            if let direction = step["swipe"] as? String {
                switch direction {
                case "up": app.screen.swipeUp()
                case "down": app.screen.swipeDown()
                case "left": app.screen.swipeLeft()
                default: app.screen.swipeRight()
                }
            }
            if let line = step["run"] as? String { try handOff(line, file: out.appendingPathComponent("pending")) }
            if let line = step["background"] as? String {
                XCUIDevice.shared.press(.home)
                Thread.sleep(forTimeInterval: 3)
                try handOff(line, file: out.appendingPathComponent("pending"))
                app.activate()
                Thread.sleep(forTimeInterval: 3)
            }
            if let line = step["relaunch"] as? String {
                app.terminate()
                try handOff(line, file: out.appendingPathComponent("pending"))
                app.launch()
            }
            if let record = step["record"] as? String {
                let marker = out.appendingPathComponent("recording")
                if record == "start" {
                    try Data().write(to: marker)
                    Thread.sleep(forTimeInterval: 1.5)
                } else {
                    try? FileManager.default.removeItem(at: marker)
                    Thread.sleep(forTimeInterval: 1.5)
                }
            }
        }
        log.append("done")
    }

    private func match(_ app: XCUIApplication, _ name: String) -> XCUIElement {
        let byId = app.descendants(matching: .any).matching(identifier: name).firstMatch
        if byId.exists { return byId }
        return app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", name)).firstMatch
    }

    private func find(_ app: XCUIApplication, _ name: String, timeout: Double = 20) throws -> XCUIElement {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let element = match(app, name)
            if element.exists { return element }
            Thread.sleep(forTimeInterval: 0.25)
        }
        if let out = ProcessInfo.processInfo.environment["HAPPY_LIVE_SCRIPT"].map({ URL(fileURLWithPath: $0).deletingLastPathComponent() }) {
            try? app.debugDescription.write(to: out.appendingPathComponent("tree.txt"), atomically: true, encoding: .utf8)
        }
        XCTFail("no \(name)")
        throw XCTSkip("no \(name)")
    }

    /// The host runs `line` (another person's action on the server) and removes the file.
    private func handOff(_ line: String, file: URL) throws {
        try line.write(to: file, atomically: true, encoding: .utf8)
        let deadline = Date().addingTimeInterval(120)
        while FileManager.default.fileExists(atPath: file.path), Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path), "the host never ran \(line)")
    }
}
