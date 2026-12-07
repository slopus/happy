import XCTest

/// Home's bots and tasks under a real finger (`-screen groupedHome`, whose
/// computer keeps moves and archives as the daemon does): a task held still
/// lifts without a preview and goes back where it was, a task held and
/// moved up past another lands there and stays once the computer has it,
/// and a task swiped all the way across leaves the list for Archived,
/// still running, and a swipe there brings it back (`ListArchive`; this
/// computer keeps no user settings, so the phone keeps it).
/// `HAPPY_RECORD_SECONDS` records what the window draws meanwhile
/// (`-recordFrames`).
@MainActor
final class HomeReorderArchiveUITests: XCTestCase {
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

    private func scrollToTasks(_ list: XCUIElement) {
        let lower = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
        let upper = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
        lower.press(forDuration: 0.05, thenDragTo: upper, withVelocity: .slow, thenHoldForDuration: 0.3)
        Thread.sleep(forTimeInterval: 1)
    }

    func testConversationMenuArchivesAndRestores() {
        continueAfterFailure = false
        _ = skipsQuiescence
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome", "-listArchiveDevice", "-openChat", "onboardingagent", "-shimmerPhase", "0.5", "-AppleLanguages", "(en)"]
        app.launch()

        let list = app.descendants(matching: .any)["home-list"]
        let onboarding = app.descendants(matching: .any)["row:space:Onboarding emails"]
        let archivedOne = app.descendants(matching: .any)["row:section:Archived · 1"]
        let more = app.buttons["conversation.more"]

        func conversationAction(_ label: String) {
            XCTAssertTrue(more.waitForExistence(timeout: 15))
            more.tap()
            let action = app.buttons[label]
            XCTAssertTrue(action.waitForExistence(timeout: 5))
            action.tap()
            app.navigationBars.buttons.element(boundBy: 0).tap()
        }

        conversationAction("Archive")
        XCTAssertTrue(list.waitForExistence(timeout: 15))
        if !onboarding.isHittable { scrollToTasks(list) }
        XCTAssertTrue(archivedOne.waitForExistence(timeout: 10))
        XCTAssertTrue(wait { onboarding.isHittable && onboarding.frame.minY > archivedOne.frame.minY })
        shot("menu-archived")

        onboarding.tap()
        conversationAction("Restore")
        XCTAssertTrue(wait { !archivedOne.exists })
        if !onboarding.isHittable { scrollToTasks(list) }
        XCTAssertTrue(wait { onboarding.isHittable })
        shot("menu-restored")
    }

    func testBatchArchiveMovesBothSelectedTasks() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome", "-listArchiveDevice", "-AppleLanguages", "(en)"]
        app.launch()

        let list = app.descendants(matching: .any)["home-list"]
        let onboarding = app.descendants(matching: .any)["row:space:Onboarding emails"]
        let crash = app.descendants(matching: .any)["row:space:Fix login crash"]
        let archivedTwo = app.descendants(matching: .any)["row:section:Archived · 2"]

        XCTAssertTrue(list.waitForExistence(timeout: 30))
        scrollToTasks(list)
        XCTAssertTrue(wait { onboarding.isHittable && crash.isHittable })

        let select = app.buttons["home-select"]
        if select.exists {
            select.tap()
        } else {
            app.buttons["OverflowBarButtonItem"].tap()
            let menuSelect = app.buttons["Select"]
            XCTAssertTrue(menuSelect.waitForExistence(timeout: 5))
            menuSelect.tap()
        }
        let archiveSelected = app.buttons["Archive Selected"]
        XCTAssertTrue(archiveSelected.waitForExistence(timeout: 5))
        XCTAssertFalse(archiveSelected.isEnabled)
        onboarding.tap()
        crash.tap()
        XCTAssertTrue(archiveSelected.isEnabled)
        shot("batch-selected")
        archiveSelected.tap()
        if !archivedTwo.exists { scrollToTasks(list) }
        XCTAssertTrue(archivedTwo.waitForExistence(timeout: 10))
        XCTAssertTrue(wait { onboarding.exists && crash.exists && onboarding.frame.minY > archivedTwo.frame.minY && crash.frame.minY > archivedTwo.frame.minY })
        shot("batch-archived")
    }

    func testAHeldTaskMovesAndASwipedTaskLeavesTheListAndComesBack() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome", "-listArchiveDevice"]
        if let seconds = ProcessInfo.processInfo.environment["HAPPY_RECORD_SECONDS"] { app.launchArguments += ["-recordFrames", seconds] }
        app.launch()
        let landing = app.descendants(matching: .any)["row:space:Landing page copy"]
        let report = app.descendants(matching: .any)["row:space:Quarterly report"]
        XCTAssertTrue(report.waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        // The tasks up the screen, clear of the toolbar and the home indicator.
        let list = app.descendants(matching: .any)["home-list"]
        list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)).press(forDuration: 0.05, thenDragTo: list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)), withVelocity: .slow, thenHoldForDuration: 0.3)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertLessThan(report.frame.maxY, app.frame.height - 160, "the tasks are still at the bottom")
        XCTAssertLessThan(landing.frame.minY, report.frame.minY)
        shot("1-before")

        // Held still and let go: it lifted rather than showing its preview,
        // and is set down where it was.
        report.press(forDuration: 0.8)
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(app.descendants(matching: .any)["hold-dismiss"].exists, "the hold showed the preview")
        XCTAssertLessThan(landing.frame.minY, report.frame.minY, "a hold that didn't move moved the task")

        // Held, which lifts it, then moved: it is carried up past Landing
        // page copy and Fix login crash.
        let from = report.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let to = landing.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
        from.press(forDuration: 0.8, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.4)
        XCTAssertTrue(wait { report.frame.minY < landing.frame.minY }, "the task didn't land where it was put")
        shot("2-moved")
        // The computer's own order, read again, agrees.
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertLessThan(report.frame.minY, landing.frame.minY, "the task went back")

        // Swiped all the way across: out of the list, under Archived, and
        // still there once the phone has kept it; never the task's own
        // archive, which would have taken it off the list altogether.
        let onboarding = app.descendants(matching: .any)["row:space:Onboarding emails"]
        let archived = app.descendants(matching: .any)["row:section:Archived · 1"]
        XCTAssertTrue(onboarding.exists)
        func across(_ row: XCUIElement) {
            let right = row.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5))
            let left = row.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5))
            right.press(forDuration: 0.05, thenDragTo: left, withVelocity: .fast, thenHoldForDuration: 0.1)
        }
        across(onboarding)
        XCTAssertTrue(archived.waitForExistence(timeout: 5), "no Archived section")
        XCTAssertTrue(wait { onboarding.exists && onboarding.frame.minY > archived.frame.minY }, "the swiped task isn't under Archived")
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertTrue(onboarding.exists && onboarding.frame.minY > archived.frame.minY, "the task left Archived on its own")
        shot("3-archived")

        // Swiped across there: Restore, and it is among the tasks again.
        // The projects sit between the tasks and Archived, so the archived
        // task may be under the bottom bar: up the screen first.
        if onboarding.frame.maxY > app.frame.height - 160 { scrollToTasks(list) }
        across(onboarding)
        XCTAssertTrue(wait { !archived.exists }, "Restore left the Archived section")
        XCTAssertTrue(wait { onboarding.exists && onboarding.frame.minY > landing.frame.minY }, "the task didn't come back among the tasks")
        Thread.sleep(forTimeInterval: 1.7)
        shot("3b-restored")

        // A short swipe stands it open on Archive; a tap elsewhere puts it back.
        let crash = app.descendants(matching: .any)["row:space:Fix login crash"]
        let start = crash.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
        let open = crash.coordinate(withNormalizedOffset: CGVector(dx: 0.62, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: open, withVelocity: .slow, thenHoldForDuration: 0)
        Thread.sleep(forTimeInterval: 0.6)
        shot("4-swiped-open")
        landing.tap()
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertTrue(crash.exists)
        XCTAssertTrue(landing.exists, "the tap that put the swipe back opened a conversation")
        shot("5-closed")
        if ProcessInfo.processInfo.environment["HAPPY_RECORD_SECONDS"] != nil { Thread.sleep(forTimeInterval: 3) }
    }
}
