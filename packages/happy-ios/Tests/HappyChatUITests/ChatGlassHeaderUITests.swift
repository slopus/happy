import XCTest

/// A conversation's header as Telegram's on iOS 26 (`-screen chatHeader`):
/// a glass circle for Back, the name and its status on one capsule, and a
/// glass circle for Share, nothing else, in light and dark, at the top and
/// with the transcript under it. A short name sits on the screen's middle
/// on a capsule as wide as the widest status, a medium one on a wider one;
/// a long one moves aside only as far as Share makes it. A tap on the
/// name opens the detail, where the permission mode the header's More menu
/// once had is a row of its own. With `HAPPY_PREVIEW_DIR` set
/// (`TEST_RUNNER_HAPPY_PREVIEW_DIR` through xcodebuild), it writes what it
/// saw there.
@MainActor
final class ChatGlassHeaderUITests: XCTestCase {
    private static let names = [
        ("short", "hey"),
        ("medium", "Pineapple poem for the team"),
        ("long", "Liquid Glass chat header for the iPhone"),
    ]

    func testTheHeaderSitsOnGlassBesideTheBarsButtons() throws {
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
        for dark in [false, true] {
            for (kind, title) in Self.names {
                for top in kind == "long" ? [true, false] : [false] {
                    try check(dark: dark, kind: kind, title: title, top: top)
                }
            }
        }
    }

    private func check(dark: Bool, kind: String, title name: String, top: Bool) throws {
        let label = "\(kind)-\(dark ? "dark" : "light")-\(top ? "top" : "scrolled")"
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "chatHeader", "-title", name] + (dark ? ["-dark"] : []) + (top ? ["-top"] : [])
        app.launch()
        defer { app.terminate() }
        let title = app.descendants(matching: .any)["chat-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 15), "no title in \(label)")
        let bar = app.navigationBars.containing(.any, identifier: "chat-title").firstMatch
        // An open Duo keeps the bar's buttons at the window's side.
        let side = app.toolbars.buttons["BackButton"].firstMatch.exists
        let back = side ? app.barButton : bar.buttons.element(boundBy: 0)
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        // Back, the name and Share: no Compose (home's alone), no More, no debug button.
        XCTAssertFalse(app.buttons["compose"].exists, "a conversation has Compose in \(label)")
        XCTAssertEqual(app.barExtras(bar: bar, back: back), ["chat-share"], "not Back, the name and Share in \(label)")
        let share = app.buttons["chat-share"].firstMatch
        XCTAssertFalse(app.buttons["chat-more"].exists)
        // Messages are in and placed.
        Thread.sleep(forTimeInterval: 2)
        keep("chat-header-\(label)")
        // The capsule shares Back's line; the name is the upper of its two lines.
        XCTAssertFalse(title.frame.intersects(back.frame), "the name runs under Back in \(label)")
        // The capsule's ends are 12 past the name, clear of both buttons.
        if side {
            XCTAssertLessThan(title.frame.maxX + 12, min(back.frame.minX, share.frame.minX), "the name runs under the side's buttons in \(label)")
        } else {
            XCTAssertEqual(title.frame.midY, back.frame.midY - 8, accuracy: 1, "the name is off the bar's line in \(label)")
            XCTAssertLessThan(back.frame.maxX, title.frame.minX - 12)
            XCTAssertLessThan(title.frame.maxX + 12, share.frame.minX)
        }
        let capsule = app.descendants(matching: .any)["chat-capsule"]
        XCTAssertTrue(capsule.exists, "no capsule in \(label)")
        if kind != "long" {
            XCTAssertEqual(title.frame.midX, app.screen.frame.midX, accuracy: 1, "a \(kind) name is off the screen's middle in \(label)")
            XCTAssertEqual(capsule.frame.midX, app.screen.frame.midX, accuracy: 1, "a \(kind) capsule is off the screen's middle in \(label)")
        }
        if kind == "short" {
            // Room for the widest status, "waiting for network…" and its
            // spinner, and 14 at each end (`ChatHeaderLayout`): over
            // Telegram's 178, so no status changes the capsule.
            XCTAssertEqual(capsule.frame.width, 188, accuracy: 1, "a short name's capsule isn't the widest status's in \(label)")
        } else if kind == "medium" {
            XCTAssertGreaterThan(capsule.frame.width, 189, "a medium name's capsule didn't grow in \(label)")
            XCTAssertEqual(capsule.frame.width, title.frame.width + 28, accuracy: 1, "a medium capsule isn't its name and 14 each side in \(label)")
        } else {
            // A long name stays clear of Back, never past the middle's right.
            XCTAssertLessThanOrEqual(title.frame.midX, app.screen.frame.midX + 1, "a long name moved right in \(label)")
        }

        guard top else { return }
        // The name opens the conversation's detail, the permission mode on it.
        title.tap()
        let permission = app.buttons["profile-permission-mode"]
        XCTAssertTrue(permission.waitForExistence(timeout: 5), "no permission mode on the detail in \(label)")
        XCTAssertFalse(title.exists)
        Thread.sleep(forTimeInterval: 1)
        keep("chat-detail-\(label)")
        let before = permission.value as? String
        permission.tap()
        let write = app.buttons["permission\tfull_access"]
        XCTAssertTrue(write.waitForExistence(timeout: 5), "the row opened no menu in \(label)")
        XCTAssertTrue(app.buttons["permission\tauto"].isSelected, "the current mode isn't ticked in \(label)")
        Thread.sleep(forTimeInterval: 1)
        keep("chat-detail-menu-\(label)")
        write.tap()
        let picked = NSPredicate(format: "value != %@", before ?? "")
        expectation(for: picked, evaluatedWith: permission)
        waitForExpectations(timeout: 5)
        permission.tap()
        XCTAssertTrue(app.buttons["permission\tfull_access"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["permission\tfull_access"].isSelected, "the pick isn't ticked on reopening in \(label)")
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()
    }

    private func keep(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let image = XCTAttachment(screenshot: shot)
        image.name = name
        image.lifetime = .keepAlways
        add(image)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? shot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
