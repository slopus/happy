import XCTest

/// The call's bar stays above a sheet the app presents: VoiceOver finds its
/// buttons there, a tap on End reaches it, and the sheet takes back its
/// full height once the bar is gone. A drawn call (`HAPPY_CALL_FIXTURE`),
/// no provider.
final class CallBarOverSheetUITests: XCTestCase {
    @MainActor
    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// The sheet's card: the topmost element inset from the screen's sides
    /// as a card is; an iPad's stands in the screen's middle.
    @MainActor
    private func cardFrame(_ app: XCUIApplication) throws -> CGRect {
        var found = CGRect.null
        let pad = UIDevice.current.userInterfaceIdiom == .pad, middle = app.screen.frame.midX
        func walk(_ element: XCUIElementSnapshot) {
            let frame = element.frame
            let inset = pad ? abs(frame.midX - middle) < 1 && frame.minX > 4 : frame.minX > 4 && frame.minX < 20
            if inset, frame.width > 300, frame.minY > 1, found.isNull || frame.minY < found.minY { found = frame }
            element.children.forEach(walk)
        }
        walk(try app.snapshot())
        XCTAssertFalse(found.isNull, "no card found")
        return found
    }

    @MainActor
    func testTheBarIsReachableAboveASheetAndEndsTheCall() throws {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "split", "-agent", "-callSheet"]
        app.launchEnvironment = ["HAPPY_CALL_FIXTURE": "listening", "HAPPY_CALL_DELAY": "0.3"]
        app.launch()
        XCTAssertTrue(app.buttons["call-end"].waitForExistence(timeout: 10))
        keep("bar-over-home")
        // What VoiceOver is given over home: one summary that says the
        // state and the clock, and two buttons with room for a finger.
        let summary = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Voice call'")).firstMatch
        XCTAssertTrue(summary.exists)
        XCTAssertTrue(summary.label.contains("Listening"), summary.label)
        // The navigation bar can also offer an “End call” action.
        for (id, name) in [("call-mute", "Mute microphone"), ("call-end", "End call")] {
            let button = app.buttons[id]
            XCTAssertTrue(button.exists, name)
            XCTAssertEqual(button.label, name)
            XCTAssertGreaterThanOrEqual(button.frame.width, 44, name)
        }
        // Beside an open Duo's side bar, End stands short of the bar's end.
        let end = app.buttons["call-end"].frame, mute = app.buttons["call-mute"].frame
        // The sheet is up: UIKit no longer reads the bar's window, so the
        // sheet carries its echo, one element at the bar's place.
        let echo = app.descendants(matching: .any)["call-bar-echo"]
        XCTAssertTrue(echo.waitForExistence(timeout: 10))
        sleep(2)
        XCTAssertTrue(echo.label.hasPrefix("Voice call"), echo.label)
        let bar = echo.frame
        XCTAssertEqual(bar.minY, 0, accuracy: 1)
        // Each button takes a touch over the whole bar's height, so a bar
        // of 40 points (`CallBarLayout`: upright beside the Duo's side bar,
        // as Telegram's) has buttons of 40.
        for (name, button) in [("Mute microphone", mute), ("End call", end)] {
            XCTAssertGreaterThanOrEqual(button.height, min(44, bar.height), "\(name) in \(bar)")
            XCTAssertEqual(button.maxY, bar.maxY, accuracy: 1, "\(name) reaches the bar's foot")
        }
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "call-bar-echo").count, 1, "one bar for VoiceOver")
        keep("bar-over-sheet")
        let sheetTop = app.navigationBars.allElementsBoundByIndex.map { $0.frame.minY }.max() ?? 0
        let card = try cardFrame(app)
        XCTAssertGreaterThanOrEqual(card.minY, bar.maxY, "the sheet's card starts below the bar")
        XCTAssertGreaterThanOrEqual(sheetTop, bar.maxY, "the sheet's bar starts below the call's")
        print("[call-sheet] bar \(bar) card \(card) sheetNavTop \(sheetTop)")
        // Taps on the icons themselves, in the row under the status bar,
        // whose touches are the system's, reach the bar above the sheet.
        func tap(_ button: CGRect) { app.point(button.midX, bar.maxY - 12).tap() }
        tap(mute)
        let muted = NSPredicate(format: "label CONTAINS 'Muted'")
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: muted, evaluatedWith: echo)], timeout: 5), .completed, "Mute's icon: \(echo.label)")
        tap(end)
        XCTAssertTrue(echo.waitForNonExistence(timeout: 5))
        sleep(1)
        keep("sheet-after-hang-up")
        let restored = app.navigationBars.allElementsBoundByIndex.map { $0.frame.minY }.max() ?? 0
        let grown = try cardFrame(app)
        print("[call-sheet] after card \(grown) sheetNavTop \(restored)")
        XCTAssertLessThan(restored, sheetTop, "the sheet grows back once the bar is gone")
        XCTAssertFalse(app.buttons["End call"].exists)
    }
}
