import XCTest

/// The composer's "+" through the whole app (`-screen split`:
/// AppCoordinator's window and its ShellViewController), with the drawn
/// library (`-attachLibrary authorized`: picture 0 a photo, picture 1 a
/// video), in the Happy Agent chat, the Happy CLI chat and the empty Happy
/// CLI chat compose opens before there is a session (`-composeMachine`:
/// its first send makes one on the seeded computer). Taps go through
/// hit-testing, as a finger's do: the hosted tests send the controls'
/// actions straight, which is how the menu could stop answering a
/// finger with every one of them passing.
///
/// "+" opens the menu, with and without the keyboard; a photo or a video
/// picked in the grid waits in the composer once the count is tapped, and
/// lands in the transcript with the composer's Send, leaving nothing. On
/// an iPad each runs in the split and in a window narrowed to one stack.
///
/// The Happy CLI account is seeded offline and can't encrypt, so its
/// upload stops at the outbox's "Not sent"; the upload itself is
/// HostedLegacyAttachTests'. The agent's computer takes the video's upload.
@MainActor
final class AttachButtonUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
    }

    private var add: XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", ["Add photo", "Add a picture"])).firstMatch }
    private var sheet: XCUIElement { app.descendants(matching: .any)["attach-sheet"] }
    private var agentMedia: XCUIElementQuery { app.descendants(matching: .any).matching(identifier: "media") }
    private var cliFiles: XCUIElementQuery { app.staticTexts.matching(NSPredicate(format: "label == %@", "File")) }

    /// The layouts to run in: a phone's one; an iPad's split and narrowed.
    private var layouts: [[String]] {
        UIDevice.current.userInterfaceIdiom == .pad ? [[], ["-narrow"]] : [[]]
    }

    /// With `-composeMachine`, compose is tapped first: the empty Happy CLI
    /// chat, before it has a session, its first send making one there.
    private func launch(_ arguments: [String]) {
        app?.terminate()
        app = XCUIApplication()
        app.launchArguments = ["-screen", "split", "-attachLibrary", "authorized"] + arguments
        app.launch()
        let composes = arguments.contains("-composeMachine")
        let compose = app.buttons["compose"]
        XCTAssertTrue(composes ? compose.waitForExistence(timeout: 20) : add.waitForExistence(timeout: 20), "\(arguments): \(composes ? "no compose" : "the chat never showed its +")")
        if arguments.contains("-narrow") {
            let window = app.windows.firstMatch
            let deadline = Date().addingTimeInterval(10)
            while window.frame.width >= 768, Date() < deadline { usleep(200_000) }
        }
        if composes {
            sleep(1)
            compose.tap()
            XCTAssertTrue(add.waitForExistence(timeout: 10), "\(arguments): the empty chat hides its +")
        }
        sleep(2)
    }

    private func waitGone(_ element: XCUIElement, _ seconds: TimeInterval = 8) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while element.exists, Date() < deadline { usleep(200_000) }
        return !element.exists
    }

    /// "+" opens the menu; its close takes it away.
    private func opensAndCloses(_ name: String) {
        add.tap()
        XCTAssertTrue(sheet.waitForExistence(timeout: 5), "\(name): the + opened nothing")
        sleep(1)
        app.buttons["attach-close"].tap()
        XCTAssertTrue(waitGone(sheet), "\(name): the menu never closed")
        sleep(1)
    }

    private func plusOpensTheMenu(_ arguments: [String]) {
        for layout in layouts {
            launch(arguments + layout)
            let name = "\(arguments + layout)"
            opensAndCloses("\(name) first")
            opensAndCloses("\(name) again")
            app.textViews.firstMatch.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "\(name): no keyboard")
            sleep(1)
            opensAndCloses("\(name) with the keyboard")
        }
    }

    /// Picture `index` picked by its circle, added with the count: the menu
    /// goes and it waits, unsent, until the composer's Send, after which
    /// the composer holds nothing and `landed` turns true.
    private func sendsPicture(_ index: Int, _ arguments: [String], landed: () -> Bool) {
        for layout in layouts {
            launch(arguments + layout)
            let name = "\(arguments + layout) picture \(index)"
            add.tap()
            XCTAssertTrue(sheet.waitForExistence(timeout: 5), "\(name): the + opened nothing")
            let cell = app.descendants(matching: .any)["attach-photo:\(index)"]
            XCTAssertTrue(cell.waitForExistence(timeout: 10), "\(name): the grid never showed it")
            sleep(1)
            cell.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0)).withOffset(CGVector(dx: -17.5, dy: 17.5)).tap()
            let count = app.descendants(matching: .any)["attach-count"]
            XCTAssertTrue(count.waitForExistence(timeout: 3), "\(name): picking showed no count")
            sleep(1)
            count.tap()
            XCTAssertTrue(waitGone(sheet), "\(name): the count didn't close the menu")
            XCTAssertTrue(app.descendants(matching: .any)["composer-attachment"].waitForExistence(timeout: 10), "\(name): it didn't wait in the composer")
            sleep(2)
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "staged-\(index)"
            shot.lifetime = .keepAlways
            add(shot)
            XCTAssertFalse(landed(), "\(name): the menu sent it")
            app.buttons["Send"].firstMatch.tap()
            let deadline = Date().addingTimeInterval(15)
            while !landed(), Date() < deadline { usleep(250_000) }
            XCTAssertTrue(landed(), "\(name): nothing landed in the transcript")
            XCTAssertFalse(app.descendants(matching: .any)["composer-attachment"].exists, "\(name): it still waits in the composer")
        }
    }

    func testThePlusOpensTheMenuInTheAgentChat() { plusOpensTheMenu(["-agent", "-open", "ipad-agent"]) }
    func testThePlusOpensTheMenuInTheCLIChat() { plusOpensTheMenu(["-open", "seeded-tab-1"]) }

    /// The count at the sheet's top right, tapped as a finger does: the
    /// menu goes and the picture waits in the composer, unsent, until its
    /// Send.
    func testTheCountAtTheTopRightPutsAPhotoInTheComposer() {
        for layout in layouts {
            launch(["-agent", "-open", "ipad-agent"] + layout)
            add.tap()
            XCTAssertTrue(sheet.waitForExistence(timeout: 5), "\(layout): the + opened nothing")
            let cell = app.descendants(matching: .any)["attach-photo:0"]
            XCTAssertTrue(cell.waitForExistence(timeout: 10), "\(layout): the grid never showed it")
            sleep(1)
            cell.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0)).withOffset(CGVector(dx: -17.5, dy: 17.5)).tap()
            let count = app.descendants(matching: .any)["attach-count"]
            XCTAssertTrue(count.waitForExistence(timeout: 3), "\(layout): picking showed no count")
            XCTAssertFalse(app.descendants(matching: .any)["attach-send"].exists, "\(layout): the menu still sends")
            XCTAssertGreaterThan(count.frame.midX, sheet.frame.midX, "\(layout): the count isn't at the right")
            sleep(1)
            count.tap()
            XCTAssertTrue(waitGone(sheet), "\(layout): the count didn't close the menu")
            let staged = app.descendants(matching: .any)["composer-attachment"]
            XCTAssertTrue(staged.waitForExistence(timeout: 10), "\(layout): it didn't wait in the composer")
            sleep(2)
            XCTAssertEqual(agentMedia.count, 0, "\(layout): the count sent it")
            app.buttons["Send"].tap()
            let deadline = Date().addingTimeInterval(15)
            while agentMedia.count == 0, Date() < deadline { usleep(250_000) }
            XCTAssertGreaterThan(agentMedia.count, 0, "\(layout): the composer's Send didn't send it")
        }
    }

    func testTheAgentChatSendsAPhoto() {
        sendsPicture(0, ["-agent", "-open", "ipad-agent"]) { agentMedia.count > 0 }
    }

    func testTheAgentChatSendsAVideo() {
        sendsPicture(1, ["-agent", "-open", "ipad-agent"]) { agentMedia.count > 0 }
    }

    func testTheCLIChatSendsAPhoto() {
        sendsPicture(0, ["-open", "seeded-tab-1"]) { cliFiles.count > 0 }
    }

    func testTheCLIChatSendsAVideo() {
        sendsPicture(1, ["-open", "seeded-tab-1"]) { cliFiles.count > 0 }
    }

    // The empty Happy CLI chat compose opens, before it has a session: "+"
    // is there, and a photo picked in the menu and sent makes the session and lands
    // in its transcript (its upload is HostedComposeAttachTests').
    func testThePlusOpensTheMenuInTheEmptyCLIChat() { plusOpensTheMenu(["-composeMachine"]) }

    func testTheEmptyCLIChatSendsAPhotoIntoTheNewSession() {
        sendsPicture(0, ["-composeMachine"]) { cliFiles.count > 0 }
    }
}
