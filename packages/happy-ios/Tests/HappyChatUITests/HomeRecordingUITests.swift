import XCTest

/// Home's microphone in the toolbar (`-screen groupedHome`): the bar its
/// clock is written over comes in beside it, and a cancel's bin has its
/// place. A driver puts a spoken sentence in the harness's Documents and
/// names it in `RECORD_AUDIO`, and films it; without one there is nothing
/// to hear.
@MainActor
final class HomeRecordingUITests: XCTestCase {
    func testHeldSlidAwayAndLocked() throws {
        guard let audio = ProcessInfo.processInfo.environment["RECORD_AUDIO"] else { throw XCTSkip("no RECORD_AUDIO") }
        continueAfterFailure = false
        _ = skipsQuiescence
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome"] + (ProcessInfo.processInfo.environment["HAPPY_SEARCH_DARK"] == "1" ? ["-dark"] : [])
        app.launchEnvironment["HAPPY_DICTATION_AUDIO"] = audio
        app.launch()
        defer { app.terminate() }
        let record = app.buttons["record-button"].firstMatch
        XCTAssertTrue(record.waitForExistence(timeout: 20))
        sleep(2)
        // The system asks once.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        record.tap()
        for _ in 0..<2 {
            let allow = springboard.alerts.buttons.matching(NSPredicate(format: "label IN {'Allow', 'OK'}")).firstMatch
            if allow.waitForExistence(timeout: 3) { allow.tap() }
        }
        let cancel = app.buttons["record-cancel"]
        if cancel.waitForExistence(timeout: 1), cancel.isHittable { cancel.tap() }
        sleep(3)
        let place = record.frame
        let middle = record.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        // Held, then slid away.
        middle.press(forDuration: 1.5, thenDragTo: middle.withOffset(CGVector(dx: -190, dy: 0)), withVelocity: 300, thenHoldForDuration: 0.1)
        sleep(3)
        XCTAssertEqual(record.frame, place, "the microphone moved")
        XCTAssertTrue(app.buttons["compose"].isHittable)
        // Locked by a tap, then cancelled.
        middle.tap()
        sleep(2)
        XCTAssertTrue(cancel.waitForExistence(timeout: 3), "a tap didn't record")
        cancel.tap()
        sleep(3)
        XCTAssertEqual(record.frame, place)
        XCTAssertTrue(app.buttons["compose"].isHittable)
        XCTAssertTrue(app.searchFields["search-field"].isHittable)
    }
}
