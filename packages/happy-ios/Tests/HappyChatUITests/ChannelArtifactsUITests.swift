import XCTest

/// A channel whose messages name artifacts, as a tag and as a share link,
/// over the cluster harness's `-artifacts` channel: each shows its card, the
/// model's card opens the 3D viewer, and the artifact's files menu saves it.
/// With `HAPPY_PREVIEW_DIR` set, it writes the screens.
final class ChannelArtifactsUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.lit.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    func testAnArtifactTagOpensItsModel() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-artifacts", "-open", "channel:deck"]
        app.launch()
        // The transcript draws on one canvas, with no element per message.
        sleep(8)
        keep("ios-channel-artifacts")

        // The last message is the tag alone: its card sits above the composer.
        let input = app.descendants(matching: .any)["input"].firstMatch.frame
        app.point(input.midX, input.minY - 120).tap()
        let stats = app.staticTexts["model-stats"]
        XCTAssertTrue(stats.waitForExistence(timeout: 20))
        XCTAssertEqual(stats.label, "6,060 triangles")
        sleep(1)
        keep("ios-model-viewer")

        app.buttons["model-surface"].tap()
        XCTAssertTrue(app.buttons["Clay"].waitForExistence(timeout: 5))
        keep("ios-model-surface")
        app.buttons["Clay"].tap()
        app.buttons["model-backdrop"].tap()
        XCTAssertTrue(app.buttons["Sunset"].waitForExistence(timeout: 5))
        app.buttons["Sunset"].tap()
        sleep(2)
        keep("ios-model-clay-sunset")

        app.buttons["artifact-export"].tap()
        XCTAssertTrue(app.buttons["All Files"].waitForExistence(timeout: 5))
        sleep(1)
        keep("ios-artifact-files")
        app.buttons["Save to Files"].firstMatch.tap()
        sleep(4)
        keep("ios-artifact-save-to-files")
        app.terminate()
    }
}
