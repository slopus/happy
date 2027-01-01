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
}
