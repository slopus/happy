import XCTest
// TEMPORARY: which heights of the call bar answer a tap, on End and on Mute.
final class ZZCallSweep: XCTestCase {
    @MainActor private func start(_ sheet: Bool) -> (XCUIApplication, XCUIElement) {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "split", "-agent"] + (sheet ? ["-callSheet"] : [])
        app.launchEnvironment = ["HAPPY_CALL_FIXTURE": "listening", "HAPPY_CALL_DELAY": "0.3"]
        app.launch()
        XCTAssertTrue(app.buttons["call-end"].waitForExistence(timeout: 10))
        let said = sheet ? app.descendants(matching: .any)["call-bar-echo"] : app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Voice call'")).firstMatch
        if sheet { XCTAssertTrue(said.waitForExistence(timeout: 10)) }
        sleep(2)
        return (app, said)
    }
    @MainActor private func sweep(_ sheet: Bool) {
        let place = sheet ? "sheet" : "home", dir = ProcessInfo.processInfo.environment["SHOT_DIR"]
        XCUIDevice.shared.orientation = .portrait
        var (app, said) = start(sheet)
        if let dir { try? XCUIScreen.lit.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("bar-\(place).png")) }
        let bars = app.navigationBars.allElementsBoundByIndex.map { "\($0.identifier) \($0.frame)" }
        let height: CGFloat
        if sheet { height = said.frame.maxY } else { height = app.buttons["call-end"].frame.maxY }
        print("[sweep] \(place) bar \(height) nav \(bars) text \(said.label)")
        var heights = Array(stride(from: 4, to: height, by: 4)); heights.append(height - 12)
        let mid: (mute: CGFloat, end: CGFloat) = (22, app.screen.frame.maxX - 22)
        for y in heights {
            let muted = said.label.contains("Muted") || said.label.contains("muted")
            app.point(mid.mute, y).tap()
            sleep(1)
            let now = said.label.contains("Muted") || said.label.contains("muted")
            print("[sweep] \(place) mute \(y) \(now != muted ? "ANSWERS" : "nothing")")
        }
        for y in heights {
            app.point(mid.end, y).tap()
            let gone = said.waitForNonExistence(timeout: 2)
            print("[sweep] \(place) end \(y) \(gone ? "ANSWERS" : "nothing")")
            if gone { app.terminate(); (app, said) = start(sheet) }
        }
    }
    @MainActor func testHome() { sweep(false) }
    @MainActor func testSheet() { sweep(true) }
    /// The same held drags on UIKit's own scroll view.
    @MainActor func testPlainScroll() {
        let app = XCUIApplication(); app.launchArguments = ["-plainScroll"]; app.launch(); sleep(4)
        let height = app.windows.firstMatch.frame.height, near = 0.6 - max(0.06, 72 / height)
        for (from, to) in [(0.6, near), (near, 0.6), (0.6, near), (near, 0.6)] {
            app.point(170, height * from).press(forDuration: 0.05, thenDragTo: app.point(170, height * to), withVelocity: 300, thenHoldForDuration: 0.3)
            sleep(1)
        }
    }
    /// Held drags whose last move is fast, on both lists, held longer and longer.
    @MainActor private func held(_ name: String, _ arguments: [String], _ labels: [String]) {
        let app = XCUIApplication(); app.launchArguments = arguments; app.launch(); sleep(4)
        let height = app.windows.firstMatch.frame.height
        for hold in [0.3, 1.0] { for speed in [300, 600, 1000] as [CGFloat] { for round in 0..<2 {
            func place() -> CGFloat { for l in labels { let e = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", l)).firstMatch; if e.exists { return e.frame.minY } }; return .nan }
            let before = place()
            app.point(170, height * (round == 0 ? 0.6 : 0.4)).press(forDuration: 0.05, thenDragTo: app.point(170, height * (round == 0 ? 0.4 : 0.6)), withVelocity: XCUIGestureVelocity(rawValue: speed), thenHoldForDuration: hold)
            sleep(2)
            print("[held] \(name) hold \(hold) speed \(speed) finger \(height * (round == 0 ? -0.2 : 0.2)) moved \(place() - before)")
        } } }
    }
    @MainActor func testHeldOurs() { held("ours", ["-screen", "home", "-sessionCount", "40"], ["Session 30", "Session 36"]) }
    @MainActor func testHeldUIKit() { held("uikit", ["-plainScroll"], ["Row 5"]) }
    /// The test's drag at speeds that leave the last move about 250, on both.
    @MainActor private func edge(_ name: String, _ arguments: [String]) {
        let app = XCUIApplication(); app.launchArguments = arguments; app.launch(); sleep(4)
        let height = app.windows.firstMatch.frame.height, near = 0.6 - max(0.06, 72 / height)
        for speed in stride(from: CGFloat(320), through: 520, by: 20) {
            for (from, to) in [(0.6, near), (near, 0.6)] {
                app.point(170, height * from).press(forDuration: 0.05, thenDragTo: app.point(170, height * to), withVelocity: XCUIGestureVelocity(rawValue: speed), thenHoldForDuration: 0.3)
                sleep(2)
            }
        }
    }
    @MainActor func testEdgeUIKit() { edge("uikit", ["-plainScroll"]) }
}
