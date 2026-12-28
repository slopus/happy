#if canImport(UIKit)
import Foundation
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// Start has the standard navigation bar, clear over its gradient, with ⋯
/// in it (and Close where it is Connect's), and whatever takes its place
/// keeps the bar. It once hid the bar and drew its own controls: a
/// `happy://terminal?` link opened over Start, signed out, made an account
/// whose home replaced Start as the stack's only screen, and that home had
/// no bar (no account switcher, no Settings) until a relaunch.
@MainActor
final class StartBarTests: XCTestCase {
    private func start(variant: WelcomeVariant = .computerFirst, close: (() -> Void)? = nil) -> (UIWindow, UINavigationController) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil)
        let context = AppContext(account: account, variant: .development, version: "test")
        context.welcomeVariant = variant
        let start = StartViewController(context: context)
        start.onClose = close
        let navigation = UINavigationController(rootViewController: start)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        window.rootViewController = navigation
        window.isHidden = false
        navigation.view.layoutIfNeeded()
        return (window, navigation)
    }

    /// ⋯ is the bar's own item at the right; nothing at the left on the
    /// first screen, Close there where it is Connect's.
    func testStartsControlsAreTheBars() throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        let item = try XCTUnwrap(navigation.topViewController?.navigationItem)
        XCTAssertFalse(navigation.isNavigationBarHidden)
        XCTAssertEqual(item.rightBarButtonItem?.accessibilityIdentifier, "intro-more")
        XCTAssertNotNil(item.rightBarButtonItem?.menu)
        XCTAssertNil(item.leftBarButtonItem)

        var closed = 0
        let (second, connect) = start { closed += 1 }
        defer { second.isHidden = true }
        let close = try XCTUnwrap(connect.topViewController?.navigationItem.leftBarButtonItem)
        XCTAssertEqual(close.accessibilityIdentifier, "start-close")
        close.primaryAction?.performWithSender(nil, target: nil)
        XCTAssertEqual(closed, 1)
    }

    func testToggleIsSetupAtTheRootIncludingAdd() throws {
        let (window, navigation) = start(variant: .toggle) {}
        defer { window.isHidden = true }
        let toggle = try XCTUnwrap(navigation.topViewController as? StartViewController)
        XCTAssertEqual(toggle.role, .setup(.computer))
        XCTAssertEqual(toggle.welcomeVariant, .toggle)
        XCTAssertEqual(toggle.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "start-close")
        XCTAssertEqual(toggle.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "start-more")
        XCTAssertEqual(toggle.scan.accessibilityIdentifier, "start-scan")
        XCTAssertEqual(OnboardingScan.source(toggle, context: toggle.context), .local)
        XCTAssertEqual(StartViewController(context: toggle.context).role, .setup(.computer))
        toggle.bypassedByLink = true
        XCTAssertNil(toggle.welcomeVariant)
    }

    func testTheIntroHasAFilledContinueOverScanAndNoChosenSetup() async throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        let intro = try XCTUnwrap(navigation.topViewController as? StartViewController)
        let scroll = try XCTUnwrap(intro.view.subviews.first { $0 is UIScrollView })
        XCTAssertEqual(intro.role, .intro)
        XCTAssertEqual(intro.welcomeVariant, .computerFirst)
        XCTAssertEqual(intro.onward.title, Strings.Common.continueAction)
        XCTAssertNil(intro.onward.glass)
        XCTAssertTrue(intro.onward.display == .filled)
        XCTAssertNil(OnboardingScan.source(intro, context: intro.context))
        XCTAssertEqual(scroll.subviews.compactMap { $0 as? RoundButton }, [intro.onward, intro.scan])
        XCTAssertEqual(intro.scan.title, Strings.Onboarding.scanButton)
        XCTAssertEqual(intro.scan.glass, .regular)
        XCTAssertLessThan(intro.onward.frame.maxY, intro.scan.frame.minY)
        XCTAssertEqual(AccountAdding.otherWays(context: intro.context, from: intro).map(\.title), [Strings.Start.enterLink])
        XCTAssertFalse(scroll.subviews.contains { $0 is ConnectToggle })
        let gallery = try XCTUnwrap(scroll.subviews.compactMap { $0 as? StartGalleryView }.first)
        XCTAssertEqual(gallery.slides.count, 4)
        XCTAssertLessThanOrEqual(gallery.frame.maxY, intro.onward.frame.minY)
        XCTAssertEqual(intro.onward.frame.width, 280, accuracy: 0.5)
        UIView.performWithoutAnimation { intro.setUpServer() }
        for _ in 0..<100 where navigation.transitionCoordinator != nil { try await Task.sleep(for: .milliseconds(10)) }
        let setup = try XCTUnwrap(navigation.topViewController as? StartViewController)
        setup.loadViewIfNeeded()
        XCTAssertEqual(setup.role, .setup(.computer))
        XCTAssertNil(setup.welcomeVariant)
        XCTAssertNil(setup.navigationItem.leftBarButtonItem)
        XCTAssertFalse(setup.navigationItem.hidesBackButton)
        XCTAssertEqual(setup.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "start-more")
        XCTAssertEqual(OnboardingScan.source(setup, context: intro.context), .local)
        XCTAssertEqual(AccountAdding.otherWays(context: intro.context, from: setup).map(\.title),
                       [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount, Strings.AccountKind.cliServer])
        navigation.popViewController(animated: false)
        XCTAssertTrue(navigation.topViewController === intro)
    }

    /// The slides show once: the intro leads to the computer, or to a
    /// sign-in holding one still picture.
    func testAfterTheIntroNoScreenRepeatsTheSlides() throws {
        CloudScreens.account = nil
        for variant in [WelcomeVariant.computerFirst, .accountFirstThenComputer] {
            let (window, navigation) = start(variant: variant)
            defer { window.isHidden = true }
            let intro = try XCTUnwrap(navigation.topViewController as? StartViewController)
            XCTAssertEqual(intro.role, .intro)
            let next = WelcomeEntry.afterIntro(context: intro.context)
            if variant == .computerFirst {
                let computer = try XCTUnwrap(next as? InstallDesktopViewController)
                XCTAssertFalse(computer.picked)
                XCTAssertNil(OnboardingScan.source(computer, context: intro.context), "a code there switches nothing")
            } else {
                let signIn = try XCTUnwrap(next as? CloudWelcomeViewController)
                signIn.loadViewIfNeeded()
                XCTAssertEqual(signIn.gallery.slides.count, 1)
                XCTAssertEqual(signIn.skip?.display, .inverted)
            }
        }
    }

    /// The stack's root swapped with nothing pushed over Start, as an
    /// account's home replaces it (`AppCoordinator.install`).
    func testTheScreenThatReplacesStartHasTheBar() async throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        XCTAssertFalse(navigation.isNavigationBarHidden, "Start has the standard bar")
        UIView.performWithoutAnimation {
            navigation.setViewControllers([UIViewController()], animated: false)
            navigation.view.layoutIfNeeded()
        }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(navigation.isNavigationBarHidden, "the new home came without its bar")
    }

    /// A screen pushed over Start has the bar, as before.
    func testAScreenPushedOverStartHasTheBar() async throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        navigation.pushViewController(UIViewController(), animated: false)
        navigation.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(navigation.isNavigationBarHidden)
    }
}
#endif
