import XCTest

extension XCUIApplication {
    /// Each fixture has one reply, either a direct Gen UI call or an
    /// artifact whose preview opens its native page.
    func launchGenUIChat(_ example: String, arguments: [String] = []) {
        launchArguments = ["-screen", "genuiChat", "-genuiCount", "1", "-genuiExamples", example] + arguments
        launch()
    }

    func openGenUIArtifact(_ example: String) {
        let preview = buttons["card"]
        XCTAssertTrue(preview.waitForExistence(timeout: 20), "missing artifact preview")
        XCTAssertTrue(preview.label.contains(example), preview.label)
        preview.tap()
        XCTAssertTrue(otherElements["artifact"].waitForExistence(timeout: 10), "no artifact page")
    }
}

/// A direct card sends messages and opens plugins. The artifact's secret
/// actions belong to its page, reached through the conversation's preview.
@MainActor
final class GenUIActionsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        app = XCUIApplication()
    }

    private func launchDirectActions() {
        app.launchGenUIChat("actions", arguments: ["-genuiDirect"])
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

    private func button(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// The transcript opens at its end. On the artifact page the same
    /// button may already be visible.
    private func reach(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), "\(element) never drawn")
        for _ in 0..<6 where !element.isHittable { app.swipeDown() }
        XCTAssertTrue(element.isHittable)
        sleep(2)
    }

    func testAMessageGoesAsThePersonsNextMessage() {
        launchDirectActions()
        let ask = button("Ask for a summary")
        reach(ask)
        shoot("actions")
        ask.tap()
        let sent = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Summarise the failures")).firstMatch
        XCTAssertTrue(sent.waitForExistence(timeout: 10), "the message never showed in the transcript")
        sleep(1)
        shoot("message-sent")
    }

    func testAPluginOpensItsPage() {
        launchDirectActions()
        let plugin = button("Get the Linear plugin")
        reach(plugin)
        plugin.tap()
        XCTAssertTrue(app.navigationBars["Plugins"].waitForExistence(timeout: 10), "no plugin page")
        sleep(1)
        shoot("plugin-page")
    }

    func testWhatCannotRunTakesNoTap() {
        launchDirectActions()
        // An ordinary direct card cannot run either secret action, even
        // when the server supports secret forms on artifact pages.
        for label in ["Add Stripe key", "Add Stripe keys"] {
            let add = button(label)
            reach(add)
            add.tap()
            sleep(1)
            XCTAssertFalse(app.navigationBars["New Secret"].exists)
            XCTAssertFalse(app.navigationBars["Plugins"].exists)
            XCTAssertEqual(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Summarise")).count, 0)
            XCTAssertTrue(add.isHittable, "still on the conversation")
        }
    }

    /// The store starts without the server's capabilities. Opening the
    /// artifact reads health again and enables the page's secret action.
    func testTheArtifactPageReadsWhatTheServerRunsAgain() {
        app.launchGenUIChat("actions", arguments: ["-genuiUntold"])
        app.openGenUIArtifact("actions")
        let pageAdd = button("Add Stripe keys")
        XCTAssertTrue(pageAdd.waitForExistence(timeout: 20), "the page never drew its Gen UI")
        // Give the page its health refresh before tapping the action.
        sleep(2)
        shoot("page-served")
        pageAdd.tap()
        XCTAssertTrue(app.navigationBars["New Secret"].waitForExistence(timeout: 10), "the page never opened its secret form")
        app.buttons["genui-secret-cancel"].tap()
    }

    /// The second version serves a render document omitted from the file
    /// list. Chat shows its preview and the native page draws the document.
    func testAnUnlistedRenderDocumentOpensFromItsPreview() {
        app.launchGenUIChat("actions", arguments: ["-genuiUnlisted"])
        let preview = app.buttons["card"]
        reach(preview)
        XCTAssertFalse(button("Add Stripe keys").exists, "the preview exposed a secret action")
        shoot("unlisted-card")
        app.openGenUIArtifact("actions")
        let page = app.otherElements["artifact"]
        let pageAdd = page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Add Stripe keys")).firstMatch
        XCTAssertTrue(pageAdd.waitForExistence(timeout: 20), "the page never drew its Gen UI")
        XCTAssertEqual(app.webViews.count, 0, "the entry opened as a page")
        sleep(1)
        shoot("unlisted-page")
    }

    /// For the eye: a secret card at the largest text size, where its
    /// variable names are wider than their column and break at `_`.
    func testVariableNamesBreakAtUnderscoresWhenNarrow() {
        app.launchGenUIChat("13-secret", arguments: ["-genuiDirect", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let name = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "STRIPE_WEBHOOK_SECRET")).firstMatch
        reach(name)
        shoot("underscore-breaks")
    }

    /// For the eye: a secret button before and after its form saved, light
    /// and dark: the same label and colours, its lock turned to a check.
    func testASavedSecretButtonShowsACheck() {
        for mode in ["light", "dark"] {
            app.launchGenUIChat("13-secret", arguments: mode == "dark" ? ["-chatDark"] : [])
            app.openGenUIArtifact("13-secret")
            let add = button("Add Stripe keys")
            reach(add)
            shoot("secret-unsaved-\(mode)")
            add.tap()
            XCTAssertTrue(app.navigationBars["New Secret"].waitForExistence(timeout: 10), "no secret form")
            let first = app.secureTextFields["genui-secret-value-0"]
            XCTAssertTrue(first.waitForExistence(timeout: 5))
            first.tap()
            // Return goes on: past the next variable's name to its value.
            first.typeText("sk_test_123\n")
            app.typeText("\n")
            app.typeText("whsec_123")
            shoot("secret-filled-\(mode)")
            app.buttons["genui-secret-save"].tap()
            XCTAssertTrue(app.navigationBars["Secret Added"].waitForExistence(timeout: 10), "not saved")
            app.buttons["genui-secret-done"].tap()
            XCTAssertTrue(add.waitForExistence(timeout: 5))
            XCTAssertEqual(add.label, "Add Stripe keys")
            sleep(1)
            shoot("secret-saved-\(mode)")
        }
    }

    /// Reopening the same version from the conversation keeps its saved
    /// answer in both appearances.
    func testASecretStaysSavedWhenTheArtifactIsReopened() {
        for mode in ["light", "dark"] {
            app.launchGenUIChat("actions", arguments: mode == "dark" ? ["-chatDark"] : [])
            app.openGenUIArtifact("actions")
            let add = button("Add Stripe keys")
            reach(add)
            add.tap()
            saveSecret()
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(app.otherElements["artifact"].waitForNonExistence(timeout: 5))
            app.openGenUIArtifact("actions")
            reach(add)
            shoot("reopened-page-\(mode)")
            add.tap()
            XCTAssertTrue(app.navigationBars["Change Secret"].waitForExistence(timeout: 10), "\(mode): the artifact lost the saved secret")
            XCTAssertEqual(app.secureTextFields["genui-secret-value-0"].placeholderValue, "Keep the stored value")
            app.buttons["genui-secret-cancel"].tap()
        }
    }

    /// The open secret form, its first value typed, saved and closed.
    private func saveSecret() {
        XCTAssertTrue(app.navigationBars["New Secret"].waitForExistence(timeout: 10), "no secret form")
        let value = app.secureTextFields["genui-secret-value-0"]
        XCTAssertTrue(value.waitForExistence(timeout: 5))
        value.tap()
        value.typeText("sk_test_123")
        app.buttons["genui-secret-save"].tap()
        XCTAssertTrue(app.navigationBars["Secret Added"].waitForExistence(timeout: 10), "not saved")
        app.buttons["genui-secret-done"].tap()
    }

    /// The secret form: prefilled, a value typed, saved, said so; tapped
    /// again it opens on the secret it made, to change it.
    func testASecretIsAddedThenChanged() {
        app.launchGenUIChat("actions")
        app.openGenUIArtifact("actions")
        let add = button("Add Stripe keys")
        reach(add)
        add.tap()
        XCTAssertTrue(app.navigationBars["New Secret"].waitForExistence(timeout: 10), "no secret form")
        let name = app.textFields["genui-secret-name"]
        XCTAssertEqual(name.value as? String, "stripe")
        XCTAssertEqual(app.textFields["genui-secret-variable-0"].value as? String, "STRIPE_SECRET_KEY")
        let value = app.secureTextFields["genui-secret-value-0"]
        XCTAssertTrue(value.waitForExistence(timeout: 5))
        XCTAssertEqual(value.placeholderValue, "Value")
        shoot("secret-form-empty")
        value.tap()
        value.typeText("sk_test_123")
        shoot("secret-form")
        app.buttons["genui-secret-save"].tap()
        XCTAssertTrue(app.navigationBars["Secret Added"].waitForExistence(timeout: 10), "not saved")
        XCTAssertTrue(app.staticTexts["Added stripe"].exists)
        shoot("secret-added")
        app.buttons["genui-secret-done"].tap()
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        sleep(1)
        shoot("secret-marked")

        add.tap()
        XCTAssertTrue(app.navigationBars["Change Secret"].waitForExistence(timeout: 10), "not opened on the saved secret")
        XCTAssertEqual(app.secureTextFields["genui-secret-value-0"].placeholderValue, "Keep the stored value")
        shoot("secret-change")
        app.buttons["genui-secret-save"].tap()
        XCTAssertTrue(app.navigationBars["Secret Updated"].waitForExistence(timeout: 10), "not changed")
        app.buttons["genui-secret-done"].tap()
    }
}

