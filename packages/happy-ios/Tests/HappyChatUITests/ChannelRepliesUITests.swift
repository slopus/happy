import XCTest

/// Replies and forwards in a channel, over the cluster harness's
/// `-replies` channel: every kind of quote and forwarded message, Reply and
/// Forward on a hold, the composer's bar, a reply sent with its quote, a
/// quote's tap reading a message far up, and the forward sheet, with a chat
/// that refuses once. With `HAPPY_PREVIEW_DIR` set, it writes the screens.
final class ChannelRepliesUITests: XCTestCase {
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

    private func launch(_ more: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-replies", "-open", "channel:release"] + more
        app.launch()
        sleep(8)
        return app
    }

    private func element(_ app: XCUIApplication, _ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    /// On the bubble of a message of one's own, which stands at its row's
    /// right: the row's middle is beside it on an iPad and an open Duo.
    private func ownBubble(_ row: XCUIElement) -> XCUICoordinate {
        row.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5)).withOffset(CGVector(dx: -80, dy: 0))
    }

    /// `x` from the left of someone else's row, where its bubble stands.
    private func bubble(_ row: XCUIElement, x: CGFloat, dy: CGFloat) -> XCUICoordinate {
        row.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: dy)).withOffset(CGVector(dx: x, dy: 0))
    }

    private func screens(_ suffix: String, _ more: [String] = []) {
        var app = launch(more)
        keep("transcript-foot-\(suffix)")
        app.otherElements["channel-list"].swipeDown(velocity: .slow)
        sleep(2)
        keep("transcript-quotes-\(suffix)")
        app.terminate()
        app = launch(more + ["-act", "rel42", "Reply"])
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        sleep(2)
        keep("reply-bar-\(suffix)")
        app.terminate()
        app = launch(more + ["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(picker(app).waitForExistence(timeout: 8))
        app.descendants(matching: .any)["chat-channel-general"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        sleep(2)
        keep("forward-bar-\(suffix)")
        app.terminate()
    }

    func testTheScreensInLight() { screens("light") }

    func testTheScreensInDark() {
        screens("dark", ["-dark"])
    }

    func testTheScreensAtALargeTextSize() {
        screens("large-text", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityM"])
    }

    func testAHoldOffersReplyAndForwardAndNoEditOnAForward() {
        let app = launch()
        let row = element(app, "See you at the demo.")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        ownBubble(row).press(forDuration: 1.2)
        XCTAssertTrue(app.descendants(matching: .any)["Reply"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["Forward"].firstMatch.exists)
        XCTAssertFalse(app.descendants(matching: .any)["Edit"].firstMatch.exists)
        sleep(1)
        keep("menu-light")
        app.descendants(matching: .any)["Reply"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.buttons["composer-reply-close"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForNonExistence(timeout: 5))
        app.terminate()
    }

    func testAReplyIsSentWithItsQuoteAndTheBarGoes() {
        let app = launch(["-act", "rel40", "Reply"])
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("On it")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "In reply to Olga: Is the build out yet?, On it").waitForExistence(timeout: 5))
        sleep(1)
        keep("reply-sent-light")
        app.terminate()
    }

    func testAReplyToADeletedMessageSaysSoAndStays() {
        let app = launch(["-replygone", "-act", "rel40", "Reply"])
        XCTAssertTrue(app.descendants(matching: .any)["composer-reply-text"].waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("On it")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 8))
        XCTAssertTrue(app.alerts.staticTexts["The message you’re replying to was deleted."].exists)
        keep("reply-deleted-alert-light")
        app.alerts.buttons.firstMatch.tap()
        XCTAssertTrue(element(app, "On it").exists)
        app.terminate()
    }

    func testAQuotesTapReadsAMessageFarUp() {
        let app = launch()
        let row = element(app, "I can take that one.")
        // Further up than one swipe takes a short window (an open Duo's).
        for _ in 0..<4 {
            app.otherElements["channel-list"].swipeDown(velocity: .slow)
            sleep(1)
            if row.exists { break }
        }
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        app.bringIntoReach(row, dy: row.frame.height * 0.45)
        // The quote is over the words, under the name.
        bubble(row, x: 120, dy: 0.45).tap()
        XCTAssertTrue(element(app, "Message 6, long ago.").waitForExistence(timeout: 8))
        let original = element(app, "Who can write the release notes for Friday?")
        XCTAssertTrue(original.waitForExistence(timeout: 5))
        XCTAssertTrue(original.isHittable)
        XCTAssertFalse(element(app, "This message isn’t available").exists)
        keep("quote-opened-light")
        app.terminate()
    }

    private func picker(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["share-modal"] }
    private func chat(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)["chat-\(id)"].firstMatch }
    private func bar(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["composer-reply-text"] }

    /// The sidebar's order, the source included, and no keyboard over it.
    func testForwardUsesShareAndIncludesTheSourceChat() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        XCTAssertEqual(app.keyboards.count, 0)
        XCTAssertTrue(chat(app, "channel-release").exists)
        XCTAssertTrue(app.navigationBars["Forward message"].exists)
        XCTAssertLessThan(chat(app, "channel-general").frame.minY, chat(app, "channel-olga").frame.minY)
        XCTAssertLessThan(chat(app, "channel-olga").frame.minY, chat(app, "channel-launch").frame.minY)
        XCTAssertTrue(chat(app, "channel-launch").label.hasPrefix("launch, Chief of Staff: Done."), chat(app, "channel-launch").label)
        app.buttons["chat-picker-cancel"].tap()
        XCTAssertTrue(picker(app).waitForNonExistence(timeout: 5))
        app.terminate()
    }

    func testAForwardWaitsOnTheChatPickedAndGoesAfterWhatIsTyped() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        chat(app, "channel-general").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertEqual(bar(app).label, "Forwarding from Olga, Is the build out yet?")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.textViews["composer"].typeText("Anyone?")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "Anyone?").waitForExistence(timeout: 5))
        let landed = element(app, "Forwarded from Olga")
        XCTAssertTrue(landed.waitForExistence(timeout: 5))
        XCTAssertLessThan(element(app, "Anyone?").frame.minY, landed.frame.minY)
        sleep(2)
        keep("forward-sent-light")
        app.terminate()
    }

    func testAnEmptyComposerSendsTheForwardAlone() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-olga").waitForExistence(timeout: 8))
        chat(app, "channel-olga").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "Forwarded from Olga").waitForExistence(timeout: 5))
        app.terminate()
    }

    func testTheForwardStaysWithItsChatUntilClosed() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        chat(app, "channel-general").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.barButton.tap()
        // #release again, with no bar of its own.
        XCTAssertTrue(element(app, "See you at the demo.").waitForExistence(timeout: 5))
        XCTAssertFalse(bar(app).isHittable)
        app.barButton.tap()
        let general = element(app, "general")
        XCTAssertTrue(general.waitForExistence(timeout: 5))
        general.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.buttons["composer-reply-close"].tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        app.terminate()
    }

    func testAReplyStaysWithItsDraftAfterLeavingTheChat() {
        let app = launch(["-act", "rel40", "Reply"])
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("On it")
        sleep(1)
        app.barButton.tap()
        let release = element(app, "release")
        XCTAssertTrue(release.waitForExistence(timeout: 5))
        release.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertEqual(bar(app).label, "Replying to Olga, Is the build out yet?")
        XCTAssertEqual(app.textViews["composer"].value as? String, "On it")
        app.terminate()
    }

    func testForwardedFromOpensTheOriginal() {
        let app = launch()
        app.otherElements["channel-list"].swipeDown(velocity: .slow)
        sleep(1)
        let row = element(app, "And the release checklist.")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        // The line is over the words, under the name.
        bubble(row, x: 140, dy: 0.45).tap()
        XCTAssertTrue(element(app, "Here are the hero shot and the walkthrough.").waitForExistence(timeout: 8))
        XCTAssertTrue(element(app, "And the release checklist.").waitForExistence(timeout: 5))
        sleep(1)
        keep("forwarded-from-opened-light")
        app.terminate()
    }

    private func forwardTask(_ suffix: String, destination: String) {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-replies", "-open", "forwardtask"] + Self.agents + (suffix == "dark" ? ["-dark"] : [])
        app.launch()
        defer { app.terminate() }
        let answer = element(app, "The release notes are ready for review.")
        XCTAssertTrue(answer.waitForExistence(timeout: 20))
        sleep(1)
        bubble(answer, x: 96, dy: 0.29).press(forDuration: 1.2)
        let action = app.descendants(matching: .any)["Forward"].firstMatch
        XCTAssertTrue(action.waitForExistence(timeout: 5))
        if destination == "channel-general" { keep("task-menu-\(suffix)") }
        action.tap()
        let target = chat(app, destination)
        XCTAssertTrue(target.waitForExistence(timeout: 8))
        sleep(1)
        if destination == "channel-general" { keep("task-sheet-\(suffix)") }
        target.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertTrue(bar(app).label.contains("The release notes are ready for review."))
        sleep(1)
        let kind = destination == "channel-general" ? "channel" : "agent"
        keep("task-\(kind)-bar-\(suffix)")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 8))
        sleep(2)
        keep("task-\(kind)-sent-\(suffix)")
    }

    private func replyToAgent(automation: Bool, dark: Bool) {
        let app = XCUIApplication()
        let target = automation ? ["-automata", "-looks", "-open", "automaton"] : ["-messaging", "-shell", "-online", "-open", "forwardtask"]
        app.launchArguments = ["-screen", "cluster", "-replies"] + Self.agents + target + (dark ? ["-dark"] : [])
        app.launch()
        defer { app.terminate() }
        let words = automation ? "Where should Android go?" : "The release notes are ready for review."
        let row = element(app, words)
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        sleep(2)
        app.bringIntoReach(row, dy: automation ? 45 : 18)
        let start = row.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 110, dy: automation ? 45 : 18))
        start.press(forDuration: 1.2)
        let action = app.buttons["Reply"].firstMatch
        XCTAssertTrue(action.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Forward"].firstMatch.exists)
        action.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 6))
        XCTAssertTrue(bar(app).label.contains(words))
        let prefix = "reply-" + (automation ? "automaton" : "task") + (dark ? "-dark" : "-light")
        sleep(1)
        keep(prefix + "-bar")
        let input = app.textViews["composer"].firstMatch
        input.typeText(automation ? "Use the internal track." : "Please send them to me.")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        sleep(2)
        XCTAssertFalse(element(app, "Private quote framing").exists)
        keep(prefix + "-sent")
    }

    func testReplyTaskLight() { replyToAgent(automation: false, dark: false) }
    func testReplyTaskDark() { replyToAgent(automation: false, dark: true) }
    func testReplyAutomatonLight() { replyToAgent(automation: true, dark: false) }
    func testReplyAutomatonDark() { replyToAgent(automation: true, dark: true) }

    private func swipeReply(_ kind: String, dark: Bool) {
        let app = XCUIApplication()
        var target = ["-messaging", "-shell", "-online", "-open", "channel:release"]
        var words = "See you at the demo."
        if kind == "task" {
            target = ["-messaging", "-shell", "-online", "-open", "forwardtask", "-pages"]
            words = "The release notes are ready for review."
        } else if kind == "automaton" {
            target = ["-automata", "-looks", "-open", "automaton"]
            words = "Where should Android go?"
        }
        app.launchArguments = ["-screen", "cluster", "-replies"] + Self.agents + target + (dark ? ["-dark"] : [])
        app.launch()
        defer { app.terminate() }
        let row = element(app, words)
        XCTAssertTrue(row.waitForExistence(timeout: 25))
        sleep(1)
        app.bringIntoReach(row, dy: kind == "channel" ? row.frame.height / 2 : kind == "task" ? 18 : 45)
        let start = kind == "channel" ? ownBubble(row) :
            row.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 155, dy: kind == "task" ? 18 : 45))
        start.press(forDuration: 0.06, thenDragTo: start.withOffset(CGVector(dx: -27, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.15)
        XCTAssertFalse(bar(app).exists)
        start.press(forDuration: 0.06, thenDragTo: start.withOffset(CGVector(dx: -115, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.7)
        XCTAssertTrue(bar(app).waitForExistence(timeout: 5))
        XCTAssertTrue(bar(app).label.contains(words))
        XCTAssertFalse(app.otherElements["hold-menu"].exists)
        keep("swipe-" + kind + (dark ? "-dark" : "-light") + "-released")
    }

    func testSwipeChannelLight() { swipeReply("channel", dark: false) }
    func testSwipeChannelDark() { swipeReply("channel", dark: true) }
    func testSwipeTaskLight() { swipeReply("task", dark: false) }
    func testSwipeTaskDark() { swipeReply("task", dark: true) }
    func testSwipeAutomatonLight() { swipeReply("automaton", dark: false) }
    func testSwipeAutomatonDark() { swipeReply("automaton", dark: true) }

    func testTaskToChannelLight() { forwardTask("light", destination: "channel-general") }
    func testTaskToChannelDark() { forwardTask("dark", destination: "channel-general") }
    func testTaskToAgentLight() { forwardTask("light", destination: "agent-t1-agent") }
    func testTaskToAgentDark() { forwardTask("dark", destination: "agent-t1-agent") }

    func testTheChatItIsInIsFoundAndTakesItThere() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(picker(app).waitForExistence(timeout: 8))
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("release")
        XCTAssertTrue(chat(app, "channel-release").waitForExistence(timeout: 5))
        chat(app, "channel-release").tap()
        XCTAssertTrue(picker(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(bar(app).waitForExistence(timeout: 5))
        XCTAssertTrue(element(app, "See you at the demo.").exists)
        app.terminate()
    }

    func testASearchFindsHiddenChatsAndMakesADMWithATeammate() {
        let app = launch(["-sidebar", "-act", "rel40", "Forward"])
        XCTAssertTrue(picker(app).waitForExistence(timeout: 8))
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("zzz")
        XCTAssertTrue(app.staticTexts["No chats found"].waitForExistence(timeout: 5))
        app.searchFields.firstMatch.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3) + "na")
        XCTAssertTrue(chat(app, "person-member3").waitForExistence(timeout: 5))
        XCTAssertTrue(chat(app, "channel-specn").exists, "hidden from the sidebar")
        sleep(1)
        keep("forward-search-light")
        app.searchFields.firstMatch.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 2) + "ada")
        XCTAssertTrue(chat(app, "person-ada").waitForExistence(timeout: 5))
        chat(app, "person-ada").tap()
        XCTAssertTrue(picker(app).waitForNonExistence(timeout: 8))
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertTrue(element(app, "Ada Lovelace").exists)
        app.terminate()
    }

    // MARK: Into agent conversations

    private static let agents = ["-sidebar", "-botkinds", "-agentforwards"]

    /// Bots and tasks stand among the channels and DMs, in the sidebar's order.
    func testThePickerMixesAgentsInWhereTheyTakeForwards() {
        for (suffix, more) in [("light", []), ("dark", ["-dark"]), ("large-text", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityM"])] {
            let app = launch(Self.agents + more + ["-act", "rel40", "Forward"])
            XCTAssertTrue(chat(app, "agent-helper-steve").waitForExistence(timeout: 8))
            sleep(2)
            keep("forward-picker-\(suffix)")
            XCTAssertLessThan(chat(app, "channel-general").frame.minY, chat(app, "agent-helper-steve").frame.minY)
            XCTAssertLessThan(chat(app, "agent-helper-steve").frame.minY, chat(app, "channel-olga").frame.minY)
            let helper = chat(app, "agent-helper-steve").label
            XCTAssertTrue(["AM", "PM", "Yesterday"].contains { helper.contains($0) }, "when it last worked: \(helper)")
            if suffix == "light" { XCTAssertLessThan(chat(app, "agent-t1-agent").frame.minY, chat(app, "channel-launch").frame.minY) }
            app.terminate()
        }
    }

    /// One message: the original's line, words and picture, then the comment.
    func testAForwardIntoATaskGoesAsOneMessageWithItsComment() {
        let app = launch(Self.agents + ["-act", "rel45", "Forward"])
        XCTAssertTrue(chat(app, "agent-t1-agent").waitForExistence(timeout: 8))
        chat(app, "agent-t1-agent").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertEqual(bar(app).label, "Forwarding from Olga, Photo")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        sleep(2)
        keep("agent-forward-bar-light")
        app.textViews["composer"].typeText("Can we use this one?")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(element(app, "Looking into it.").waitForExistence(timeout: 8))
        let landed = element(app, "Forwarded from Olga in #release")
        XCTAssertTrue(landed.exists)
        XCTAssertLessThan(landed.frame.minY, element(app, "Can we use this one?").frame.minY)
        XCTAssertFalse(element(app, "It is material").exists, "the server's words to the model")
        app.descendants(matching: .any)["transcript"].firstMatch.swipeDown(velocity: .fast)
        sleep(2)
        keep("agent-forward-sent-light")
        app.terminate()
    }

    func testAForwardIntoABotGoesAloneAndItsLineOpensTheOriginal() {
        let app = launch(Self.agents + ["-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "agent-helper-steve").waitForExistence(timeout: 8))
        chat(app, "agent-helper-steve").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        let landed = element(app, "Forwarded from Olga in #release, Is the build out yet?")
        XCTAssertTrue(landed.waitForExistence(timeout: 8))
        XCTAssertTrue(element(app, "What should I do with it?").waitForExistence(timeout: 8))
        sleep(1)
        keep("agent-forward-alone-light")
        app.terminate()
    }

    func testAForwardGoneSaysSoAndKeepsTheComment() {
        let app = launch(Self.agents + ["-forwardgone", "-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "agent-t1-agent").waitForExistence(timeout: 8))
        chat(app, "agent-t1-agent").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.textViews["composer"].typeText("Anyone?")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(app.alerts.staticTexts["The message was deleted."].waitForExistence(timeout: 8))
        app.alerts.buttons.firstMatch.tap()
        XCTAssertTrue(element(app, "Anyone?").exists)
        XCTAssertFalse(element(app, "Forwarded from").exists)
        app.terminate()
    }

    func testAnAgentsForwardStaysWithItsChatUntilClosed() {
        let app = launch(Self.agents + ["-act", "rel40", "Forward"])
        XCTAssertTrue(chat(app, "agent-t1-agent").waitForExistence(timeout: 8))
        chat(app, "agent-t1-agent").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.barButton.tap()
        XCTAssertTrue(element(app, "See you at the demo.").waitForExistence(timeout: 5))
        app.barButton.tap()
        let task = element(app, "Plan the launch")
        XCTAssertTrue(task.waitForExistence(timeout: 5))
        task.tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        app.buttons["composer-reply-close"].tap()
        XCTAssertTrue(bar(app).waitForNonExistence(timeout: 5))
        app.terminate()
    }

    /// A forward passed on names who wrote it, on the bar as once sent.
    func testAForwardOfAForwardNamesItsAuthor() {
        let app = launch(["-sidebar", "-act", "rel46", "Forward"])
        XCTAssertTrue(chat(app, "channel-general").waitForExistence(timeout: 8))
        chat(app, "channel-general").tap()
        XCTAssertTrue(bar(app).waitForExistence(timeout: 8))
        XCTAssertEqual(bar(app).label, "Forwarding from Sam, And the release checklist.")
        app.terminate()
    }
}
