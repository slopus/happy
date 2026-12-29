import XCTest

/// The app itself against scripts/cloud-email-mock: signing in by email on
/// either first screen, then launched again, each with and without servers
/// and with a list that is fast or 1.5 s late. Run on a fresh install, once
/// per case, with `TEST_RUNNER_HAPPY_CLOUD_EMAIL_MOCK` (the mock's origin,
/// run with `API=self`); `TEST_RUNNER_HAPPY_RECORD_DIR` has the screen
/// recorded: whoever watches takes `<name>.start` and `<name>.stop` away.
@MainActor
final class LandingUITests: XCTestCase {
    private let app = XCUIApplication()

    private func signal(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_RECORD_DIR"] else { return }
        let file = "\(dir)/\(name)"
        FileManager.default.createFile(atPath: file, contents: nil)
        for _ in 0..<300 where FileManager.default.fileExists(atPath: file) { Thread.sleep(forTimeInterval: 0.1) }
        Thread.sleep(forTimeInterval: 0.5)
    }

    /// `text` in place of the address the last case signed in with, which the app fills in.
    private func type(_ field: XCUIElement, _ text: String) {
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40) + text)
    }

    private func signInAndRelaunch(_ variant: String, _ kind: String) throws {
        guard let mock = ProcessInfo.processInfo.environment["HAPPY_CLOUD_EMAIL_MOCK"] else { throw XCTSkip("no cloud email mock") }
        continueAfterFailure = false
        let name = "app-\(variant == "computer-first" ? "a" : "b")-\(kind)"
        app.launchArguments = ["-HappyMobileOnboarding", variant, "-HappyCloudAccounts", mock, "-HappyCloudAPI", mock]
        app.launch()
        if variant == "computer-first" {
            let next = app.buttons["intro-continue"]
            XCTAssertTrue(next.waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
            next.tap()
            app.buttons["connect-sign-in"].tap()
        }
        let email = app.buttons["cloud-email"]
        XCTAssertTrue(email.waitForExistence(timeout: 20))
        email.tap()
        let address = app.textFields["cloud-email-address"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        type(address, "\(kind)@example.com")
        app.buttons["cloud-email-send"].tap()
        let code = app.descendants(matching: .any)["cloud-email-code"]
        XCTAssertTrue(code.waitForExistence(timeout: 15), "no code step")
        Thread.sleep(forTimeInterval: 1)
        signal(name + "-email.start")
        code.typeText("123456")
        let end = kind.contains("empty") ? app.buttons["connect-continue"] : app.descendants(matching: .any)["servers"]
        XCTAssertTrue(end.waitForExistence(timeout: 15), "not where the account belongs")
        Thread.sleep(forTimeInterval: 1.5)
        signal(name + "-email.stop")
        XCTAssertFalse(app.navigationBars.buttons["Back"].exists)

        app.terminate()
        signal(name + "-relaunch.start")
        app.launch()
        XCTAssertTrue(end.waitForExistence(timeout: 15), "not where the account belongs, launched again")
        Thread.sleep(forTimeInterval: 1.5)
        signal(name + "-relaunch.stop")
        // Signed out, for the next case: on the card's ⋯, or the screen's own.
        let more = kind.contains("empty") ? app.buttons["connect-more"] : app.descendants(matching: .any)["cloud-group-actions"]
        more.tap()
        let signOut = app.buttons["Sign out"]
        XCTAssertTrue(signOut.waitForExistence(timeout: 5))
        signOut.tap()
        XCTAssertTrue(app.alerts.buttons["Sign out"].waitForExistence(timeout: 5))
        app.alerts.buttons["Sign out"].tap()
        let first = app.buttons[variant == "computer-first" ? "intro-continue" : "cloud-apple"]
        XCTAssertTrue(first.waitForExistence(timeout: 10), "signing out isn't the first screen")
    }

    func testAServersFast() throws { try signInAndRelaunch("computer-first", "fast") }
    func testAServersSlow() throws { try signInAndRelaunch("computer-first", "slow") }
    func testAEmptyFast() throws { try signInAndRelaunch("computer-first", "empty") }
    func testAEmptySlow() throws { try signInAndRelaunch("computer-first", "slow-empty") }
    func testBServersFast() throws { try signInAndRelaunch("login-first", "fast") }
    func testBServersSlow() throws { try signInAndRelaunch("login-first", "slow") }
    func testBEmptyFast() throws { try signInAndRelaunch("login-first", "empty") }
    func testBEmptySlow() throws { try signInAndRelaunch("login-first", "slow-empty") }
}
