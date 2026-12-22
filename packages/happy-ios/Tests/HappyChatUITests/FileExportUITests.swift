import XCTest

/// Every file screen's Share, Save and Copy menu, closed and open, over the
/// offline `fileExport` harness. With `HAPPY_PREVIEW_DIR` set, it writes
/// the screens.
final class FileExportUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false; _ = skipsQuiescence }

    private func keep(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private func launch(_ show: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "fileExport", "-show", show]
        app.launch()
        return app
    }

    /// The screen, then its bar's menu open, which offers Share first.
    private func shoot(_ show: String, button: String) {
        let app = launch(show)
        let share = app.buttons[button]
        XCTAssertTrue(share.waitForExistence(timeout: 20))
        sleep(2)
        keep("ios-\(show)-closed")
        share.tap()
        XCTAssertTrue(app.buttons["Share…"].waitForExistence(timeout: 5) || app.buttons["Share"].waitForExistence(timeout: 1))
        sleep(1)
        keep("ios-\(show)-open")
        app.terminate()
    }

    func testPictureViewer() { shoot("picture", button: "picture-share") }
    func testWorkspaceTextFile() { shoot("workspaceText", button: "workspace-file-share") }
    func testWorkspaceBinaryFile() { shoot("workspaceBinary", button: "workspace-file-share") }
    func testVaultFile() { shoot("vault", button: "vault-preview-share") }
    func testArtifactMarkdown() { shoot("artifact", button: "artifact-export") }

    /// The conversation, then a hold on its picture tile and on its file
    /// card, each opening the same actions as a sheet.
    func testChatHolds() {
        for (name, y) in [("chatPicture", 0.55), ("chatFile", 0.74)] {
            let app = launch("chat")
            // The transcript draws on one canvas, with no element per message.
            sleep(8)
            if name == "chatPicture" { keep("ios-chat-closed") }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: y)).press(forDuration: 1.0)
            XCTAssertTrue(app.buttons["Share…"].waitForExistence(timeout: 5))
            sleep(1)
            keep("ios-\(name)-open")
            app.terminate()
        }
    }
}
