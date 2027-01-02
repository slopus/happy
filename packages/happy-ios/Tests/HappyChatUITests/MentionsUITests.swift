import XCTest

/// The agent composer's `@` mentions with a finger (`-screen mentions`: a
/// team's computer whose bootstrap names Steve, signed in, and five
/// teammates). `@` and a few letters open the palette on the people whose
/// names hold them; a tap writes "@Name", and the message goes as the
/// person's link, which the transcript draws as the mention.
@MainActor
final class MentionsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
    }

    private func row(_ name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func mention(_ arguments: [String]) -> XCUIElement {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "mentions"] + arguments
        app.launch()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 30), "no composer")
        composer.tap()
        composer.typeText("Ask @")
        XCTAssertTrue(row("Ada Lovelace").waitForExistence(timeout: 5), "the palette never opened")
        XCTAssertTrue(row("Max Müller").exists)
        XCTAssertFalse(row("Steve").exists, "the reader is not offered")

        composer.typeText("an")
        XCTAssertTrue(row("Anna Petrova").waitForExistence(timeout: 3))
        XCTAssertFalse(row("Ada Lovelace").exists, "filtered by the name")
        keep("palette @an")

        row("Anna Petrova").tap()
        // A chip: her name between narrow spaces, then a mark that draws nothing.
        XCTAssertEqual(composer.value as? String, "Ask \u{202F}@Anna Petrova\u{202F}\u{2060} ")
        XCTAssertTrue(row("Anna Petrova").waitForNonExistence(timeout: 3), "the palette closes after the pick")
        return composer
    }

    func testATaskChatOnHappyCloudMentionsATeammate() {
        let composer = mention([])
        composer.typeText("about the visuals")
        app.buttons["Send"].firstMatch.tap()
        let sent = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "@Anna Petrova about the visuals")).firstMatch
        XCTAssertTrue(sent.waitForExistence(timeout: 5), "nothing was sent: \(app.debugDescription)")
        keep("sent")
    }

    /// A computer picked and sent reads as its name; an agent's link to one
    /// opens its page, and one to a repository the web's Repositories.
    func testAComputerIsMentionedAndLinksOpen() {
        app = XCUIApplication()
        app.launchArguments = ["-screen", "mentions"]
        app.launch()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 30), "no composer")
        composer.tap()
        composer.typeText("Build it on @acme")
        XCTAssertTrue(row("acme-builder").waitForExistence(timeout: 5), "no computer offered")
        XCTAssertTrue(row("acme-app").exists, "no repository offered")
        row("acme-builder").tap()
        composer.typeText("please")
        app.buttons["Send"].firstMatch.tap()
        let sent = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Build it on acme-builder please")).firstMatch
        XCTAssertTrue(sent.waitForExistence(timeout: 5), "nothing was sent: \(app.debugDescription)")
        Thread.sleep(forTimeInterval: 1)
        keep("sent computer")

        // The transcript draws its words: its links are tapped where they stand.
        let reply = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'message' AND label BEGINSWITH 'Here is a first plan'")).firstMatch
        reply.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.775)).tap()
        XCTAssertTrue(app.navigationBars["acme-builder"].waitForExistence(timeout: 5), "its page never opened: \(app.debugDescription)")
        keep("computer page")
        app.navigationBars.buttons.firstMatch.tap()

        XCTAssertTrue(composer.waitForExistence(timeout: 5))
        reply.coordinate(withNormalizedOffset: CGVector(dx: 0.592, dy: 0.643)).tap()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 15) || app.buttons["Done"].exists || app.buttons["Close"].exists, "the web's Repositories never opened: \(app.debugDescription)")
        keep("repositories")
    }

    func testNewWorkOnAHappyAgentDaemonMentionsATeammate() {
        _ = mention(["-server", "agent", "-open", "new"])
    }
}
