import XCTest

/// A channel's and a DM's header is an agent conversation's
/// (`-screen cluster -messaging -shell`): Back, the name and a grey line
/// on the glass capsule, and Compose, each where the agent conversation
/// has it, and nothing else in the bar. The name is "# name" for a channel
/// and the person for a DM; a tap on it opens the channel's page, where
/// its members and settings are. With `HAPPY_PREVIEW_DIR` set
/// (`TEST_RUNNER_HAPPY_PREVIEW_DIR` through xcodebuild), it writes what it
/// saw there.
@MainActor
final class ChannelHeaderUITests: XCTestCase {
    private struct Header {
        var back: CGRect
        var capsule: CGRect
        var title: CGRect
        var compose: CGRect
    }

    func testAChannelsHeaderIsTheAgentConversations() throws {
        continueAfterFailure = false
        _ = skipsQuiescence
        XCUIDevice.shared.orientation = .portrait
        for dark in [false, true] {
            let agent = try header(open: "chat", name: "Chief of Staff", status: nil, dark: dark)
            for (open, name, status, page) in [
                ("channel:humans", "# humans", "4 members", "Channel settings"),
                ("channel:olga", "Olga", "direct message", "Members"),
                ("channel:trio", "Olga, Kirill Dubovitskiy", "3 members", "Members"),
            ] {
                let channel = try header(open: open, name: name, status: status, dark: dark, page: page)
                let label = "\(open) \(dark ? "dark" : "light")"
                XCTAssertEqual(channel.back, agent.back, "Back isn't the agent conversation's in \(label)")
                XCTAssertEqual(channel.compose, agent.compose, "Compose isn't the agent conversation's in \(label)")
                XCTAssertEqual(channel.capsule.minY, agent.capsule.minY, accuracy: 0.5, "the capsule is off the agent conversation's line in \(label)")
                XCTAssertEqual(channel.capsule.height, agent.capsule.height, accuracy: 0.5, "the capsule isn't as tall as the agent conversation's in \(label)")
                XCTAssertEqual(channel.title.midY, agent.title.midY, accuracy: 0.5, "the name is off the agent conversation's line in \(label)")
                XCTAssertEqual(channel.title.height, agent.title.height, accuracy: 0.5, "the name isn't set as the agent conversation's in \(label)")
            }
        }
    }

    /// Launches on `open` and reads its header; with `page`, the name's
    /// tap must open the page so titled.
    private func header(open: String, name: String, status: String?, dark: Bool, page: String? = nil) throws -> Header {
        let label = "\(open.replacingOccurrences(of: ":", with: "-"))-\(dark ? "dark" : "light")"
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging", "-shell", "-online", "-open", open] + (dark ? ["-dark"] : [])
        app.launch()
        defer { app.terminate() }
        let title = app.descendants(matching: .any)["chat-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 20), "no title in \(label)")
        let named = NSPredicate(format: "label == %@", name)
        expectation(for: named, evaluatedWith: title)
        waitForExpectations(timeout: 10)
        let capsule = app.descendants(matching: .any)["chat-capsule"]
        XCTAssertTrue(capsule.exists, "no capsule in \(label)")
        let compose = app.buttons["compose"]
        XCTAssertTrue(compose.waitForExistence(timeout: 5), "no Compose in \(label)")
        // The bar the name is in: on an iPad home's sidebar has one too.
        let bar = app.navigationBars.containing(.any, identifier: "chat-title").firstMatch
        let back = bar.buttons.element(boundBy: 0)
        XCTAssertTrue(back.exists, "no Back in \(label)")
        // Back, the name and Compose: no members button, nothing else.
        XCTAssertFalse(app.buttons["channel-members"].exists, "a members button in \(label)")
        let others = bar.buttons.allElementsBoundByIndex.filter { ![back.identifier, "compose", "chat-title"].contains($0.identifier) && $0.frame != back.frame }
        XCTAssertEqual(others.map(\.identifier), [], "more than Back, the name and Compose in \(label)")
        if let status {
            let line = app.descendants(matching: .any)["chat-status"]
            XCTAssertTrue(line.waitForExistence(timeout: 5), "no status in \(label)")
            expectation(for: NSPredicate(format: "label == %@", status), evaluatedWith: line)
            waitForExpectations(timeout: 10)
        }
        // Messages are in and placed.
        Thread.sleep(forTimeInterval: 2)
        keep("channel-header-\(label)")
        let read = Header(back: back.frame, capsule: capsule.frame, title: title.frame, compose: compose.frame)
        guard let page else { return read }
        title.tap()
        let settings = app.descendants(matching: .any)["channel-settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5), "the name opened no page in \(label)")
        XCTAssertTrue(app.navigationBars[page].waitForExistence(timeout: 5), "the page isn't \(page) in \(label)")
        Thread.sleep(forTimeInterval: 1)
        keep("channel-page-\(label)")
        return read
    }

    private func keep(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let image = XCTAttachment(screenshot: shot)
        image.name = name
        image.lifetime = .keepAlways
        add(image)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? shot.pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
