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
    private func start(variant: WelcomeVariant = .computerFirst, close: (() -> Void)? = nil,
                       size: CGSize = CGSize(width: 393, height: 852)) -> (UIWindow, UINavigationController) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil)
        let context = AppContext(account: account, variant: .development, version: "test")
        context.welcomeVariant = variant
        let start = WelcomeEntry.first(context: context)
        (start as? any AssignedWelcome)?.onClose = close
        let navigation = UINavigationController(rootViewController: start)
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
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

    /// The primary button, the "or" and Scan QR code hold still from one
    /// first screen to another and on to the computer, the slides' art too.
    func testTheButtonsHoldStillAcrossTheWelcomes() throws {
        CloudScreens.account = nil
        func frame(_ id: String, in window: UIWindow) throws -> CGRect {
            func find(_ view: UIView) -> UIView? { view.accessibilityIdentifier == id ? view : view.subviews.lazy.compactMap(find).first }
            let view = try XCTUnwrap(find(window), id)
            return view.convert(view.bounds, to: window)
        }
        func same(_ a: CGRect, _ b: CGRect, _ what: String) {
            for (x, y) in [(a.minX, b.minX), (a.minY, b.minY), (a.width, b.width), (a.height, b.height)] { XCTAssertEqual(x, y, accuracy: 0.5, what) }
        }
        let (toggle, _) = start(variant: .toggle)
        let primary = try frame("start-button", in: toggle), or = try frame("start-or", in: toggle), scan = try frame("start-scan", in: toggle)
        let slides = try frame("start-slides", in: toggle)
        toggle.isHidden = true
        for variant in [WelcomeVariant.computerFirst, .accountFirstThenComputer] {
            let (window, navigation) = start(variant: variant)
            same(try frame("intro-continue", in: window), primary, "Continue")
            same(try frame("start-or", in: window), or, "or")
            same(try frame("intro-scan", in: window), scan, "Scan QR code")
            XCTAssertEqual(try frame("start-slides", in: window).minY, slides.minY, accuracy: 0.5)
            let context = try XCTUnwrap(navigation.topViewController as? StartViewController).context
            navigation.setViewControllers([InstallDesktopViewController(context: context)], animated: false)
            window.layoutIfNeeded()
            same(try frame("install-desktop-scan", in: window), primary, "the computer's Scan QR code")
            same(try frame("install-desktop-phone", in: window), scan, "Can’t access a computer?")
            window.isHidden = true
        }
        let (login, _) = start(variant: .loginFirst)
        same(try frame("intro-scan", in: login), scan, "login-first's Scan QR code")
        same(try frame("start-or", in: login), or, "login-first's or")
        login.isHidden = true
    }

    /// The art and the title are at one place on every onboarding screen,
    /// whichever the welcome, on a tall phone and a short one.
    func testTheArtAndTheTitleHoldStillAcrossOnboarding() throws {
        CloudScreens.account = nil
        /// The art's square and its title's top, in the window.
        func hero(_ screen: UIViewController, in window: UIWindow) throws -> (art: CGRect, title: CGFloat) {
            window.layoutIfNeeded()
            let scroll = try XCTUnwrap(screen.view.subviews.lazy.compactMap { $0 as? UIScrollView }.first)
            if let computer = screen as? InstallDesktopViewController {
                let layout = try XCTUnwrap(computer.layout)
                return (scroll.convert(layout.art, to: window), scroll.convert(layout.title, to: window).minY)
            }
            let gallery = try XCTUnwrap(scroll.subviews.lazy.compactMap { $0 as? StartGalleryView }.first)
            let layout = try XCTUnwrap(gallery.layout)
            let title = try XCTUnwrap(layout.titles.first)
            return (gallery.convert(layout.art, to: window), gallery.convert(title, to: window).minY)
        }
        for size in [CGSize(width: 440, height: 956), CGSize(width: 393, height: 852), CGSize(width: 375, height: 667)] {
            let (first, root) = start(variant: .loginFirst, size: size)
            let context = try XCTUnwrap(root.topViewController as? CloudWelcomeViewController).context
            let login = try hero(XCTUnwrap(root.topViewController), in: first)
            func same(_ screen: UIViewController, in window: UIWindow, _ what: String) throws {
                let other = try hero(screen, in: window)
                for (x, y) in [(other.art.minX, login.art.minX), (other.art.minY, login.art.minY), (other.art.width, login.art.width), (other.title, login.title)] {
                    XCTAssertEqual(x, y, accuracy: 0.5, "\(what), \(size)")
                }
            }
            for (what, screen) in [("the account", CloudWelcomeViewController(context: context, beforeComputer: true)),
                                   ("the computer", InstallDesktopViewController(context: context)),
                                   ("Can’t access a computer?", CloudWelcomeViewController(context: context, setsUpHere: true)),
                                   ("Happy Cloud", CloudWelcomeViewController(context: context))] as [(String, UIViewController)] {
                root.setViewControllers([screen], animated: false)
                try same(screen, in: first, what)
            }
            first.isHidden = true
            for variant in [WelcomeVariant.toggle, .computerFirst] {
                let (window, navigation) = start(variant: variant, size: size)
                try same(XCTUnwrap(navigation.topViewController), in: window, variant.rawValue)
                window.isHidden = true
            }
        }
    }

    /// `login-first`: the slides over the ways to sign in, "or" and Scan QR
    /// code, with the intro's menu and no chosen setup.
    func testLoginFirstHasTheSlidesTheSignInsAndScan() throws {
        CloudScreens.account = nil
        let (window, navigation) = start(variant: .loginFirst)
        defer { window.isHidden = true }
        let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertTrue(welcome.isFirst)
        XCTAssertEqual(welcome.onboardingStep, .welcome)
        XCTAssertEqual(welcome.gallery.slides.count, 4)
        XCTAssertNil(welcome.skip)
        let scan = try XCTUnwrap(welcome.scan)
        XCTAssertEqual(scan.title, Strings.Onboarding.scanButton)
        XCTAssertEqual(scan.glass, .regular)
        XCTAssertLessThan(welcome.email.frame.maxY, scan.frame.minY)
        XCTAssertLessThanOrEqual(welcome.gallery.frame.maxY, welcome.appleButton.frame.minY)
        XCTAssertNil(OnboardingScan.source(welcome, context: welcome.context))
        XCTAssertEqual(AccountAdding.otherWays(context: welcome.context, from: welcome).map(\.title), [Strings.Start.enterLink])
        XCTAssertEqual(welcome.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "intro-more")
        let next = try XCTUnwrap(WelcomeEntry.under(navigation.viewControllers).first as? StartViewController)
        XCTAssertEqual(next.role, .intro, "Back after signing in offers no sign-in")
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
