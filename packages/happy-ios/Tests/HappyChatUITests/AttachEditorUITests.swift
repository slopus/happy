import XCTest

@MainActor
final class AttachEditorUITests: XCTestCase {
    private var app: XCUIApplication!

    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    private func tap(_ id: String) {
        XCTAssertTrue(any(id).waitForExistence(timeout: 10), id)
        any(id).tap()
    }
    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testViewerSelectionAndEditorAppearance() {
        continueAfterFailure = false
        _ = skipsQuiescence
        app = XCUIApplication()
        app.launchArguments = ["-screen", "split", "-agent", "-open", "ipad-agent", "-attachLibrary", "authorized", "-attachCamera", "fake"]
        app.launch()
        let plus = app.buttons.matching(NSPredicate(format: "label IN %@", ["Add photo", "Add a picture"])).firstMatch
        XCTAssertTrue(plus.waitForExistence(timeout: 30))
        plus.tap()
        tap("attach-photo:2")
        XCTAssertTrue(any("attach-preview-crop").waitForExistence(timeout: 10))
        usleep(400_000)
        keep("viewer-rest")
        any("attach-preview-page:2").tap()
        usleep(250_000)
        XCTAssertTrue(any("attach-preview-crop").isHittable)
        XCTAssertTrue(any("attach-preview-back").isHittable)
        keep("viewer-tap-selected")
        XCTAssertFalse(app.textViews.firstMatch.isHittable, "the viewer still takes words")
        tap("attach-preview-crop")
        XCTAssertTrue(any("photo-crop-window").waitForExistence(timeout: 10))
        keep("crop")
        tap("photo-crop-done")
        tap("attach-preview-draw")
        XCTAssertTrue(any("photo-draw-board").waitForExistence(timeout: 10))
        usleep(400_000)
        keep("draw")
        tap("photo-draw-tool:neon")
        let board = any("photo-draw-board")
        board.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.3)).press(forDuration: 0.05, thenDragTo: board.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5)))
        keep("draw-neon")
        tap("photo-draw-done")
        tap("attach-preview-back")
        tap("attach-count")
        XCTAssertFalse(any("attach-preview").exists)
        XCTAssertTrue(any("composer-attachment").waitForExistence(timeout: 10))
        usleep(500_000)
        keep("staged-clean")
    }
}