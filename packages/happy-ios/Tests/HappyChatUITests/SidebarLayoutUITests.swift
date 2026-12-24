import XCTest

/// The new sidebar under a real finger (`-screen groupedHome
/// -sidebarLayout`, whose computer keeps the layout as happy-cluster does):
/// a recent carried into the pinned list and a row carried among the icons
/// land there and stay once the computer has them; a hold pins as an icon
/// and unpins; a swipe takes an item out of the sidebar, and opening it
/// from search brings it back; the bar's spaces menu shows another space,
/// makes one, adds pinned icons to it, and deletes it.
@MainActor
final class SidebarLayoutUITests: XCTestCase {
    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func wait(_ timeout: TimeInterval = 5, until condition: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.1)
        }
        return condition()
    }

    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome", "-sidebarLayout"]
        app.launch()
        return app
    }

    private func any(_ app: XCUIApplication, _ name: String) -> XCUIElement { app.descendants(matching: .any)[name] }

    /// Carried with a held finger from `element` to `point`.
    private func carry(_ element: XCUIElement, to point: XCUICoordinate) {
        element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.8, thenDragTo: point, withVelocity: .slow, thenHoldForDuration: 0.5)
    }

    func testRowsAndTilesAreCarriedPinnedAndRemoved() {
        let app = launch()
        let crash = any(app, "row:space:Fix login crash")
        let report = any(app, "row:space:Quarterly report")
        let research = any(app, "row:space:Research Assistant")
        XCTAssertTrue(report.waitForExistence(timeout: 30))
        XCTAssertTrue(any(app, "tile:Happy").exists, "Home's icons")
        XCTAssertTrue(any(app, "tile:Release Bot").exists)
        Thread.sleep(forTimeInterval: 1)
        shot("1-home")

        // A recent carried up above the pinned task: pinned first.
        carry(report, to: crash.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)))
        XCTAssertTrue(wait { report.frame.minY < crash.frame.minY }, "the recent didn't land in the pinned list")
        let landed = report.frame.minY
        shot("2-recent-pinned")
        // The computer's answer and its event move nothing.
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertEqual(report.frame.minY, landed, accuracy: 0.5, "the row moved after it landed")

        // A row carried onto the icons: a tile after the last.
        let release = any(app, "tile:Release Bot")
        carry(research, to: release.coordinate(withNormalizedOffset: CGVector(dx: 1.6, dy: 0.5)))
        XCTAssertTrue(wait { self.any(app, "tile:Research Assistant").exists }, "the row didn't become a tile")
        XCTAssertFalse(research.exists)
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertTrue(any(app, "tile:Research Assistant").exists, "the tile went back")
        shot("3-row-to-icons")

        // A tile carried out into the recents: a row again.
        let onboarding = any(app, "row:space:Onboarding emails")
        carry(any(app, "tile:Happy"), to: onboarding.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)))
        XCTAssertTrue(wait { self.any(app, "row:space:Happy").exists }, "the tile didn't become a row")
        XCTAssertFalse(any(app, "tile:Happy").exists)
        shot("4-icon-to-recents")

        // Held: Pin as icon from the recents, Unpin back.
        let landing = any(app, "row:space:Landing page copy")
        landing.press(forDuration: 1.0)
        XCTAssertTrue(any(app, "Pin as icon").waitForExistence(timeout: 3))
        shot("5-row-menu")
        any(app, "Pin as icon").tap()
        XCTAssertTrue(wait { self.any(app, "tile:Landing page copy").exists }, "Pin as icon didn't pin it")
        any(app, "tile:Landing page copy").press(forDuration: 1.0)
        XCTAssertTrue(any(app, "Unpin").waitForExistence(timeout: 3))
        any(app, "Unpin").tap()
        XCTAssertTrue(wait { landing.exists }, "Unpin didn't put it back among the recents")
        XCTAssertFalse(any(app, "tile:Landing page copy").exists)

        // A full swipe takes it out of the sidebar, and it stays out.
        let right = landing.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5))
        let left = landing.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5))
        right.press(forDuration: 0.05, thenDragTo: left, withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertTrue(wait { !landing.exists }, "the swiped item is still in the sidebar")
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertFalse(landing.exists, "the removed item came back")
        shot("6-removed")
    }

    func testTheSpacesMenuShowsMakesAndDeletesSpaces() throws {
        try XCTSkipIf(true, "The spaces menu is put away for now, as on desktop.")
        let app = launch()
        XCTAssertTrue(any(app, "row:space:Quarterly report").waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        let spaces = any(app, "spaces")
        XCTAssertTrue(spaces.exists, "no spaces menu in the bar")
        spaces.tap()
        XCTAssertTrue(app.buttons["Work"].waitForExistence(timeout: 3))
        shot("1-spaces-menu")
        app.buttons["Work"].tap()
        XCTAssertTrue(wait { self.any(app, "row:section:Work").exists }, "Work isn't shown")
        Thread.sleep(forTimeInterval: 0.5)
        shot("2-work")

        spaces.tap()
        XCTAssertTrue(app.buttons["New space"].waitForExistence(timeout: 3))
        app.buttons["New space"].tap()
        XCTAssertTrue(wait { self.any(app, "row:section:Space 3").exists }, "the new space isn't shown")

        spaces.tap()
        XCTAssertTrue(app.buttons["Add pinned icons"].waitForExistence(timeout: 3))
        app.buttons["Add pinned icons"].tap()
        let empty = any(app, "row:space:Pinned icons")
        XCTAssertTrue(empty.waitForExistence(timeout: 5), "no empty icons widget")
        Thread.sleep(forTimeInterval: 2)
        shot("3-new-space-with-icons")
        empty.press(forDuration: 1.0)
        XCTAssertTrue(any(app, "Remove pinned icons").waitForExistence(timeout: 3))
        any(app, "Remove pinned icons").tap()
        XCTAssertTrue(wait { !empty.exists }, "the empty widget stayed")

        spaces.tap()
        XCTAssertTrue(app.buttons["Delete space"].waitForExistence(timeout: 3))
        app.buttons["Delete space"].tap()
        let confirm = app.alerts.buttons["Delete space"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 3))
        confirm.tap()
        XCTAssertTrue(wait { !self.any(app, "row:section:Space 3").exists }, "the space wasn't deleted")
        shot("4-deleted")
    }
}
