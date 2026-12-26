import XCTest

/// Home's compose as a person uses it (`-screen cluster -messaging`): the
/// list, its Thread, Channel and DM, and where Back goes from each.
@MainActor
final class ComposeListUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = ["-screen", "cluster", "-botkinds", "-spaces", "-widgets", "-messaging", "-replies"]
        app.launch()
        addTeardownBlock { @MainActor [app] in app.terminate() }
        XCTAssertTrue(compose.waitForExistence(timeout: 30))
        sleep(2)
    }

    private var compose: XCUIElement { app.buttons["compose"] }
    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id] }

    private func openList() {
        compose.tap()
        XCTAssertTrue(element("new-tab-thread").waitForExistence(timeout: 10), "compose didn't open the list")
        sleep(1)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the list has a keyboard")
        XCTAssertEqual(app.textViews.count + app.searchFields.count + app.textFields.count, 0, "the list has an input")
    }

    private func back() {
        app.navigationBars.buttons.firstMatch.tap()
        sleep(1)
    }

    private func isHome(_ from: String) {
        XCTAssertTrue(compose.waitForExistence(timeout: 10), "Back from \(from) isn't home")
        XCTAssertFalse(element("new-tab-thread").exists)
    }

    func testThreadSentGoesBackHome() {
        openList()
        element("new-tab-thread").tap()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard didn't come up")
        // Unsent, Back is the list.
        sleep(1)
        back()
        XCTAssertTrue(element("new-tab-thread").waitForExistence(timeout: 5), "Back from an unsent thread isn't the list")
        element("new-tab-thread").tap()
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        sleep(1)
        composer.typeText("Audit the exports")
        let send = app.buttons["Send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        sleep(1)
        send.tap()
        sleep(3)
        capture("flow-thread-sent")
        back()
        isHome("a sent thread")
    }

    func testAChannelPickedGoesBackHomeAndThePickerToTheList() {
        openList()
        element("new-tab-channel").tap()
        XCTAssertTrue(element("new-tab-item-general").waitForExistence(timeout: 10))
        sleep(1)
        back()
        XCTAssertTrue(element("new-tab-channel").waitForExistence(timeout: 5), "Back from the picker isn't the list")
        element("new-tab-channel").tap()
        XCTAssertTrue(element("new-tab-item-general").waitForExistence(timeout: 10))
        sleep(1)
        element("new-tab-item-general").tap()
        XCTAssertTrue(element("new-tab-item-general").waitForNonExistence(timeout: 10))
        sleep(2)
        capture("flow-channel-open")
        back()
        isHome("a channel")
    }

    func testADMSearchedForGoesBackHome() {
        openList()
        element("new-tab-dm").tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("ada")
        let ada = element("new-tab-item-person-ada")
        XCTAssertTrue(ada.waitForExistence(timeout: 10))
        sleep(1)
        capture("flow-dm-query")
        ada.tap()
        XCTAssertTrue(ada.waitForNonExistence(timeout: 10))
        sleep(2)
        capture("flow-dm-open")
        back()
        isHome("a DM")
    }

    func testAPlaceGoesBackHome() {
        openList()
        element("new-tab-go-spaces").tap()
        XCTAssertTrue(element("new-tab-go-spaces").waitForNonExistence(timeout: 10))
        sleep(1)
        back()
        isHome("a place")
    }

    /// A finger that starts on a row scrolls the list, and opens nothing.
    func testAFingerOnARowScrolls() {
        openList()
        let thread = element("new-tab-thread")
        let resting = thread.frame.minY
        let overflows = element("new-tab-go-files").frame.maxY > app.windows.firstMatch.frame.maxY
        let from = element("new-tab-go-activity").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.3, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -200)), withVelocity: .slow, thenHoldForDuration: 0.5)
        sleep(2)
        XCTAssertTrue(thread.exists, "the drag opened a row")
        // A screen too short for every row stays scrolled; a taller one settles back.
        if overflows { XCTAssertLessThan(thread.frame.minY, resting - 20, "the list didn't scroll") }
        else { XCTAssertEqual(thread.frame.minY, resting, accuracy: 1) }
        element("new-tab-dm").tap()
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 10), "a tap after a scroll opened nothing")
    }

    /// Held sideways, the rows keep clear of the sides and scroll only up
    /// and down.
    func testTheListHeldSidewaysScrollsOneWay() {
        openList()
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        sleep(2)
        let thread = element("new-tab-thread")
        let resting = thread.frame
        XCTAssertEqual(resting.midX, app.windows.firstMatch.frame.midX, accuracy: 1, "the rows aren't in the middle")
        capture("list-sideways")
        // In the empty room beside the rows: ending on a row is a tap of it.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.6)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.6)))
        sleep(1)
        XCTAssertEqual(element("new-tab-thread").frame.minX, resting.minX, accuracy: 0.5, "the list moved sideways")
        let last = element("new-tab-go-files")
        for _ in 0..<6 {
            element("new-tab-list").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)).press(forDuration: 0.05, thenDragTo: element("new-tab-list").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)))
            sleep(1)
            print("LISTSCROLL thread=\(thread.frame) list=\(element("new-tab-list").frame) files=\(last.frame)")
        }
        capture("list-sideways-end")
        XCTAssertFalse(app.textViews["composer"].exists, "a scroll opened a row")
        XCTAssertLessThanOrEqual(last.frame.maxY, app.windows.firstMatch.frame.maxY, "the last row can't be reached")
        XCTAssertTrue(last.isHittable, "the last row can't be tapped: \(last.frame)")
    }

    private func capture(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
