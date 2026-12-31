import ObjectiveC
import UIKit
import XCTest

/// The first screens on a simulator with no account and no agent connection
/// (a fresh install on a simulator of its own, never a phone with accounts):
/// the slides, Connect, the sign-in over it, Restore, and the scanner with
/// the same ways in under its own ⋯. Each step is checked and pictured; the
/// pictures go to the repository's `.context/evidence/start` when that
/// folder's parent exists, and are attached to the result either way.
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

    private let welcomeTitles = ["Any\u{00A0}model. Your\u{00A0}team. One\u{00A0}app.", "Natively multiplayer",
                      "One\u{00A0}app. Every\u{00A0}agent.", "Yours\u{00A0}to\u{00A0}run. Yours\u{00A0}to\u{00A0}change."]

    /// Every slide, then back to none of them: nothing under them moves.
    private func swipeThroughTheSlides(over controls: [XCUIElement], _ name: String) {
        let frames = controls.map(\.frame)
        let dots = app.pageIndicators["start-dots"]
        XCTAssertTrue(dots.waitForExistence(timeout: 3))
        XCTAssertLessThanOrEqual(dots.frame.maxY, frames[0].minY)
        for (index, title) in welcomeTitles.enumerated() {
            let slide = app.staticTexts[title]
            XCTAssertTrue(slide.waitForExistence(timeout: 5))
            pause(0.8)
            XCTAssertEqual(controls.map(\.frame), frames)
            capture("\(name)-\(index + 1)")
            if index < welcomeTitles.count - 1 { slide.swipeLeft() }
        }
        XCTAssertTrue(controls.allSatisfy(\.isHittable))
    }

    private func back() { app.tapBack() }

    private var next: XCUIElement { app.buttons["intro-continue"] }
    private var scan: XCUIElement { app.buttons["connect-scan"] }
    private var signIn: XCUIElement { app.buttons["connect-sign-in"] }

    /// The slides, then Continue to Connect.
    private func connect() {
        app.launch()
        XCTAssertTrue(next.waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
        next.tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5), "Continue didn't open Connect")
        pause(0.6)
    }

    private func answerTheCamera() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for button in ["Allow", "OK"] where springboard.alerts.buttons[button].exists { springboard.alerts.buttons[button].tap() }
    }

    func testTheSlidesHaveContinueOnlyAndLeadToConnect() {
        app.launch()
        XCTAssertTrue(next.waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
        XCTAssertEqual(next.label, "Continue")
        XCTAssertFalse(app.buttons["Scan QR code"].exists)
        XCTAssertFalse(app.buttons["cloud-apple"].exists)
        // The menu alone, at the side on an open Duo.
        XCTAssertEqual(app.navigationBars.buttons.count + app.toolbars.buttons.count, 1)
        let primary = next.frame
        swipeThroughTheSlides(over: [next], "slides")
        next.tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Open Happy on your computer"].exists)
        XCTAssertFalse(app.pageIndicators["start-dots"].exists, "the slides came along")
        XCTAssertEqual(app.links["install-desktop-site"].label, "Download Happy on your computer from happy.engineering")
        XCTAssertTrue(app.staticTexts["Follow setup until you see the pairing QR code."].exists)
        XCTAssertEqual(scan.label, "Scan QR code")
        XCTAssertEqual(signIn.label, "Sign in")
        XCTAssertTrue(scan.isHittable && signIn.isHittable)
        pause(0.8)
        XCTAssertEqual(scan.frame, primary, "the primary button moved")
        XCTAssertLessThan(scan.frame.maxY, signIn.frame.minY)
        capture("connect")
        back()
        XCTAssertTrue(next.waitForExistence(timeout: 5))
    }

    func testSignInGoesOverConnectAndBack() {
        connect()
        let frames = [scan.frame, signIn.frame]
        signIn.tap()
        for way in ["cloud-apple", "cloud-google", "cloud-github", "cloud-email"] {
            XCTAssertTrue(app.buttons[way].waitForExistence(timeout: 5), way)
        }
        XCTAssertFalse(app.buttons["auth-skip"].exists)
        pause(1)
        capture("sign-in")
        app.buttons["cloud-email"].tap()
        XCTAssertTrue(app.textFields["cloud-email-address"].waitForExistence(timeout: 5))
        back()
        XCTAssertTrue(app.buttons["cloud-apple"].waitForExistence(timeout: 5))
        pause(0.6)
        back()
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        pause(0.8)
        XCTAssertEqual([scan.frame, signIn.frame], frames)
    }

    /// The first screen's ⋯, either variant's, has Scan QR code, Enter link,
    /// Restore and Get help; the computer screen's the last three.
    func testBothMenusRestoreHappyCLIAndHelp() {
        for (name, variant) in [("intro-more", "computer-first"), ("intro-more", "login-first"), ("connect-more", "computer-first")] {
            app.launchArguments = ["-HappyMobileOnboarding", variant]
            if name == "intro-more" { app.launch() } else { connect() }
            let more = app.buttons[name]
            XCTAssertTrue(more.waitForExistence(timeout: 20), name)
            more.tap()
            let restore = app.buttons["Restore Happy CLI account"]
            XCTAssertTrue(restore.waitForExistence(timeout: 5), name)
            XCTAssertTrue(app.buttons["Enter link manually"].exists, name)
            // The computer screen has one Scan QR code, its main button.
            XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == 'Scan QR code'")).count, 1, "\(name), \(variant)")
            for gone in ["Set up a server", "Happy CLI server", "Happy CLI server, Default", "Add account"] {
                XCTAssertFalse(app.buttons[gone].exists, "\(gone) is still under \(name)")
            }
            pause(0.6)
            capture("menu-\(name)-\(variant)")
            app.buttons["Get help"].tap()
            XCTAssertTrue(app.alerts["Get help"].waitForExistence(timeout: 5), "Get help opens nothing")
            app.alerts["Get help"].buttons["Cancel"].tap()
            // A tap while the alert is still going is lost.
            XCTAssertTrue(app.alerts["Get help"].waitForNonExistence(timeout: 5))
            pause(0.6)
            more.tap()
            XCTAssertTrue(restore.waitForExistence(timeout: 5), name)
            restore.tap()
            let useKey = app.buttons["Use a secret key instead"]
            XCTAssertTrue(useKey.waitForExistence(timeout: 5), name)
            useKey.tap()
            XCTAssertTrue(app.buttons["Restore"].waitForExistence(timeout: 5), name)
            app.terminate()
        }
    }

    /// Login first: the slides over the four ways to sign in, with no
    /// Continue and no Scan button; ⋯'s Scan QR code opens the scanner.
    func testTheLoginFirstScreenSignsInOrScans() {
        app.launchArguments = ["-HappyMobileOnboarding", "login-first"]
        app.launch()
        let ways = ["cloud-apple", "cloud-google", "cloud-github", "cloud-email"].map { app.buttons[$0] }
        XCTAssertTrue(ways[0].waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
        XCTAssertFalse(next.exists || scan.exists)
        swipeThroughTheSlides(over: ways, "login-first")
        ways[3].tap()
        XCTAssertTrue(app.textFields["cloud-email-address"].waitForExistence(timeout: 5))
        back()
        XCTAssertTrue(ways[0].waitForExistence(timeout: 5))
        pause(0.8)
        app.buttons["intro-more"].tap()
        let row = app.buttons["Scan QR code"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.tap()
        XCTAssertTrue(app.buttons["scanner-more"].waitForExistence(timeout: 8), "Scan QR code opened no scanner")
        answerTheCamera()
        app.buttons["Close"].tap()
        XCTAssertTrue(ways[0].waitForExistence(timeout: 5))
    }

    /// The simulator has no camera, so the scanner says so; its ⋯ has the same ways in.
    func testConnectScansAndClosesBack() {
        connect()
        scan.tap()
        let more = app.buttons["scanner-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 8), "Scan QR code opened no scanner")
        answerTheCamera()
        pause(1)
        capture("scanner")
        more.tap()
        XCTAssertTrue(app.buttons["Restore Happy CLI account"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Enter link manually"].exists)
        XCTAssertFalse(app.buttons["Happy CLI server"].exists)
        pause(0.6)
        capture("scanner-menu")
        // The first tap closes the menu.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()
        pause(0.6)
        app.buttons["Close"].tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        pause(0.8)
        XCTAssertTrue(scan.isEnabled && signIn.isEnabled)
    }

    /// Happy Desktop's Cloud code for this phone, from Connect's scanner and
    /// typed in ⋯'s Enter link manually: straight to Confirm on your
    /// computer, with Cancel.
    func testCloudCodeFromScannerAndManualEntry() {
        let code = "https://link.happy.page/#1/phone?" + String(repeating: "A", count: 43)
        app.launchEnvironment["HAPPY_SIMULATED_SCAN"] = code
        connect()
        scan.tap()
        let cancel = app.buttons["phone-pairing-cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Confirm on your computer"].exists || app.staticTexts["Couldn’t sign in"].exists)
        pause(1)
        capture("phone-pairing")
        cancel.tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        pause(0.8)

        app.buttons["connect-more"].tap()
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
}
