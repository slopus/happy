import XCTest

/// How a task's content and its conversation look on this device, for a
/// person to look at: every kind, both ways up, in the looks `HAPPY_LOOKS`
/// names. Skipped without it.
@MainActor
final class ContentLooksUITests: XCTestCase {
    private static let kinds = [("document", "document:docplan"), ("todo", "todolist:listlaunch"), ("html", "task-artifact:arthtml"), ("card", "task-artifact:artgenui"), ("quest", "quest:qstrelaunch")]

    private static let looks: [String: [String]] = [
        "light": [], "dark": ["-dark"],
        "large": ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"],
        "rtl": ["-AppleTextDirection", "YES", "-NSForceRightToLeftWritingDirection", "YES"],
    ]

    func testLooks() throws {
        guard let asked = ProcessInfo.processInfo.environment["HAPPY_LOOKS"] else { throw XCTSkip("HAPPY_LOOKS names the looks: \(Self.looks.keys.sorted())") }
        let device = ProcessInfo.processInfo.environment["HAPPY_LOOKS_DEVICE"] ?? "device"
        let only = ProcessInfo.processInfo.environment["HAPPY_LOOKS_KINDS"]?.split(separator: ",").map(String.init)
        let turns = ProcessInfo.processInfo.environment["HAPPY_LOOKS_TURNS"]?.split(separator: ",").map(String.init) ?? ["portrait", "landscape"]
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        for look in asked.split(separator: ",").map(String.init) {
            for (kind, open) in Self.kinds where only?.contains(kind) ?? true {
                for chat in [false, true] {
                    let app = XCUIApplication()
                    app.launchArguments = ["-screen", "cluster", "-messaging", "-online", "-replies", "-sidebar", "-serverdocuments", "-taskartifacts", "-quests", "-chatted", "-freshwidths", "-open", open]
                        + (pad ? ["-shell"] : []) + (chat ? ["-panel", "chat"] : []) + (Self.looks[look] ?? [])
                    app.launch()
                    XCTAssertTrue(app.descendants(matching: .any)[chat ? "composer" : "server-document-title"].firstMatch.waitForExistence(timeout: 60), "\(kind) \(chat)")
                    for turn in turns {
                        XCUIDevice.shared.orientation = turn == "portrait" ? .portrait : .landscapeLeft
                        sleep(3)
                        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
                        shot.name = [device, turn, kind + (chat ? "-chat" : ""), look].joined(separator: "_")
                        shot.lifetime = .keepAlways
                        add(shot)
                    }
                    app.terminate()
                }
            }
        }
    }
}
