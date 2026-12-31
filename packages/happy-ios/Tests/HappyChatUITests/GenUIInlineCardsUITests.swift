import XCTest

/// A conversation's inline Gen UI cards on a Happy Cloud server whose health
/// says `inlineSecretActions` (`-screen genuiChat -genuiCloud`, the harness's
/// `inline-*` examples): `request_secret`'s recorded card opens the
/// cluster's form and saves through its call; a card's picture is its call's
/// media; a Happy link opens in the app.
@MainActor
final class GenUIInlineCardsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        app = XCUIApplication()
    }

    private func launch(_ example: String, _ arguments: [String] = []) {
        app.launchArguments = ["-screen", "genuiChat", "-genuiCloud", "-genuiCount", "1", "-genuiExamples", example] + arguments
        app.launch()
    }

    /// The screen, kept in the result as `name`, and with `GENUI_SHOTS`
    /// (`TEST_RUNNER_GENUI_SHOTS`) there as `name`.png.
    private func shoot(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        guard let folder = ProcessInfo.processInfo.environment["GENUI_SHOTS"] else { return }
        try? shot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
    }

    private func element(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func reach(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), "\(element) never drawn")
        for _ in 0..<6 where !element.isHittable { app.screen.swipeDown() }
        XCTAssertTrue(element.isHittable)
        sleep(2)
    }

    func testRequestSecretsCardSavesThroughItsCall() {
        launch("inline-secret")
        let add = element("Add Stripe key")
        reach(add)
        XCTAssertTrue(add.isEnabled, "a recorded card's secret action is enabled where health says inlineSecretActions")
        shoot("ios-inline-secret-card")
        add.tap()
        XCTAssertTrue(app.navigationBars["New Secret"].waitForExistence(timeout: 10), "no cluster secret form")
        XCTAssertEqual(app.textFields["genui-secret-name"].value as? String, "Stripe API")
        let value = app.secureTextFields["genui-secret-header-1-value"]
        XCTAssertTrue(value.waitForExistence(timeout: 5))
        value.tap()
        value.typeText("sk_test_123")
        XCTAssertTrue(app.buttons["genui-secret-save"].isEnabled)
        shoot("ios-inline-secret-form")
        app.buttons["genui-secret-save"].tap()
        XCTAssertTrue(app.navigationBars["Secret Added"].waitForExistence(timeout: 10), "not saved")
        XCTAssertTrue(app.staticTexts["Added Stripe API"].exists)
        app.buttons["Done"].tap()
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        sleep(1)
        shoot("ios-inline-secret-saved")
    }

    func testACardsPictureIsItsCallsMedia() {
        launch("inline-picture")
        let picture = element("A meadow under a morning sky")
        tapImage(picture, shot: "ios-inline-picture-card")
        // This image has no viewer reference, even though it has media.
        XCTAssertFalse(app.images["picture-viewer"].waitForExistence(timeout: 1))
        XCTAssertTrue(picture.exists)
    }

    private func tapImage(_ tile: XCUIElement, shot: String) {
        XCTAssertTrue(tile.waitForExistence(timeout: 20))
        sleep(2)
        shoot(shot)
        // Keep the tap above the read-only chat's footer.
        let frame = tile.frame
        let point = CGPoint(x: frame.midX, y: frame.minY + frame.height / 3)
        XCTAssertTrue(app.screen.frame.contains(point), "Image outside the transcript: \(frame)")
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point.x, dy: point.y)).tap()
    }

    func testGalleryOpensAtTappedPictureAndPagesWithinTheGroup() {
        launch("inline-gallery")
        let forest = element("Pine forest")
        tapImage(forest, shot: "ios-inline-gallery")
        let picture = app.images["picture-viewer"]
        XCTAssertTrue(picture.waitForExistence(timeout: 10))
        XCTAssertEqual(picture.label, "Pine forest")
        shoot("ios-inline-gallery-second")
        picture.swipeRight()
        XCTAssertTrue(picture.wait(for: \.label, toEqual: "Rocky coast", timeout: 5))
        shoot("ios-inline-gallery-first")
    }

    func testAHappyLinkOpensInTheApp() {
        launch("inline-links")
        let open = element("Open report")
        reach(open)
        shoot("ios-inline-happy-links")
        open.tap()
        // The artifact the link names, on its own screen.
        XCTAssertTrue(app.navigationBars["01-stats"].waitForExistence(timeout: 10), "the Happy link didn't open its artifact")
        sleep(2)
        shoot("ios-inline-happy-link-opened")
    }
}
