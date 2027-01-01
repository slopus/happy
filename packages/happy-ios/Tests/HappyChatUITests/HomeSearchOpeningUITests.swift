import XCTest

/// Search's way up into the header and back (`-screen groupedHome`), with a
/// finger: opened, typed in, closed, turned round half way each way, from a
/// list read down, and with a result opened and left again. A driver films
/// it (`simctl io recordVideo`); `HAPPY_SEARCH_DARK` has it in the dark.
@MainActor
final class HomeSearchOpeningUITests: XCTestCase {
    private var app: XCUIApplication!
    private var field: XCUIElement { app.searchFields["search-field"] }
    private var close: XCUIElement { app.buttons["search-cancel"] }
    private var switcher: XCUIElement { app.buttons["account-switcher"].firstMatch }
    private var results: XCUIElement { app.scrollViews["search-results-list"] }

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
        app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome"] + (ProcessInfo.processInfo.environment["HAPPY_SEARCH_DARK"] == "1" ? ["-dark"] : [])
        app.launch()
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        XCTAssertTrue(switcher.waitForExistence(timeout: 10))
        // The keyboard is slow the first time it comes: not on film.
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        if app.buttons["Continue"].waitForExistence(timeout: 1) { app.buttons["Continue"].tap() }
        sleep(1)
        close.tap()
        sleep(2)
        sidebarRest = field.frame
    }

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
        app.terminate()
        super.tearDown()
    }

    private func assertHome(field rest: CGRect, header: CGRect, line: UInt = #line) {
        XCTAssertTrue(switcher.waitForExistence(timeout: 5) && switcher.isHittable, "no header", line: line)
        XCTAssertEqual(switcher.frame, header, line: line)
        XCTAssertEqual(field.frame, rest, line: line)
        XCTAssertFalse(results.exists, line: line)
        XCTAssertTrue(app.buttons["compose"].isHittable, "no compose", line: line)
        XCTAssertFalse(app.keyboards.firstMatch.exists, line: line)
    }

    /// On an iPad search is the sidebar's: the field stays at its rest under
    /// the header, which stays, with Cancel beside it.
    private var isSidebar: Bool { UIDevice.current.userInterfaceIdiom == .pad }
    private var sidebarRest: CGRect = .zero

    private func assertOpen(header: CGRect, line: UInt = #line) {
        XCTAssertTrue(results.exists, line: line)
        if isSidebar {
            XCTAssertEqual(field.frame.midY, sidebarRest.midY, accuracy: 1, line: line)
            XCTAssertEqual(close.frame.midY, sidebarRest.midY, accuracy: 1, line: line)
            XCTAssertGreaterThanOrEqual(close.frame.minX, field.frame.maxX, "Cancel is over the field", line: line)
            XCTAssertEqual(switcher.frame, header, "the header moved", line: line)
            XCTAssertTrue(switcher.isHittable, "the header went", line: line)
            return
        }
        XCTAssertEqual(field.frame.midY, header.midY, accuracy: 1, line: line)
        XCTAssertEqual(close.frame.midY, header.midY, accuracy: 1, line: line)
        XCTAssertFalse(switcher.exists && switcher.isHittable, line: line)
    }

    func testOpensTypesClosesAndTurnsRoundHalfWay() {
        let rest = field.frame, header = switcher.frame
        field.tap()
        sleep(2)
        assertOpen(header: header)
        let shut = close.frame
        app.typeText("rel")
        sleep(1)
        XCTAssertEqual(field.value as? String, "rel")
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)

        // Turned round on its way up, then on its way down.
        let pill = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: rest.minX + 60, dy: rest.midY))
        let cross = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: isSidebar ? shut.midX : rest.maxX - 20, dy: isSidebar ? shut.midY : header.midY + 8))
        pill.tap()
        cross.tap()
        sleep(2)
        assertHome(field: rest, header: header)
        pill.tap()
        sleep(1)
        cross.tap()
        pill.tap()
        sleep(2)
        assertOpen(header: header)
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)
    }

    /// The whole list fits an iPad upright and doesn't scroll; on its side
    /// it does.
    private func turnForAShortList() {
        guard isSidebar else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(3)
        XCTAssertGreaterThan(app.windows.firstMatch.frame.width, app.windows.firstMatch.frame.height, "the iPad didn't turn")
        sidebarRest = field.frame
    }

    /// Half under the bar, it goes up from there and back there.
    func testFromAListReadDown() {
        turnForAShortList()
        let header = switcher.frame
        // Down the list itself, which on an iPad is the sidebar's.
        let list = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: field.frame.midX, dy: app.screen.frame.height * 0.6))
        list.press(
            forDuration: 0.05, thenDragTo: list.withOffset(CGVector(dx: 0, dy: -26)),
            withVelocity: .slow, thenHoldForDuration: 0.5)
        sleep(1)
        let rest = field.frame
        let row = app.descendants(matching: .any)["row:space:Happy"].firstMatch.frame
        XCTAssertLessThan(rest.midY, header.maxY + 32, "the list wasn't read down")
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: rest.midX, dy: rest.maxY - 6)).tap()
        sleep(2)
        assertOpen(header: header)
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)
        XCTAssertEqual(app.descendants(matching: .any)["row:space:Happy"].firstMatch.frame, row, "the list lost its place")
    }

    /// The pill is the list's as a row is: a drag that starts on it moves
    /// the list and opens nothing.
    func testADragOnThePillMovesTheList() {
        turnForAShortList()
        let rest = field.frame, row = app.descendants(matching: .any)["row:space:Happy"].firstMatch, first = row.frame
        let pill = app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: rest.midX, dy: rest.midY))
        pill.press(forDuration: 0.05, thenDragTo: pill.withOffset(CGVector(dx: 0, dy: -26)), withVelocity: .slow, thenHoldForDuration: 0.5)
        sleep(1)
        XCTAssertLessThan(field.frame.minY, rest.minY - 5, "the list didn't move")
        XCTAssertEqual(row.frame.minY - field.frame.minY, first.minY - rest.minY, accuracy: 0.5, "search left the rows")
        XCTAssertFalse(results.exists, "the drag opened search")
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "search-scrolled"
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// The screen a result opens has its header, whole; back, by its button
    /// or a swipe, finds search as it was, and closing it home's header.
    func testAResultOpensAndSearchIsThereOnComingBack() {
        let rest = field.frame, header = switcher.frame
        field.tap()
        app.typeText("release")
        let found = results.descendants(matching: .any)["row:result:Release Bot"]
        if isSidebar {
            // It opens beside the sidebar, where search stays as it was.
            XCTAssertTrue(found.waitForExistence(timeout: 5))
            sleep(1)
            found.tap()
            XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10))
            sleep(1)
            XCTAssertTrue(app.descendants(matching: .any)["chat-title"].isHittable, "no title in the header")
            assertOpen(header: header)
            XCTAssertEqual(field.value as? String, "release")
            close.tap()
            sleep(2)
            assertHome(field: rest, header: header)
            XCTAssertTrue(app.textViews["composer"].isHittable, "closing search took the chat")
            return
        }
        for swipes in [false, true] {
            XCTAssertTrue(found.waitForExistence(timeout: 5))
            sleep(1)
            found.tap()
            XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10))
            sleep(1)
            let back = app.barButton
            XCTAssertTrue(back.isHittable, "no way back in the header")
            XCTAssertTrue(app.descendants(matching: .any)["chat-title"].isHittable, "no title in the header")
            if swipes {
                app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).press(
                    forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)), withVelocity: .default, thenHoldForDuration: 0)
            } else {
                back.tap()
            }
            XCTAssertTrue(found.waitForExistence(timeout: 5))
            sleep(1)
            assertOpen(header: header)
            XCTAssertEqual(field.value as? String, "release")
        }
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)
        // The drawer still opens by a swipe.
        app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).press(
            forDuration: 0.05, thenDragTo: app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)), withVelocity: .default, thenHoldForDuration: 0)
        XCTAssertTrue(app.descendants(matching: .any)["drawer-list"].waitForExistence(timeout: 5), "the drawer didn't open")
    }

    /// A finger from the leading edge, slowly, to `to` of the way across,
    /// and still before it lifts: a flick would finish what it began.
    private func edgeSwipe(to: CGFloat) {
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.5)).press(
            forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: to, dy: 0.5)),
            withVelocity: .slow, thenHoldForDuration: 0.8)
        sleep(1)
    }

    /// A swipe back let go of early leaves the result's screen whole, and
    /// the next one lands on search as it was; closed, home's header is whole.
    func testASwipeBackLetGoOfEarlyThenFinished() throws {
        try XCTSkipIf(isSidebar, "an iPad's result opens beside the sidebar, with nothing to go back from: testAResultOpensAndSearchIsThereOnComingBack")
        let rest = field.frame, header = switcher.frame
        field.tap()
        app.typeText("release")
        let found = results.descendants(matching: .any)["row:result:Release Bot"]
        XCTAssertTrue(found.waitForExistence(timeout: 5))
        sleep(1)
        found.tap()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        sleep(1)
        let back = app.barButton, title = app.descendants(matching: .any)["chat-title"]
        let places = [back.frame, title.frame]
        for _ in 0..<2 {
            edgeSwipe(to: 0.15)
            XCTAssertTrue(composer.isHittable, "a swipe let go of early left the chat")
            XCTAssertTrue(back.isHittable && title.isHittable, "the chat's header went with the swipe")
            XCTAssertEqual([back.frame, title.frame], places, "the chat's header moved")
        }
        edgeSwipe(to: 0.95)
        XCTAssertTrue(found.waitForExistence(timeout: 5))
        XCTAssertFalse(composer.exists)
        assertOpen(header: header)
        XCTAssertEqual(field.value as? String, "release")
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)
    }

    /// The drawer keeps shut over an open search (`PhoneDrawer.canOpen`),
    /// which a swipe from the edge leaves as it was; closed, the swipe and
    /// ☰ open it, and shut again home is whole.
    func testTheDrawersSwipeWhileSearchIsOpenAndAfter() throws {
        try XCTSkipIf(isSidebar, "an iPad has no drawer")
        let rest = field.frame, header = switcher.frame
        let drawer = app.descendants(matching: .any)["drawer-list"]
        field.tap()
        app.typeText("rel")
        sleep(1)
        edgeSwipe(to: 0.8)
        XCTAssertFalse(drawer.exists, "the drawer opened over search")
        assertOpen(header: header)
        XCTAssertEqual(field.value as? String, "rel")
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)
        for swipes in [true, false] {
            if swipes { edgeSwipe(to: 0.8) } else { app.buttons["drawer-menu"].firstMatch.tap() }
            XCTAssertTrue(drawer.waitForExistence(timeout: 5), "the drawer didn't open")
            sleep(1)
            app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
            let shut = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: drawer)
            wait(for: [shut], timeout: 5)
            sleep(1)
            assertHome(field: rest, header: header)
        }
        // And search opens and closes as before.
        field.tap()
        sleep(2)
        assertOpen(header: header)
        close.tap()
        sleep(2)
        assertHome(field: rest, header: header)
    }
}
