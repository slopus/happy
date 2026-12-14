import ObjectiveC
import UIKit
import XCTest

/// The first screen on a simulator with no account and no agent connection
/// (a fresh install on a simulator of its own, never a phone with accounts):
/// Start with its slides, the toggle over it and Scan QR code under it,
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

    /// The first screen asks what Connect asks: a toggle, Local chosen,
    /// then Cloud, over desktop's welcome
    /// slides, which stay whichever side is chosen; the toggle changes only
    /// Start's words, and Start goes straight to that way's next step.
    /// Under Start on both sides, a faint "or" and Scan QR code. Happy
    /// Cloud's sign-in has its own slides and a ⋯ with Get help.
    func testTheToggleChoosesStartsNextStepUnderOneDeck() {
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
        let cloud = app.buttons["start-toggle-cloud"]
        let local = app.buttons["start-toggle-self-hosted"]
        XCTAssertTrue(cloud.exists && local.exists, "no toggle over Start")
        XCTAssertEqual(local.label, "Self Hosted")
        XCTAssertEqual(cloud.label, "Cloud")
        XCTAssertTrue(local.isSelected, "Local is chosen first")
        XCTAssertLessThan(local.frame.maxX, cloud.frame.minX + 1, "Local comes first")
        XCTAssertLessThan(cloud.frame.maxY, start.frame.minY, "the toggle is over Start")
        XCTAssertEqual(start.label, "Pair self hosted agent")
        let first = app.staticTexts["Any\u{00A0}model. Your\u{00A0}team. One\u{00A0}app."]
        XCTAssertTrue(first.exists, "the first screen doesn't open on desktop's welcome deck")
        XCTAssertFalse(app.images["Happy"].exists, "the first screen still has its logotype")
        assertOrAndScan(under: start)
        pause(1)
        capture("start-self-hosted")

        cloud.tap()
        XCTAssertTrue(cloud.isSelected)
        XCTAssertTrue(start.label.hasSuffix("Setup Happy Cloud"), "after the Happy Cloud mark")
        XCTAssertTrue((app.pageIndicators["start-dots"].value as? String)?.hasSuffix(" of 4") == true, "the toggle changed the slides")
        assertOrAndScan(under: start)
        pause(1)
        capture("start-cloud")
        for round in 0..<2 {
            start.tap()
            let welcome = app.buttons["cloud-github"]
            XCTAssertTrue(welcome.waitForExistence(timeout: 10))
            XCTAssertFalse(app.buttons["install-desktop-scan"].exists)
            XCTAssertTrue(app.staticTexts["Programmable permissions"].exists || app.staticTexts["Happy Cloud"].exists, "the sign-in has no Cloud slides")
            XCTAssertEqual(app.pageIndicators["start-dots"].value as? String, "page 1 of 6", "the sign-in's own six slides")
            pause(1.5)
            capture("cloud-welcome")
            if round == 0 {
                app.buttons["cloud-welcome-more"].tap()
                let help = app.buttons["Get help"]
                XCTAssertTrue(help.waitForExistence(timeout: 5), "the sign-in's ⋯ has no Get help")
                pause(0.6)
                capture("cloud-welcome-menu")
                help.tap()
                XCTAssertTrue(app.alerts["Get help"].waitForExistence(timeout: 5), "Get help opens nothing")
                app.alerts["Get help"].buttons["Cancel"].tap()
                XCTAssertTrue(app.alerts["Get help"].waitForNonExistence(timeout: 5))
                pause(0.6)
            }
            let back = app.navigationBars.buttons.element(boundBy: 0)
            XCTAssertTrue(back.waitForExistence(timeout: 5))
            back.tap()
            XCTAssertTrue(start.waitForExistence(timeout: 5))
            XCTAssertTrue(start.isHittable)
        }

        local.tap()
        XCTAssertTrue(local.isSelected)
        XCTAssertEqual(start.label, "Pair self hosted agent")
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertEqual(scan.label, "Scan QR code")
        XCTAssertTrue(app.staticTexts["Pair self hosted agent"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["install-desktop-site"].label.hasSuffix("happy.engineering"))
        XCTAssertTrue(app.staticTexts["Install and open Happy. Keep Self Hosted selected, then click the button shown below."].exists)
        XCTAssertFalse(app.buttons["install-desktop-paste"].exists, "no Paste a link")
        XCTAssertFalse(app.buttons["install-desktop-phone"].exists, "Cloud is the first screen's other side")
        let preview = app.images["desktop-preview-local"]
        XCTAssertTrue(preview.exists, "no picture of Desktop's button")
        XCTAssertFalse(preview.isHittable && app.buttons["desktop-preview-local"].exists, "the picture is no button")
        XCTAssertEqual(preview.label, "Happy desktop app on your computer, pointing at Self host on this computer")
        XCTAssertFalse(app.staticTexts["install-desktop-hint"].exists, "Self Hosted's picture says it all")
        XCTAssertLessThanOrEqual(preview.frame.maxY, scan.frame.minY)
        pause(1)
        capture("pair-my-computer-local")
    }


    /// "or", faint, then Scan QR code, under Start, as wide as it.
    private func assertOrAndScan(under start: XCUIElement) {
        let or = app.staticTexts["start-or"]
        let scan = app.buttons["start-scan"]
        XCTAssertTrue(or.exists, "no or under Start")
        XCTAssertEqual(or.label, "or")
        XCTAssertTrue(scan.exists && scan.isHittable, "no Scan QR code under Start")
        XCTAssertEqual(scan.label, "Scan QR code")
        XCTAssertLessThanOrEqual(start.frame.maxY, or.frame.minY)
        XCTAssertLessThanOrEqual(or.frame.maxY, scan.frame.minY)
        XCTAssertEqual(scan.frame.width, start.frame.width, accuracy: 0.5)
    }

    /// Scan QR code opens the scanner at once on either side of the toggle:
    /// the side never has to be right.
    func testScanQRCodeOpensTheScannerOnEitherSide() {
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for side in ["start-toggle-self-hosted", "start-toggle-cloud"] {
            app.buttons[side].tap()
            app.buttons["start-scan"].tap()
            let more = app.buttons["scanner-more"]
            XCTAssertTrue(more.waitForExistence(timeout: 8), "Scan QR code opened no scanner on \(side)")
            for button in ["Allow", "OK"] where springboard.alerts.buttons[button].exists {
                springboard.alerts.buttons[button].tap()
            }
            pause(1)
            capture("scanner-from-\(side)")
            app.buttons["Close"].tap()
            XCTAssertTrue(start.waitForExistence(timeout: 5), "the scanner's Close didn't come back to the first screen")
            pause(1)
        }
    }

    /// Happy Desktop's Cloud code for this phone, from the scanner on the
    /// first screen and typed in ⋯'s Enter link manually: straight to
    /// Sign in with your computer, with Cancel. The retired approval code
    /// says it is no longer used.
    func testCloudCodeFromScannerAndManualEntry() {
        let code = "https://link.happy.page/#1/phone?" + String(repeating: "A", count: 43)
        app.launchEnvironment["HAPPY_SIMULATED_SCAN"] = code
        app.launch()
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 15))
        app.buttons["start-scan"].tap()
        let cancel = app.buttons["phone-pairing-cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Sign in with your computer"].exists || app.staticTexts["Couldn’t sign in"].exists)
        pause(1)
        capture("phone-pairing")
        cancel.tap()
        XCTAssertTrue(start.waitForExistence(timeout: 5))

        start.tap()
        app.buttons["install-desktop-more"].tap()
        let enter = app.buttons["Enter link manually"]
        XCTAssertTrue(enter.waitForExistence(timeout: 5), "manual entry is out of reach")
        enter.tap()
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(code)
        app.alerts.buttons["Continue"].tap()
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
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

        // Pair self hosted agent opens the step before the scanner, under a
        // bar, whose ⋯ has the self-hosted ways in.
        XCTAssertEqual(start.label, "Pair self hosted agent")
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 5), "Pair self hosted agent opens its instructions")
        XCTAssertTrue(app.navigationBars.firstMatch.exists, "it has a bar")
        XCTAssertTrue(app.staticTexts["Pair self hosted agent"].exists)
        let site = app.links["install-desktop-site"]
        XCTAssertTrue(site.exists, "happy.engineering is missing")
        XCTAssertEqual(site.label, "On your computer, download Happy from happy.engineering")
        XCTAssertTrue(app.staticTexts["Install and open Happy. Keep Self Hosted selected, then click the button shown below."].exists)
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
        XCTAssertTrue(scan.waitForExistence(timeout: 5), "back to Pair self hosted agent")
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
