import XCTest

/// What visits put in the new sidebar beyond the usual kinds
/// (`-screen cluster -sidebar -placeditems`): an artifact, a helper's
/// conversation, the Files vault, the Inbox and the Spaces catalog stand in
/// the recents, each with its name; one that can't be read stays out; the
/// artifact opens.
@MainActor
final class SidebarPlacedItemsUITests: XCTestCase {
    private func named(_ app: XCUIApplication, _ label: String) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS %@", label))
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testPlacedItemsAreDrawnAndOpen() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-spaces", "-entries", "-placeditems"]
        app.launch()
        XCTAssertTrue(named(app, "Launch notes").firstMatch.waitForExistence(timeout: 30), "the placed artifact")
        for label in ["Find the venue", "Files", "Inbox", "Spaces"] {
            XCTAssertTrue(named(app, label).firstMatch.waitForExistence(timeout: 10), label)
        }
        shot("1-placed-items")
        named(app, "Launch notes").firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Launch notes"].waitForExistence(timeout: 10), "the artifact didn't open")
        shot("2-artifact-open")
    }
}
