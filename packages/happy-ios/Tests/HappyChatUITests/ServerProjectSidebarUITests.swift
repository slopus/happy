import XCTest

/// A server project in the new sidebar (`-screen cluster -sidebar
/// -serverprojects`, whose server sends happy-cluster's `GET /v0/sidebar`):
/// the one an agent just made stands in the recents as its tab, beside its
/// row in the Projects section; one opened by a link is visited and joins it.
@MainActor
final class ServerProjectSidebarUITests: XCTestCase {
    private func launch(_ more: [String] = [], shell: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-messaging"] + (shell ? ["-shell"] : []) + ["-online", "-replies", "-sidebar", "-serverprojects"] + more
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func named(_ app: XCUIApplication, _ label: String) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:' AND label CONTAINS %@", label))
    }

    private func wait(_ timeout: TimeInterval = 15, until condition: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return condition()
    }

    func testTheMadeProjectIsATab() {
        let app = launch()
        XCTAssertTrue(named(app, "Hiring").firstMatch.waitForExistence(timeout: 30), "the Projects section")
        XCTAssertTrue(wait { self.named(app, "Website relaunch").count >= 2 }, "the made project's tab isn't in the sidebar")
        XCTAssertEqual(named(app, "Q1 launch").count, 1, "only its row in Projects: the server placed no tab")
        shot("1-made-project-tab")
    }

    /// Opened by a link, a project is visited: the server adds it, and its tab comes.
    func testAProjectOpenedByALinkJoinsTheSidebar() {
        let app = launch(["-open", "project:prjlaunch"], shell: false)
        XCTAssertTrue(app.descendants(matching: .any)["server-project"].waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 2)
        // Back, by the edge.
        let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
        edge.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
        XCTAssertTrue(named(app, "Hiring").firstMatch.waitForExistence(timeout: 15), "home again")
        XCTAssertTrue(wait { self.named(app, "Q1 launch").count >= 2 }, "the visited project didn't join the sidebar")
        shot("2-visited-project-tab")
    }

    /// The sidebar places the new project before the list has it: the list
    /// is read again, and its tab comes.
    func testAProjectPlacedBeforeTheListHasItComes() {
        let app = launch(["-projectlate"])
        XCTAssertTrue(named(app, "Hiring").firstMatch.waitForExistence(timeout: 30), "the Projects section")
        XCTAssertTrue(wait { self.named(app, "Website relaunch").count >= 2 }, "the made project's tab never came")
        shot("3-late-project-tab")
    }
}
