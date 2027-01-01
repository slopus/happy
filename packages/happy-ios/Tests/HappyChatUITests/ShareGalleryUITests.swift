import XCTest
import UIKit

/// Share anything on iOS, every case, over the cluster harness's `-shares`
/// server (the fixtures every platform's screenshots share): where Share
/// is, its one sheet (Copy link, Share… and the chats), the chat it opens
/// with the link after the draft, and the cards the server's previews draw. With
/// `HAPPY_PREVIEW_DIR` set, it writes each screen under its shared name.
final class ShareGalleryUITests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = true; _ = skipsQuiescence }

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

    private func launch(_ open: String?, _ more: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-shares", "-shell", "-online"] + (open.map { ["-open", $0] } ?? []) + more
        app.launch()
        sleep(7)
        return app
    }

    private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    private func labelled(_ app: XCUIApplication, _ words: String, in scope: XCUIElement? = nil) -> XCUIElement {
        (scope ?? app).descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    private func exactly(_ app: XCUIApplication, _ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", words)).firstMatch
    }

    /// The screen's Share; an artifact's page shows it as its browser's.
    private func shareButton(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        let button = any(app, identifier)
        if identifier == "artifact-share", !button.waitForExistence(timeout: 6) { return any(app, "browser-share") }
        return button
    }

    private enum Step { case tap(String), menu(String, String), hold(String), holdAt(String, CGFloat, CGFloat), open(String, then: String), nothing }

    /// The chats each Share's sheet listed, by entry: every one the same.
    private var listed: [String: Int] = [:]

    private func entry(_ name: String, _ open: String?, _ step: Step, _ more: [String] = [], then submenu: String? = "Share") {
        let app = launch(open, more)
        switch step {
        case .tap(let identifier):
            let button = shareButton(app, identifier)
            XCTAssertTrue(button.waitForExistence(timeout: 10), "\(name): no \(identifier)")
            button.tap()
        case .holdAt(let words, let dx, let dy):
            // A point off the element, in its heights: a photo under its words.
            let row = labelled(app, words)
            XCTAssertTrue(row.waitForExistence(timeout: 10), "\(name): no \(words)")
            if row.exists { row.coordinate(withNormalizedOffset: CGVector(dx: dx, dy: dy)).press(forDuration: 1.2) }
        case .menu(let identifier, let item):
            let button = any(app, identifier)
            XCTAssertTrue(button.waitForExistence(timeout: 10), "\(name): no \(identifier)")
            button.tap()
            // The menu's item, not a header's Share of the same name.
            let inMenu = app.collectionViews.buttons[item].firstMatch
            let submenu = inMenu.waitForExistence(timeout: 3) ? inMenu : exactly(app, item)
            XCTAssertTrue(submenu.waitForExistence(timeout: 5), "\(name): no \(item)")
            submenu.tap()
        case .hold(let words):
            let row = labelled(app, words)
            XCTAssertTrue(row.waitForExistence(timeout: 10), "\(name): no \(words)")
            if row.exists { row.press(forDuration: 1.2) }
        case .open(let words, let then):
            let row = labelled(app, words)
            XCTAssertTrue(row.waitForExistence(timeout: 10), "\(name): no \(words)")
            row.tap()
            sleep(3)
            let held = labelled(app, then)
            XCTAssertTrue(held.waitForExistence(timeout: 10), "\(name): no \(then)")
            held.press(forDuration: 1.2)
        case .nothing: break
        }
        // A Share… inside a held row's menu or a sheet: opened too.
        if let submenu, !any(app, "share-modal").waitForExistence(timeout: 2) {
            // In a held message's sheet or menu first: the header has a Share too.
            sleep(1)
            let sheet = app.sheets.buttons[submenu].firstMatch
            let held = any(app, "hold-menu").descendants(matching: .any).matching(NSPredicate(format: "label == %@", submenu)).firstMatch
            let item = sheet.exists ? sheet : held.exists ? held : exactly(app, submenu)
            if item.waitForExistence(timeout: 5) { item.tap() }
        }
        XCTAssertTrue(any(app, "share-modal").waitForExistence(timeout: 8), "\(name): no Share sheet")
        sleep(3)
        listed[name] = any(app, "chat-picker-list").cells.count
        keep(name)
        app.terminate()
    }

    func testWhereShareIs() {
        entry("01-entry-task", "share:chat:a-crash", .tap("chat-share"))
        entry("02-entry-bot", "share:chat:a-release", .tap("chat-share"))
        entry("03-entry-subtask", "share:chat:a-mig", .tap("chat-share"))
        entry("04-entry-automaton", "share:chat:a-digest", .tap("automaton-share"))
        entry("05-entry-channel", "channel:general", .tap("channel-share"))
        entry("06-entry-dm", "channel:dm-ann", .tap("channel-share"))
        entry("07-entry-person", "share:user", .tap("user-profile-share"))
        entry("08-entry-artifact", "share:artifact", .tap("artifact-share"))
        entry("09-entry-space", "share:spaces", .hold("Launch dashboard"))
        entry("10-entry-vault", "share:vault", .menu("vault-more", "Share"))
        entry("11-entry-vault-file", "share:vault", .open("docs", then: "plan.md"))
        entry("12-entry-document", "share:document", .menu("document.more", "Share"))
        entry("13-entry-message", "channel:general", .hold("The release notes are ready"), ["-up", "700"])
        entry("15-entry-video", "channel:general", .hold("The walkthrough"))
        entry("16-entry-file", "channel:general", .hold("And the checklist"))
        entry("17-entry-settings", "share:members", .tap("settings-share"))
        // One place supplies the chats: every Share lists the same, and some.
        XCTAssertFalse(listed.values.contains(0), "a Share's sheet with no chats: \(listed)")
        XCTAssertEqual(Set(listed.values).count, 1, "Shares listing different chats: \(listed)")
        print("share-chats \(listed.sorted { $0.key < $1.key })")
    }

    /// A held photo: the file's sheet, its message's Share items after.
    func testAPhotosShare() {
        entry("14-entry-photo", "channel:general", .holdAt("Shall we launch on Monday", 0.5, 4), ["-up", "500"])
        XCTAssertNotEqual(listed["14-entry-photo"], 0)
    }

    /// The Q4 report's Share: its sheet up.
    private func sendTo() -> XCUIApplication {
        let app = launch("share:artifact")
        let share = shareButton(app, "artifact-share")
        XCTAssertTrue(share.waitForExistence(timeout: 10), "no artifact Share")
        share.tap()
        let item = app.collectionViews.buttons["Share"].firstMatch
        if !any(app, "share-modal").waitForExistence(timeout: 3), item.waitForExistence(timeout: 3) { item.tap() }
        XCTAssertTrue(any(app, "chat-picker-list").waitForExistence(timeout: 8), "no Share sheet")
        sleep(2)
        return app
    }

    /// Share's sheet from a bot's and a task's header: Share <name>,
    /// Copy link and Share…, then the chats.
    func testTheModal() {
        for (name, open) in [("50-modal-bot", "share:chat:a-release"), ("51-modal-task", "share:chat:a-crash")] {
            let app = launch(open)
            let share = any(app, "chat-share")
            XCTAssertTrue(share.waitForExistence(timeout: 10), "\(name): no chat Share")
            share.tap()
            XCTAssertTrue(any(app, "share-copy-link").waitForExistence(timeout: 5), "\(name): no Copy link")
            XCTAssertTrue(any(app, "share-system").exists, "\(name): no Share…")
            sleep(3)
            XCTAssertGreaterThan(any(app, "chat-picker-list").cells.count, 0, "\(name): no chats")
            keep(name)
            app.terminate()
        }
    }

    /// Every Share says plain "Share": a held message's menu, then the
    /// sheet it opens, side by side.
    func testTheLabels() {
        let app = launch("channel:general", ["-up", "700"])
        let row = labelled(app, "The release notes are ready")
        XCTAssertTrue(row.waitForExistence(timeout: 10), "no message")
        row.press(forDuration: 1.2)
        let share = any(app, "hold-menu").descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Share")).firstMatch
        XCTAssertTrue(share.waitForExistence(timeout: 5), "no plain Share in the hold menu")
        sleep(1)
        let menu = XCUIScreen.main.screenshot().image
        share.tap()
        XCTAssertTrue(any(app, "share-system").waitForExistence(timeout: 8), "no sheet")
        XCTAssertEqual(any(app, "share-system").label, "Share")
        sleep(3)
        let sheet = XCUIScreen.main.screenshot().image
        // The two screens next to each other, in one picture.
        let size = CGSize(width: menu.size.width * 2 + 40, height: menu.size.height)
        let both = UIGraphicsImageRenderer(size: size).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            menu.draw(at: .zero)
            sheet.draw(at: CGPoint(x: menu.size.width + 40, y: 0))
        }
        let attachment = XCTAttachment(image: both)
        attachment.name = "70-labels"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"], let png = both.pngData() {
            try? png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("70-labels.png"))
        }
        app.terminate()
    }

    func testTheSheetAndThePicker() {
        // A header's Share opens the sheet.
        var app = launch("share:chat:a-crash")
        let share = any(app, "chat-share")
        XCTAssertTrue(share.waitForExistence(timeout: 10), "no chat Share")
        share.tap()
        let copy = any(app, "share-copy-link")
        XCTAssertTrue(copy.waitForExistence(timeout: 5), "no Copy link")
        sleep(2)
        keep("20-sheet")
        // Copy link: copied, and said so a moment where it was tapped.
        copy.tap()
        XCTAssertTrue(exactly(app, "Link copied").waitForExistence(timeout: 2), "no Link copied")
        keep("20b-copied")
        app.terminate()
        app = sendTo()
        keep("21-sendto-picker")
        let search = app.searchFields.firstMatch.exists ? app.searchFields.firstMatch : app.textFields.firstMatch
        search.tap()
        search.typeText("ann")
        sleep(2)
        keep("22-sendto-search")
        app.terminate()
    }

    func testTheChatOpensWithTheLinkAfterItsDraft() {
        for (name, chat) in [("23-appended-task", "Fix login crash"), ("24-appended-bot", "Release Bot"), ("25-appended-channel", "general"), ("26-appended-dm", "Ann Lee")] {
            let app = sendTo()
            let row = labelled(app, chat, in: any(app, "chat-picker-list"))
            XCTAssertTrue(row.waitForExistence(timeout: 8), "\(name): no \(chat) in the picker")
            row.tap()
            sleep(4)
            // After the draft, and a chip rather than its Markdown.
            let composer = app.textViews["composer"]
            let landed = expectation(for: NSPredicate { _, _ in (composer.value as? String)?.hasPrefix("Can you check this \u{202F}@Q4 report") == true }, evaluatedWith: nil)
            XCTAssertEqual(XCTWaiter().wait(for: [landed], timeout: 10), .completed, "\(name): \((composer.value as? String).debugDescription)")
            keep(name)
            app.terminate()
        }
    }

    func testTheCards() {
        let cards = ["30-card-task": "task", "31-card-bot": "bot", "32-card-channel": "channel", "33-card-dm": "dm", "34-card-person": "person",
                     "35-card-artifact": "artifact", "36-card-space": "space", "37-card-vault-file": "vault-file", "38-card-message": "message",
                     "39-card-photo-message": "photo-message", "40-card-settings": "settings", "41-card-no-access": "no-access"]
        for (name, card) in cards.sorted(by: { $0.key < $1.key }) {
            let app = launch("channel:general", ["-card", card, "-bottom"])
            sleep(2)
            keep(name)
            app.terminate()
        }
        let app = launch("share:chat:a-crash")
        sleep(2)
        keep("42-card-in-agent-message")
        app.terminate()
    }
}

