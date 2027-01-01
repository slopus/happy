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
        let shot = XCTAttachment(screenshot: XCUIScreen.lit.screenshot())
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

    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome", "-sidebarLayout"] + extra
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

    /// A folder under home's search pill (`-folders`): it folds and unfolds
    /// with the pill still, rows are carried into it, within it and out of
    /// it, the list read down and back, and search finds what is folded away
    /// and gives the list back with its folds.
    func testAFolderUnderSearchFoldsTakesRowsAndIsFoundThrough() throws {
        let app = launch(["-folders"])
        let folder = any(app, "row:space:Launch")
        let landing = any(app, "row:space:Landing page copy"), research = any(app, "row:space:Research Assistant")
        let report = any(app, "row:space:Quarterly report")
        let field = app.searchFields["search-field"], close = app.buttons["search-cancel"]
        XCTAssertTrue(folder.waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        let pill = field.frame
        XCTAssertTrue(landing.exists && research.exists, "the folder isn't unfolded")
        shot("folder-1-unfolded")

        folder.tap()
        XCTAssertTrue(wait { !landing.exists && !research.exists }, "the folder didn't fold")
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(field.frame, pill, "folding moved search")
        shot("folder-2-folded")

        // What is folded away is found, and closing keeps the fold.
        field.tap()
        XCTAssertTrue(close.waitForExistence(timeout: 5))
        app.typeText("landing")
        XCTAssertTrue(app.scrollViews["search-results-list"].descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND identifier ENDSWITH 'Landing page copy'")).firstMatch.waitForExistence(timeout: 5), "a folded row isn't found")
        shot("folder-3-found")
        close.tap()
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertEqual(field.frame, pill)
        XCTAssertFalse(landing.exists, "the fold was lost")
        folder.tap()
        XCTAssertTrue(wait { landing.exists && research.exists }, "the folder didn't unfold")
        Thread.sleep(forTimeInterval: 0.5)

        // In, between the folder's two.
        carry(report, to: research.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
        XCTAssertTrue(wait { landing.frame.minY < report.frame.minY && report.frame.minY < research.frame.minY }, "the row didn't land in the folder")
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertTrue(landing.frame.minY < report.frame.minY && report.frame.minY < research.frame.minY, "it went back")
        XCTAssertEqual(field.frame, pill, "a drag moved search")
        shot("folder-4-carried-in")
        // It is the folder's: folded with it.
        folder.tap()
        XCTAssertTrue(wait { !report.exists }, "the carried row isn't in the folder")
        folder.tap()
        XCTAssertTrue(wait { report.exists })
        Thread.sleep(forTimeInterval: 0.5)

        // Within it, first; then out, among the pinned.
        carry(research, to: landing.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
        XCTAssertTrue(wait { research.frame.minY < landing.frame.minY && folder.frame.minY < research.frame.minY }, "the row didn't move within the folder")
        Thread.sleep(forTimeInterval: 0.5)
        let crash = any(app, "row:space:Fix login crash")
        carry(report, to: crash.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)))
        XCTAssertTrue(wait { report.frame.minY < crash.frame.minY }, "the row didn't come out of the folder")
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertLessThan(report.frame.minY, crash.frame.minY, "it went back")
        shot("folder-5-carried-out")

        // Read down and back: the pill goes with the rows and returns.
        let middle = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        // Both from one snapshot. A short list springs back on its own; the
        // rows are read where they land and search where it is, so it is let rest.
        func places() throws -> (pill: CGFloat, folder: CGFloat) {
            var pill: CGFloat?, folder: CGFloat?
            func walk(_ node: XCUIElementSnapshot) {
                if node.identifier == "search-field" { pill = node.frame.minY }
                if node.identifier == "row:space:Launch" { folder = node.frame.minY }
                node.children.forEach(walk)
            }
            walk(try app.snapshot())
            return (try XCTUnwrap(pill), try XCTUnwrap(folder))
        }
        let still = try places()
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -60)), withVelocity: .slow, thenHoldForDuration: 0.4)
        Thread.sleep(forTimeInterval: 1.5)
        let read = try places()
        XCTAssertEqual(read.folder - read.pill, still.folder - still.pill, accuracy: 0.5, "search left the rows")
        shot("folder-6-read-down")
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: 160)), withVelocity: .slow, thenHoldForDuration: 0.1)
        XCTAssertTrue(wait { abs(field.frame.minY - pill.minY) < 0.5 }, "search came back to \(field.frame), not \(pill)")
    }

    /// The whole of it under one finger, slowly, as a recording shows it: a
    /// line near the pins, the forms at its right, a widget of small icons
    /// of its own, a large avatar made small, one dragged down and out, and
    /// a whole section moved by its handle.
    func testPinsAreAimedAtALineAndSectionsMoveByTheirHandles() throws {
        let app = launch(["-avatars", "-showFinger"])
        let crash = any(app, "row:space:Fix login crash"), landing = any(app, "row:space:Landing page copy")
        XCTAssertTrue(landing.waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1.5)
        func point(_ element: XCUIElement, _ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: element.frame.minX + element.frame.width * x, y: element.frame.minY + element.frame.height * y) }
        let width = app.screen.frame.width
        // The forms' places are at the rows' right end, an iPhone's 45 from
        // its edge; an open Duo's rows end well before its.
        let right = app.liesOnItsSide ? crash.frame.maxX - 29 : width - 45

        // Along the line, over each form and back: a normal row.
        var line = point(crash, 0.3, 0.05)
        try Finger.play(from: point(landing, 0.3, 0.5), holds: 0.8, legs: [
            .init(to: line, takes: 1.2), .init(to: line, takes: 0.5),
            .init(to: CGPoint(x: right, y: line.y), takes: 1.4), .init(to: CGPoint(x: right, y: line.y), takes: 0.5),
            .init(to: CGPoint(x: right, y: line.y + 48), takes: 0.8), .init(to: CGPoint(x: right, y: line.y), takes: 0.8),
            .init(to: line, takes: 1.0), .init(to: line, takes: 0.5),
        ])
        XCTAssertTrue(wait { landing.exists && landing.frame.minY < crash.frame.minY }, "it wasn't pinned at the line")
        Thread.sleep(forTimeInterval: 1.5)
        shot("line-1-pinned")

        // The "+", at the far right: small icons of its own.
        line = point(crash, 0.3, 0.95)
        try Finger.play(from: point(landing, 0.3, 0.5), holds: 0.8, legs: [
            .init(to: line, takes: 0.8), .init(to: line, takes: 0.4), .init(to: CGPoint(x: right, y: line.y), takes: 1.0), .init(to: CGPoint(x: right, y: line.y), takes: 0.6),
        ])
        let tile = any(app, "tile:Landing page copy"), report = any(app, "tile:Quarterly report")
        XCTAssertTrue(wait { tile.exists }, "it didn't become an icon")
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertGreaterThan(abs(tile.frame.minY - report.frame.minY), 20, "it joined the other icons")
        shot("line-2-section-of-its-own")

        // A large avatar among the small icons, across sections.
        try Finger.play(from: point(any(app, "tile:Release Bot"), 0.5, 0.5), holds: 0.8, legs: [
            .init(to: point(tile, 1.4, 0.5), takes: 1.4), .init(to: point(tile, 1.4, 0.5), takes: 0.6),
        ])
        XCTAssertTrue(wait { abs(self.any(app, "tile:Release Bot").frame.minY - tile.frame.minY) < 1 }, "the large avatar didn't join the icons")
        Thread.sleep(forTimeInterval: 1.5)
        shot("line-3-large-to-small")

        // A whole section to the top by its handle.
        let handles = app.descendants(matching: .any).matching(identifier: "home-widget-handle")
        let top = any(app, "tile:Happy").frame.minY
        let from = CGPoint(x: crash.frame.midX, y: tile.frame.minY - 5)
        try Finger.play(from: from, holds: 0.5, legs: [.init(to: CGPoint(x: from.x, y: top - 24), takes: 1.4), .init(to: CGPoint(x: from.x, y: top - 24), takes: 0.5)])
        XCTAssertTrue(wait { tile.frame.minY < self.any(app, "tile:Happy").frame.minY }, "the section didn't move (\(handles.count) handles)")
        Thread.sleep(forTimeInterval: 1.5)
        shot("line-4-section-first")

        // Down into the list: unpinned, with no target for it.
        // Under every section: on a short window (an open Duo's) they reach further down it.
        let low = CGPoint(x: width * 0.35, y: max(app.screen.frame.height * 0.8, report.frame.maxY + 50))
        try Finger.play(from: point(tile, 0.5, 0.5), holds: 0.8, legs: [.init(to: low, takes: 1.6), .init(to: low, takes: 0.5)])
        XCTAssertTrue(wait { landing.exists && !tile.exists }, "it wasn't unpinned")
        let settled = landing.frame.minY
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertEqual(landing.frame.minY, settled, accuracy: 0.5, "it moved after it landed")
        shot("line-5-unpinned")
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
