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
    }

    private func launch(_ more: [String] = []) {
        app.launchArguments = ["-screen", "cluster", "-botkinds", "-spaces", "-widgets", "-messaging", "-replies"] + more
        app.launch()
        addTeardownBlock { [app] in app.terminate() }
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
        // Its server has no `documents` flag.
        XCTAssertFalse(element("new-tab-document").exists || element("new-tab-todoList").exists, "documents without the flag")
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
        launch()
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

    /// Home cards would be covered by the keyboard, so it stays down until
    /// it is asked for; Back is the list as ever.
    func testThreadWithHomeCardsKeepsTheKeyboardDown() {
        launch(["-homecards"])
        openList()
        element("new-tab-thread").tap()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertTrue(element("home-cards-stack").waitForExistence(timeout: 10), "no home cards")
        XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 3), "the keyboard came up over the home cards")
        capture("home-cards-thread")
        back()
        XCTAssertTrue(element("new-tab-thread").waitForExistence(timeout: 5), "Back from the home cards isn't the list")
        // The keyboard comes when it is asked for.
        element("new-tab-thread").tap()
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        sleep(1)
        composer.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "a tap on the composer didn't bring the keyboard up")
        back()
        XCTAssertTrue(element("new-tab-thread").waitForExistence(timeout: 5))
        sleep(1)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard stayed up on the list")
        back()
        isHome("the list")
    }

    func testAChannelPickedGoesBackHomeAndThePickerToTheList() {
        launch()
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
        launch()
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
        launch()
        openList()
        element("new-tab-go-spaces").tap()
        XCTAssertTrue(element("new-tab-go-spaces").waitForNonExistence(timeout: 10))
        sleep(1)
        back()
        isHome("a place")
    }

    /// A finger that starts on a row scrolls the list, and opens nothing.
    func testAFingerOnARowScrolls() {
        launch()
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
        launch()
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

    // MARK: Shared | Private

    private var timer: XCUIElement { app.buttons["new-work-self-destruct"] }
    private var request: XCUIElement { app.descendants(matching: .any)["harness-task-request"] }

    /// Compose > Thread, its keyboard up, and Shared | Private over it.
    private func openThreadWithItsMode() -> XCUIElement {
        launch()
        openList()
        element("new-tab-thread").tap()
        XCTAssertTrue(app.textViews["composer"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard didn't come up")
        sleep(1)
        let mode = app.segmentedControls["new-work-mode"]
        XCTAssertTrue(mode.exists, "no Shared | Private")
        XCTAssertTrue(mode.buttons["Shared"].isHittable)
        XCTAssertTrue(mode.buttons["Private"].isHittable)
        XCTAssertTrue(mode.buttons["Shared"].isSelected, "new work isn't shared to begin with")
        XCTAssertFalse(timer.exists, "a shared thread offers self-destruct")
        return mode
    }

    /// Private picked with the keyboard up: the self-destruct row is whole
    /// between the header and the composer.
    private func pickPrivate(_ mode: XCUIElement) {
        mode.buttons["Private"].tap()
        XCTAssertTrue(timer.waitForExistence(timeout: 5), "Private offers no self-destruct")
        sleep(1)
        XCTAssertTrue(app.keyboards.firstMatch.exists, "Private took the keyboard down")
        XCTAssertTrue(timer.isHittable, "the self-destruct row can't be tapped: \(timer.frame)")
        let bar = app.navigationBars.firstMatch.frame, composer = app.otherElements["input"].frame
        XCTAssertGreaterThanOrEqual(timer.frame.minY, max(bar.maxY, mode.frame.maxY), "the self-destruct row is under the header")
        XCTAssertLessThanOrEqual(timer.frame.maxY, composer.minY, "the self-destruct row is under the composer")
        XCTAssertLessThanOrEqual(composer.maxY, app.keyboards.firstMatch.frame.minY + 1, "the composer is under the keyboard")
    }

    private func pickOneDay() {
        timer.tap()
        let day = app.buttons["1 day"]
        XCTAssertTrue(day.waitForExistence(timeout: 5), "no times to pick")
        day.tap()
        expectation(for: NSPredicate(format: "value CONTAINS '1 day'"), evaluatedWith: timer)
        waitForExpectations(timeout: 5)
        sleep(1)
    }

    /// The first message sent; what the server was asked to make.
    private func send(_ words: String) -> String? {
        let composer = app.textViews["composer"]
        if !app.keyboards.firstMatch.exists { composer.tap() }
        composer.typeText(words)
        let send = app.buttons["Send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        sleep(1)
        send.tap()
        XCTAssertTrue(request.waitForExistence(timeout: 10), "no thread was asked for")
        return request.value as? String
    }

    func testAPrivateThreadIsMadePrivateWithItsTimer() {
        let mode = openThreadWithItsMode()
        capture("new-thread-shared")
        pickPrivate(mode)
        capture("new-thread-private")
        // Shared again: the row goes, and Private brings it back.
        mode.buttons["Shared"].tap()
        XCTAssertTrue(timer.waitForNonExistence(timeout: 5), "a shared thread keeps the self-destruct row")
        pickPrivate(mode)
        pickOneDay()
        XCTAssertEqual(send("Plan the surprise"), "private=true selfDestructAfterMs=86400000")
        XCTAssertTrue(timer.waitForNonExistence(timeout: 5), "the row stayed once the thread was made")
    }

    func testAThreadPutBackToSharedIsMadeShared() {
        let mode = openThreadWithItsMode()
        pickPrivate(mode)
        pickOneDay()
        mode.buttons["Shared"].tap()
        XCTAssertTrue(timer.waitForNonExistence(timeout: 5), "a shared thread keeps the self-destruct row")
        XCTAssertEqual(send("Plan the offsite"), "private=none selfDestructAfterMs=none")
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
