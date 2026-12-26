import XCTest

/// Home while its agents work (`-churn`: line counts tick, runs start and
/// stop, new tasks arrive on top), under a real finger: flicks up and down
/// that glide and stop, the app sent to the background and back. The
/// harness checks every row on the list after each quiet moment and keeps
/// what it finds in its Documents (`stale-rows.txt`); this test reads the
/// same check off the screen's accessibility.
@MainActor
final class HomeStaleRowsUITests: XCTestCase {
    func testRowsStayCurrentUnderAFinger() throws {
        continueAfterFailure = true
        _ = skipsQuiescence
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome", "-lineCounts", "-dark", "-churn", "-noJumps"]
        app.launch()
        let list = app.descendants(matching: .any)["home-list"]
        XCTAssertTrue(list.waitForExistence(timeout: 30))
        // The fixture pushes and pops chats mid-gesture. Keep the finger on
        // the window, which stays present when the list goes offscreen.
        let window = app.windows.firstMatch
        func report() -> (checks: Int, moving: Int, stale: Int)? {
            guard list.exists, let value = list.value as? String else { return nil }
            let fields = value.split(separator: ",", omittingEmptySubsequences: false)
            guard fields.count == 3, let checks = Int(fields[0]), let moving = Int(fields[1]), let stale = Int(fields[2]) else { return nil }
            return (checks, moving, stale)
        }
        func interruptGlide() {
            window.swipeUp(velocity: .fast)
            window.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5)).tap()
        }
        func background(for seconds: TimeInterval) {
            XCUIDevice.shared.press(.home)
            Thread.sleep(forTimeInterval: seconds)
            app.activate()
        }
        func screenshot(_ name: String) {
            let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            shot.name = name
            shot.lifetime = .keepAlways
            add(shot)
        }

        if let minutes = ProcessInfo.processInfo.environment["HAPPY_STALE_MINUTES"].flatMap(Double.init) {
            // TEST_RUNNER_HAPPY_STALE_MINUTES=4 runs the original randomized soak.
            let end = Date().addingTimeInterval(minutes * 60)
            var step = 0
            while Date() < end {
                step += 1
                switch Int.random(in: 0..<12) {
                case 0...3: window.swipeUp(velocity: XCUIGestureVelocity(CGFloat.random(in: 300...3000)))
                case 4...7: window.swipeDown(velocity: XCUIGestureVelocity(CGFloat.random(in: 300...3000)))
                case 8: interruptGlide()
                case 9: background(for: Double.random(in: 0.5...4))
                default: Thread.sleep(forTimeInterval: Double.random(in: 0.2...2))
                }
                if step % 15 == 0 { screenshot("home-step-\(step)") }
            }
        } else {
            // Cover each gesture, then flick through a burst of updates until
            // the fixture confirms it actually sampled Home in motion.
            interruptGlide()
            background(for: 1)
            let deadline = ContinuousClock.now + .seconds(30)
            repeat {
                window.swipeUp(velocity: .fast)
                window.swipeDown(velocity: .fast)
            } while (report()?.moving ?? 0) == 0 && ContinuousClock.now < deadline
        }

        // Churn publishes cumulative counts after each quiet check. Wait for
        // a fresh one after the last gesture, even if there was already a report.
        XCTAssertTrue(list.waitForExistence(timeout: 15))
        var latest = report()
        let previous = latest?.checks ?? 0
        let deadline = ContinuousClock.now + .seconds(30)
        while (latest?.checks ?? 0) <= previous, ContinuousClock.now < deadline {
            Thread.sleep(forTimeInterval: 0.25)
            latest = report()
        }
        let result = try XCTUnwrap(latest, "Missing stale row report")
        XCTAssertGreaterThan(result.checks, previous, "no quiet check after the last gesture")
        XCTAssertGreaterThan(result.moving, 0, "no moving Home rows were sampled")
        XCTAssertEqual(result.stale, 0, "rows stayed stale at rest")
        screenshot("home-end")
    }
}
