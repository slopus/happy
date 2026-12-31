import XCTest

/// Search on a folded iPhone Duo (`HomeRail.isCompact`): no pill in the
/// list, a button up the side bar that opens the field over home, and ✕
/// that gives home back with the bar's buttons.
@MainActor
final class HomeSearchFoldedDuoUITests: XCTestCase {
    func testTheBarsButtonOpensSearchAndNothingIsLeftInTheList() throws {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "groupedHome"]
        app.launch()
        defer { app.terminate() }
        func shot(_ name: String) {
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = name
            shot.lifetime = .keepAlways
            add(shot)
        }
        let row = app.descendants(matching: .any)["row:space:Happy"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        sleep(1)
        shot("duo-1-rest")
        let field = app.searchFields["search-field"], close = app.buttons["search-cancel"]
        let open = app.buttons["search"].firstMatch
        try XCTSkipUnless(open.exists, "not a folded iPhone Duo")
        let menu = app.buttons["drawer-menu"].firstMatch
        XCTAssertFalse(field.exists && field.isHittable, "a pill at rest")
        let places = [row.frame, open.frame, menu.frame]

        for scrolled in [false, true] {
            let middle = app.screen.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.6))
            if scrolled {
                middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -60)), withVelocity: .slow, thenHoldForDuration: 0.4)
                sleep(1)
                XCTAssertFalse(field.exists && field.isHittable, "scrolling brought a pill")
            }
            let before = row.exists ? row.frame : .null
            open.tap()
            sleep(2)
            XCTAssertTrue(field.isHittable && close.isHittable, "search didn't open")
            app.typeText("rel")
            sleep(1)
            XCTAssertEqual(field.value as? String, "rel")
            shot("duo-2-open-\(scrolled)")
            close.tap()
            sleep(2)
            XCTAssertFalse(field.exists && field.isHittable, "the field stayed")
            XCTAssertFalse(app.keyboards.firstMatch.exists)
            XCTAssertTrue(open.isHittable && menu.isHittable, "the bar lost its buttons")
            XCTAssertEqual(row.exists ? row.frame : .null, before, "the list moved")
            shot("duo-3-closed-\(scrolled)")
            if !scrolled { XCTAssertEqual([row.frame, open.frame, menu.frame], places) }
        }
    }
}
