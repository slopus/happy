import ObjectiveC
import UIKit
import XCTest

/// The first screen on a simulator with no account and no agent connection
/// (a fresh install on a simulator of its own, never a phone with accounts):
/// Start with its slides, desktop setup and a separate Cloud option,
/// Restore pushed under
/// a bar, the screen Start opens (get Happy for the computer) with the same
/// ⋯, and the scanner its Scan QR code opens with the same ways under its
/// own ⋯. Each step is
/// checked and pictured; the pictures go to the repository's
/// `.context/evidence/start` when that folder's parent exists, and are
/// attached to the result either way.
@MainActor
final class StartUITests: XCTestCase {
    private let app = XCUIApplication()

    private static let skipsQuiescence: Bool = {
        guard let process = NSClassFromString("XCUIApplicationProcess") else { return false }
        var replaced = false
        let one: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
        let two: @convention(block) (AnyObject, Bool, Bool) -> Void = { _, _, _ in }
        for (name, block) in [
            ("waitForQuiescenceIncludingAnimationsIdle:", one as Any),
            ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", two as Any),
        ] {
            guard let method = class_getInstanceMethod(process, NSSelectorFromString(name)) else { continue }
            method_setImplementation(method, imp_implementationWithBlock(block))
            replaced = true
        }
        return replaced
    }()

    override func setUp() {
        continueAfterFailure = false
        print("StartUITests skips quiescence: \(Self.skipsQuiescence)")
        app.launch()
    }

    /// `.context/evidence/start` in the repository this file is in.
    private static let evidence: URL? = {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let context = root.appendingPathComponent(".context")
        guard FileManager.default.fileExists(atPath: context.path) else { return nil }
        let folder = context.appendingPathComponent("evidence/start")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }()

    private func capture(_ name: String) {
        let style = UIScreen.main.traitCollection.userInterfaceStyle == .dark ? "dark" : "light"
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = "\(name)-\(style)"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = Self.evidence {
            try? shot.pngRepresentation.write(to: folder.appendingPathComponent("\(name)-\(style).png"))
        }
    }

    private func pause(_ seconds: TimeInterval) { Thread.sleep(forTimeInterval: seconds) }

    func testDesktopSetupAndCloudSignInAreBothReachable() {
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 20))
        let cloud = app.buttons["start-cloud"]
        XCTAssertEqual(start.label, "Connect with desktop")
        XCTAssertEqual(cloud.label, "Sign in to Happy Cloud")
        XCTAssertLessThan(start.frame.maxY, cloud.frame.minY)
        XCTAssertTrue(app.pageIndicators["start-dots"].exists)
        capture("start")
        cloud.tap()
        XCTAssertTrue(app.buttons["cloud-github"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["cloud-welcome-more"].exists)
        capture("cloud-welcome")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(start.waitForExistence(timeout: 5))
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertTrue(app.links["install-desktop-site"].exists)
        let paste = app.buttons["install-desktop-paste"]
        XCTAssertTrue(paste.exists)
        capture("desktop-setup")
        paste.tap()
        XCTAssertTrue(app.alerts["Enter Link"].waitForExistence(timeout: 5))
        pause(1)
        capture("desktop-paste")
        app.alerts.buttons["Cancel"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForNonExistence(timeout: 5))
        scan.tap()
        XCTAssertTrue(app.buttons["scanner-more"].waitForExistence(timeout: 8))
        pause(1)
        capture("scanner")
    }

    func testCloudCodeFromScannerAndManualEntry() {
        // All-zero values have no matching request. Stop before any sign-in.
        let value = String(repeating: "A", count: 43)
        let code = "https://link.happy.page/#1/signin?" + value + "." + value
        app.launchEnvironment["HAPPY_SIMULATED_SCAN"] = code
        app.launch()
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 15))
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        scan.tap()
        let close = app.buttons["cloud-close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["cloud-github"].exists)
        // Once it has come up: a tap while it is still rising is lost.
        pause(1)
        close.tap()
        let paste = app.buttons["install-desktop-paste"]
        XCTAssertTrue(paste.waitForExistence(timeout: 5))
        paste.tap()
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(code)
        app.alerts.buttons["Continue"].tap()
        XCTAssertTrue(close.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["cloud-github"].exists)
    }

    func testStartItsMenuRestoreAndTheScanner() {
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 15), "no Start: the simulator has an account or a connection")
        XCTAssertTrue(app.navigationBars.firstMatch.exists)
        pause(1)
        capture("1-start")

        // Desktop's welcome slides page by a swipe; the dots follow.
        let dots = app.pageIndicators["start-dots"]
        XCTAssertTrue(dots.waitForExistence(timeout: 2), "the slides have no dots")
        XCTAssertEqual(dots.value as? String, "page 1 of 4")
        app.staticTexts["Any\u{00A0}model. Your\u{00A0}team. One\u{00A0}app."].swipeLeft()
        // Its animation has played (about 3 s) and holds its last frame.
        pause(3.5)
        XCTAssertEqual(dots.value as? String, "page 2 of 4")
        XCTAssertTrue(app.staticTexts["Natively multiplayer"].exists)
        capture("1b-start-slide-2")
        app.staticTexts["Natively multiplayer"].swipeLeft()
        pause(3.5)
        XCTAssertTrue(app.staticTexts["One\u{00A0}app. Every\u{00A0}agent."].exists)
        capture("1c-start-slide-3")
        app.staticTexts["One\u{00A0}app. Every\u{00A0}agent."].swipeLeft()
        pause(3.5)
        XCTAssertTrue(app.staticTexts["Yours\u{00A0}to\u{00A0}run. Yours\u{00A0}to\u{00A0}change."].exists)
        capture("1d-start-slide-4")

        // ⋯, as the next screen's: the self-hosted ways in, then Get help.
        XCTAssertFalse(app.buttons["start-help"].exists, "the first screen's Get help is under ⋯")
        let startMore = app.buttons["start-more"]
        XCTAssertTrue(startMore.exists && startMore.isHittable, "no ⋯ on Start")
        startMore.tap()
        XCTAssertTrue(app.buttons["Restore Happy CLI account"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Enter link manually"].exists)
        XCTAssertTrue(app.buttons["Happy CLI server, Default"].exists)
        let help = app.buttons["Get help"]
        XCTAssertTrue(help.exists, "no Get help under ⋯")
        pause(0.6)
        capture("2-start-menu")
        help.tap()
        XCTAssertTrue(app.alerts["Get help"].waitForExistence(timeout: 5), "Get help opens nothing")
        pause(0.6)
        capture("2b-start-help")
        app.alerts["Get help"].buttons["Cancel"].tap()
        // A tap while the alert is still going is lost.
        XCTAssertTrue(app.alerts["Get help"].waitForNonExistence(timeout: 5))
        pause(0.6)

        // Connect with desktop opens the step before the scanner, under a
        // bar, whose ⋯ has the self-hosted ways in.
        XCTAssertEqual(start.label, "Connect with desktop")
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 5), "Connect with desktop opens Open Happy on your computer")
        XCTAssertTrue(app.navigationBars.firstMatch.exists, "it has a bar")
        XCTAssertTrue(app.staticTexts["Open Happy on your computer"].exists)
        let site = app.links["install-desktop-site"]
        XCTAssertTrue(site.exists, "happy.engineering is missing")
        XCTAssertEqual(site.label, "Download Happy on your computer from happy.engineering")
        XCTAssertTrue(app.staticTexts["Follow setup until you see a QR code."].exists)
        pause(3.5)
        capture("4-install-desktop")
        app.buttons["install-desktop-more"].tap()
        let restore = app.buttons["Restore Happy CLI account"]
        XCTAssertTrue(restore.waitForExistence(timeout: 5))
        for title in ["Enter link manually", "Get help"] {
            XCTAssertTrue(app.buttons[title].exists, "\(title) is missing from its ⋯")
        }
        // The server's row reads its subtitle too: "Happy CLI server, Default".
        XCTAssertTrue(app.buttons["Happy CLI server, Default"].exists, "Happy CLI server is missing from ⋯")
        XCTAssertFalse(app.buttons["Connect to Happy Cloud"].exists, "Happy Cloud is the choice's")
        XCTAssertFalse(app.buttons["Create account"].exists)
        pause(0.6)
        capture("5-install-desktop-menu")

        // Restore is pushed under a bar with a way back.
        restore.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'Restore'")).firstMatch.waitForExistence(timeout: 5), "Restore opens")
        pause(1.5)
        capture("3-restore")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5), "back to Open Happy on your computer")
        pause(1)

        // Scan QR code opens the scanner; the simulator has no camera, so
        // it says so, and its ⋯ has the same ways in.
        scan.tap()
        let more = app.buttons["scanner-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 8), "the scanner has no ⋯")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for button in ["Allow", "OK"] where springboard.alerts.buttons[button].exists {
            springboard.alerts.buttons[button].tap()
        }
        pause(1)
        capture("6-scanner")
        more.tap()
        XCTAssertTrue(app.buttons["Restore Happy CLI account"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Enter link manually"].exists)
        XCTAssertTrue(app.buttons["Happy CLI server"].exists)
        pause(0.6)
        capture("7-scanner-menu")
    }
}
