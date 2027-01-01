import XCTest

/// The legacy chat's header is Back, the name, and Compose; the name opens
/// the session's info, where its permission mode now is. A local fixture,
/// so it needs no external connection.
@MainActor
final class NativeHeaderMenuUITests: XCTestCase {
    func testLegacyHeaderIsBackTitleAndCompose() throws {
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["-fixture", "long", "-composerKeyboardProbe", "-composerProbeDraft", "Native toolbar keeps this draft.", "-composerProbeRange", "6,10"]
        app.launch()
        defer { app.terminate() }
        let editor = app.textViews.firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 15))
        editor.tap()
        editor.typeText("Native toolbar keeps this draft.")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        let probe = app.otherElements["composer-keyboard-probe"]
        XCTAssertTrue(probe.waitForExistence(timeout: 5))
        func state() throws -> String {
            let value = try XCTUnwrap(probe.value as? String)
            var current = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: Any])
            current.removeValue(forKey: "frames")
            return String(data: try JSONSerialization.data(withJSONObject: current, options: .sortedKeys), encoding: .utf8)!
        }
        let before = try state()
        print("NATIVE_LEGACY_MENU_BEFORE \(before)")
        print("NATIVE_LEGACY_MENU_VIDEO_BEGIN")
        Thread.sleep(forTimeInterval: 2)

        // Back and the name, in every build: no Compose (home's alone), no
        // More, no fixtures.
        let bar = app.navigationBars.firstMatch
        XCTAssertFalse(app.buttons["compose"].exists)
        XCTAssertFalse(app.buttons["chat-more"].exists)
        XCTAssertFalse(bar.buttons["Fixture chats"].exists)
        let title = bar.descendants(matching: .any)["chat-title"]
        XCTAssertTrue(title.exists)
        let back = bar.buttons.element(boundBy: 0)
        let others = bar.buttons.allElementsBoundByIndex.filter { ![back.identifier, "chat-title"].contains($0.identifier) && $0.frame != back.frame }
        XCTAssertEqual(others.map(\.label), [], "more than Back and the name")
        keep("legacy header")

        // The name opens the session's info, where the permission mode is
        // (its row and picks: HostedSessionInfoTests, as this fixture's
        // session has no stored record for the info to read); Back keeps
        // the draft.
        title.tap()
        let info = app.otherElements["session-info"]
        XCTAssertTrue(info.waitForExistence(timeout: 5), "the name opened no session info")
        XCTAssertTrue(info.descendants(matching: .any)["profile-section:session-info-load-status"].waitForExistence(timeout: 5),
                      "the fixture has no stored session and should show its load status")
        keep("legacy info")
        app.barButton.tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        XCTAssertEqual(editor.value as? String, "Native toolbar keeps this draft.")
        keep("legacy back with the draft")
        print("NATIVE_LEGACY_MENU_SELECTED \(try state())")
        print("NATIVE_LEGACY_MENU_VIDEO_END")
    }

    private func keep(_ name: String) {
        let image = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
        Thread.sleep(forTimeInterval: 0.6)
    }

    func testWideCodeKeepsHorizontalMotionAndAllowsTheNativeEdgePop() throws {
        continueAfterFailure = false
        _ = skipsQuiescence
        addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
        for (name, orientation) in [("portrait", UIDeviceOrientation.portrait), ("landscape", .landscapeLeft)] {
            for keyboardUp in [false, true] {
                XCUIDevice.shared.orientation = orientation
                let app = XCUIApplication()
                app.launchArguments = ["-fixture", "markdown", "-qa-wide-code", "-composerKeyboardProbe"]
                let revealCode = orientation.isLandscape && keyboardUp
                if revealCode { app.launchArguments.append("-noKeyboardPredictions") }
                app.launch()
                let editor = app.textViews.firstMatch
                XCTAssertTrue(editor.waitForExistence(timeout: 15))
                // An open Duo is on its side, and doesn't turn for XCTest.
                XCTAssertEqual(app.screen.frame.width > app.screen.frame.height, orientation.isLandscape || app.liesOnItsSide, "unexpected \(name) geometry: \(app.screen.frame)")
                if keyboardUp {
                    editor.tap()
                    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
                    if revealCode {
                        // The last line is under the bar on a landscape phone.
                        // Short pulls bring it into the strip above the composer
                        // without dismissing the keyboard as one long pull would.
                        let bar = app.navigationBars.firstMatch.frame
                        let start = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.screen.frame.midX, dy: bar.maxY + 6))
                        for _ in 0..<4 {
                            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: 28)), withVelocity: 170, thenHoldForDuration: 0.3)
                        }
                        XCTAssertTrue(app.keyboards.firstMatch.exists)
                    }
                }
                func scroller() throws -> [String: Any] {
                    let probe = app.otherElements["composer-keyboard-probe"]
                    XCTAssertTrue(probe.waitForExistence(timeout: 5))
                    for _ in 0..<40 {
                        let value = try XCTUnwrap(probe.value as? String)
                        let state = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: Any])
                        if let scroll = (state["horizontalScrollers"] as? [[String: Any]])?.first(where: { $0["class"] as? String == "ChatScrollerView" }) { return scroll }
                        Thread.sleep(forTimeInterval: 0.1)
                    }
                    XCTFail("no visible, genuinely overflowing code scroller")
                    return [:]
                }
                let before = try scroller()
                let frame = try XCTUnwrap(before["frame"] as? [Double])
                let content = try XCTUnwrap(before["contentSize"] as? [Double])
                let bounds = try XCTUnwrap(before["bounds"] as? [Double])
                XCTAssertGreaterThan(content[0], bounds[2] + 1)
                let initialOffset = try XCTUnwrap(before["offset"] as? [Double])[0]
                let left = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame[0] + frame[2] * 0.25, dy: frame[1] + frame[3] / 2))
                let right = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame[0] + frame[2] * 0.75, dy: frame[1] + frame[3] / 2))
                right.press(forDuration: 0.05, thenDragTo: left, withVelocity: .slow, thenHoldForDuration: 0.3)
                Thread.sleep(forTimeInterval: 0.5)
                let afterLeft = try scroller()
                let leftOffset = try XCTUnwrap(afterLeft["offset"] as? [Double])[0]
                XCTAssertGreaterThan(leftOffset, initialOffset + 10)
                left.press(forDuration: 0.05, thenDragTo: right, withVelocity: .slow, thenHoldForDuration: 0.3)
                Thread.sleep(forTimeInterval: 0.5)
                let afterRight = try scroller()
                let rightOffset = try XCTUnwrap(afterRight["offset"] as? [Double])[0]
                XCTAssertLessThan(rightOffset, leftOffset - 10)
                XCTAssertTrue(editor.exists, "the leading horizontal code pan must not become a content pop")
                XCTAssertEqual(app.keyboards.firstMatch.exists, keyboardUp)
                print("WIDE_CODE_NATIVE_POP \(name) keyboard=\(keyboardUp) frame=\(frame) content=\(content) bounds=\(bounds) offset=\(initialOffset),\(leftOffset),\(rightOffset)")
                keep("wide code \(name) keyboard \(keyboardUp)")
                let y = (frame[1] + frame[3] / 2) / app.screen.frame.height
                app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: y)).press(
                    forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: y)), withVelocity: .slow, thenHoldForDuration: 0.1)
                XCTAssertTrue(app.navigationBars["Chats"].waitForExistence(timeout: 5), "the native edge must still pop over horizontal code")
                app.terminate()
            }
        }
    }
}