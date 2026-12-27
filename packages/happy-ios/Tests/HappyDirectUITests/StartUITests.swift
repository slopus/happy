import ObjectiveC
import UIKit
import XCTest

/// The first screen on a simulator with no account and no agent connection
/// (a fresh install on a simulator of its own, never a phone with accounts):
/// Both assigned galleries, the QR instruction and scan, setup and its toggle,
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
        app.launchArguments = ["-HappyWelcomeVariant", "qr_first"]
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

    private func openSetup() {
        let menu = app.buttons["connect-more"]
        XCTAssertTrue(menu.waitForExistence(timeout: 20))
        menu.tap()
        let setup = app.buttons["Set up a server"]
        XCTAssertTrue(setup.waitForExistence(timeout: 5))
        setup.tap()
        XCTAssertTrue(app.buttons["start-button"].waitForExistence(timeout: 5))
    }

    func testInstalledWelcomeSurvivesRelaunch() {
        app.launchArguments = []
        let roots = ["connect-scan", "start-button", "cloud-apple"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier IN %@", roots)).firstMatch.waitForExistence(timeout: 20))
        let first = roots.filter { app.buttons[$0].exists }
        XCTAssertEqual(first.count, 1)
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier IN %@", roots)).firstMatch.waitForExistence(timeout: 20))
        XCTAssertEqual(roots.filter { app.buttons[$0].exists }, first)
    }

    private let welcomeTitles = ["Any\u{00A0}model. Your\u{00A0}team. One\u{00A0}app.", "Natively multiplayer",
                      "One\u{00A0}app. Every\u{00A0}agent.", "Yours\u{00A0}to\u{00A0}run. Yours\u{00A0}to\u{00A0}change."]

    func testSignInWelcomeChoices() {
        for variant in ["auth_first", "auth_menu", "auth_required"] {
            app.launchArguments = ["-HappyWelcomeVariant", variant]
            app.launch()
            XCTAssertTrue(app.buttons["cloud-apple"].waitForExistence(timeout: 20))
            XCTAssertFalse(app.staticTexts["Happy Cloud"].exists)
            XCTAssertFalse(app.staticTexts["connect-hint"].exists)
            XCTAssertFalse(app.buttons["connect-scan"].exists)
            let skip = app.buttons["auth-skip"]
            let ids = ["cloud-apple", "cloud-google", "cloud-github", "cloud-email"] + (variant == "auth_first" ? ["auth-skip"] : [])
            let controls = ids.map { app.buttons[$0] }
            let frames = controls.map(\.frame)
            let dots = app.pageIndicators["start-dots"]
            XCTAssertTrue(dots.waitForExistence(timeout: 3))
            XCTAssertLessThanOrEqual(dots.frame.maxY, frames[0].minY)
            for (index, title) in welcomeTitles.enumerated() {
                let slide = app.staticTexts[title]
                XCTAssertTrue(slide.waitForExistence(timeout: 5))
                pause(0.8)
                XCTAssertEqual(dots.value as? String, "page \(index + 1) of 4")
                XCTAssertEqual(skip.exists, variant == "auth_first")
                XCTAssertEqual(controls.map(\.frame), frames)
                XCTAssertTrue(controls.allSatisfy { $0.isHittable })
                capture(index == 0 ? variant : "\(variant)-\(index + 1)")
                if index < welcomeTitles.count - 1 { slide.swipeLeft() }
            }
            if variant == "auth_first" {
                app.buttons["cloud-email"].tap()
                XCTAssertTrue(app.textFields["cloud-email-address"].waitForExistence(timeout: 5))
                XCTAssertTrue(app.staticTexts["We’ll email you a code to continue."].exists)
                pause(0.8)
                capture("welcome-email")
                app.navigationBars.buttons.element(boundBy: 0).tap()
                XCTAssertTrue(skip.waitForExistence(timeout: 5))
            }
            if variant != "auth_first" {
                app.buttons["cloud-welcome-more"].tap()
                XCTAssertTrue(app.buttons["Get help"].waitForExistence(timeout: 5))
                pause(0.5)
                capture("\(variant)-menu")
                let action = app.buttons["Continue without an account"]
                XCTAssertEqual(action.exists, variant == "auth_menu")
                if variant == "auth_required" { break }
                action.tap()
            } else {
                XCTAssertEqual(skip.label, "Continue without an account")
                XCTAssertTrue(skip.isHittable)
                XCTAssertLessThanOrEqual(skip.frame.maxY, app.frame.maxY)
                skip.tap()
            }
            XCTAssertTrue(app.buttons["connect-scan"].waitForExistence(timeout: 5))
            XCTAssertFalse(app.buttons["scanner-more"].exists)
            XCTAssertTrue(app.staticTexts["connect-hint"].label.contains("happy.engineering"))
            pause(0.6)
            capture("\(variant)-qr")
            app.navigationBars.buttons.element(boundBy: 0).tap()
            XCTAssertTrue(app.buttons["cloud-apple"].waitForExistence(timeout: 5))
        }
    }

    func testClassicRootKeepsBothWaysAndTheFullMenu() {
        app.launchArguments = ["-HappyWelcomeVariant", "classic"]
        app.launch()
        XCTAssertTrue(app.buttons["start-button"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.buttons["start-toggle-cloud"].exists)
        XCTAssertTrue(app.buttons["start-toggle-self-hosted"].exists)
        XCTAssertTrue(app.buttons["start-scan"].isHittable)
        XCTAssertFalse(app.buttons["connect-scan"].exists)
        XCTAssertFalse(app.staticTexts["connect-hint"].exists)
        XCTAssertEqual(app.navigationBars.buttons.count, 1)
        pause(0.5)
        capture("classic")
        app.buttons["start-more"].tap()
        XCTAssertTrue(app.buttons["Enter link manually"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Restore Happy CLI account"].exists)
        XCTAssertFalse(app.buttons["Set up a server"].exists)
        pause(0.5)
        capture("classic-menu")
    }

    func testConnectMenuSetupAndBack() {
        app.launch()
        let scan = app.buttons["connect-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 20))
        XCTAssertEqual(scan.label, "Scan QR code")
        XCTAssertTrue(scan.isHittable)
        let dots = app.pageIndicators["start-dots"]
        XCTAssertTrue(dots.waitForExistence(timeout: 5))
        XCTAssertEqual(dots.value as? String, "page 1 of 4")
        XCTAssertFalse(app.buttons["start-toggle-cloud"].exists)
        XCTAssertFalse(app.buttons["start-toggle-self-hosted"].exists)
        XCTAssertFalse(app.staticTexts["start-or"].exists)
        XCTAssertFalse(app.buttons["start-button"].exists)
        XCTAssertFalse(app.buttons["start-close"].exists)
        pause(0.5)
        capture("connect")
        let menu = app.buttons["connect-more"]
        menu.tap()
        let setup = app.buttons["Set up a server"]
        XCTAssertTrue(setup.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Get help"].exists)
        XCTAssertFalse(app.buttons["Enter link manually"].exists)
        XCTAssertFalse(app.buttons["Restore Happy CLI account"].exists)
        XCTAssertFalse(app.buttons["Happy CLI server, Default"].exists)
        pause(0.6)
        capture("connect-menu")
        setup.tap()
        XCTAssertTrue(app.buttons["start-toggle-cloud"].waitForExistence(timeout: 5))
        pause(0.6)
        XCTAssertFalse(app.staticTexts["connect-hint"].exists)
        capture("server-setup")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        XCTAssertTrue(scan.isHittable)
        scan.tap()
        let more = app.buttons["scanner-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 5))
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for button in ["Allow", "OK"] where springboard.alerts.buttons[button].exists {
            springboard.alerts.buttons[button].tap()
        }
        pause(0.6)
        capture("connect-scanner")
        more.tap()
        let paste = app.buttons["Enter link manually"]
        XCTAssertTrue(paste.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Restore Happy CLI account"].exists)
        XCTAssertFalse(app.buttons["Happy CLI server"].exists)
        paste.tap()
        XCTAssertTrue(app.alerts.textFields.firstMatch.waitForExistence(timeout: 5))
        pause(0.7)
        capture("connect-paste")
        app.alerts.buttons["Cancel"].tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
    }

    func testConnectKeepsOneScanButtonAcrossTheGallery() {
        app.launch()
        let scan = app.buttons["connect-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 20))
        let frame = scan.frame
        let hint = app.staticTexts["connect-hint"]
        XCTAssertTrue(hint.waitForExistence(timeout: 3))
        let hintFrame = hint.frame
        XCTAssertTrue(hint.label.contains("Happy Desktop"))
        XCTAssertTrue(hint.label.contains("happy.engineering"))
        XCTAssertTrue(hint.label.replacingOccurrences(of: "\u{00A0}", with: " ").contains("Link Mobile App"))
        XCTAssertFalse(hint.label.contains("npx"))
        XCTAssertGreaterThanOrEqual(frame.minY - hintFrame.maxY, 14)
        XCTAssertGreaterThanOrEqual(hintFrame.minY, app.pageIndicators["start-dots"].frame.maxY)
        XCTAssertEqual(hintFrame.midX, frame.midX, accuracy: 1)
        for (index, title) in welcomeTitles.enumerated() {
            let slide = app.staticTexts[title]
            XCTAssertTrue(slide.waitForExistence(timeout: 5))
            pause(0.8)
            XCTAssertEqual(app.pageIndicators["start-dots"].value as? String, "page \(index + 1) of 4")
            XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == 'Scan QR code'")).count, 1)
            XCTAssertTrue(scan.isHittable)
            XCTAssertEqual(scan.frame, frame)
            XCTAssertEqual(hint.frame, hintFrame)
            XCTAssertFalse(app.buttons["start-button"].exists)
            capture("connect-\(index + 1)")
            if index < welcomeTitles.count - 1 { slide.swipeLeft() }
        }
    }

    /// Setup keeps both choices over desktop's welcome slides.
    func testTheToggleChoosesStartsNextStepUnderOneDeck() {
        app.launch()
        openSetup()
        let start = app.buttons["start-button"]
        XCTAssertTrue(start.waitForExistence(timeout: 20), "Run on a fresh install with no accounts")
        let cloud = app.buttons["start-toggle-cloud"]
        let local = app.buttons["start-toggle-self-hosted"]
        XCTAssertTrue(cloud.exists && local.exists, "no toggle over Start")
        XCTAssertEqual(local.label, "Self Hosted")
        XCTAssertEqual(cloud.label, "Cloud, Beta")
        XCTAssertTrue(local.isSelected, "Self Hosted is chosen first")
        XCTAssertLessThan(local.frame.maxX, cloud.frame.minX + 1, "Self Hosted comes first")
        XCTAssertLessThan(cloud.frame.maxY, start.frame.minY, "the toggle is over Start")
        XCTAssertEqual(start.label, "Pair my computer")
        let first = app.staticTexts["Any\u{00A0}model. Your\u{00A0}team. One\u{00A0}app."]
        XCTAssertTrue(first.exists, "the first screen doesn't open on desktop's welcome deck")
        XCTAssertFalse(app.images["Happy"].exists, "the first screen still has its logotype")
        assertOrAndScan(under: start)
        pause(1)
        capture("start-self-hosted")

        cloud.tap()
        XCTAssertTrue(cloud.isSelected)
        XCTAssertEqual(start.label, "Continue")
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
        XCTAssertEqual(start.label, "Pair my computer")
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertEqual(scan.label, "Scan QR code")
        XCTAssertTrue(app.staticTexts["Open Happy on your computer"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["install-desktop-site"].label.hasSuffix("happy.engineering"))
        XCTAssertTrue(app.staticTexts["Follow setup until you see a QR code."].exists)
        XCTAssertFalse(app.buttons["install-desktop-paste"].exists, "no Paste a link")
        let note = app.staticTexts["install-desktop-no-computer"]
        let phone = app.buttons["install-desktop-phone"]
        XCTAssertEqual(note.label, "No computer handy?")
        XCTAssertEqual(phone.label, "Continue on this phone")
        XCTAssertLessThanOrEqual(scan.frame.maxY, note.frame.minY)
        XCTAssertLessThanOrEqual(note.frame.maxY, phone.frame.minY)
        XCTAssertEqual(phone.frame.width, scan.frame.width, accuracy: 0.5)
        pause(1)
        capture("open-happy-on-your-computer")

        phone.tap()
        XCTAssertTrue(app.buttons["cloud-github"].waitForExistence(timeout: 10), "Continue on this phone opened no Cloud sign-in")
        capture("cloud-welcome")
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
        app.launch()
        openSetup()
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
    /// Confirm on your computer, with Cancel. The retired approval code
    /// says it is no longer used.
    func testCloudCodeFromScannerAndManualEntry() {
        let code = "https://link.happy.page/#1/phone?" + String(repeating: "A", count: 43)
        app.launchEnvironment["HAPPY_SIMULATED_SCAN"] = code
        app.launch()
        let start = app.buttons["connect-scan"]
        XCTAssertTrue(start.waitForExistence(timeout: 15))
        start.tap()
        let cancel = app.buttons["phone-pairing-cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Confirm on your computer"].exists || app.staticTexts["Couldn’t sign in"].exists)
        pause(1)
        capture("phone-pairing")
        cancel.tap()
        XCTAssertTrue(start.waitForExistence(timeout: 5))

        openSetup()
        app.buttons["start-toggle-cloud"].tap()
        app.buttons["start-more"].tap()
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
        app.launch()
        openSetup()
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

        // Pair my computer opens the step before the scanner, under a
        // bar, whose ⋯ has the self-hosted ways in.
        XCTAssertEqual(start.label, "Pair my computer")
        start.tap()
        let scan = app.buttons["install-desktop-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 5), "Pair my computer opens Open Happy on your computer")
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
