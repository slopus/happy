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
    private func start(variant: WelcomeVariant = .qrFirst, close: (() -> Void)? = nil) -> (UIWindow, UINavigationController) {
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
        XCTAssertEqual(item.rightBarButtonItem?.accessibilityIdentifier, "connect-more")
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

    func testClassicIsSetupAtTheRootIncludingAdd() throws {
        let (window, navigation) = start(variant: .classic) {}
        defer { window.isHidden = true }
        let classic = try XCTUnwrap(navigation.topViewController as? StartViewController)
        XCTAssertEqual(classic.role, .setup(.computer))
        XCTAssertEqual(classic.welcomeVariant, .classic)
        XCTAssertEqual(classic.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "start-close")
        XCTAssertEqual(classic.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "start-more")
        XCTAssertEqual(classic.scan.accessibilityIdentifier, "start-scan")
        XCTAssertEqual(OnboardingScan.source(classic, context: classic.context), .local)
        XCTAssertEqual(StartViewController(context: classic.context).role, .setup(.computer))
        classic.bypassedByLink = true
        XCTAssertNil(classic.welcomeVariant)
    }

    func testConnectHasOneFilledActionAndNoChosenSetup() async throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        let connect = try XCTUnwrap(navigation.topViewController as? StartViewController)
        let scroll = try XCTUnwrap(connect.view.subviews.first { $0 is UIScrollView })
        XCTAssertEqual(connect.role, .connect)
        XCTAssertEqual(connect.welcomeVariant, .qrFirst)
        XCTAssertEqual(connect.scan.title, Strings.Onboarding.scanButton)
        XCTAssertNil(connect.scan.glass)
        XCTAssertTrue(connect.scan.display == .filled)
        XCTAssertNil(OnboardingScan.source(connect, context: connect.context))
        XCTAssertEqual(scroll.subviews.compactMap { $0 as? RoundButton }, [connect.scan])
        XCTAssertFalse(scroll.subviews.contains { $0 is ConnectToggle })
        let gallery = try XCTUnwrap(scroll.subviews.compactMap { $0 as? StartGalleryView }.first)
        XCTAssertEqual(gallery.slides.count, 4)
        let hint = try XCTUnwrap(scroll.subviews.first { $0.accessibilityIdentifier == "connect-hint" } as? UILabel)
        XCTAssertEqual(hint.numberOfLines, 0)
        let words = try XCTUnwrap(hint.attributedText)
        let domain = try XCTUnwrap(words.string.range(of: L.onboarding_installBodyLink))
        let font = try XCTUnwrap(words.attribute(.font, at: NSRange(domain, in: words.string).location, effectiveRange: nil) as? UIFont)
        XCTAssertEqual(font, LegacyFonts.font(.semiBold, size: font.pointSize))
        XCTAssertFalse(hint.isUserInteractionEnabled)
        XCTAssertLessThanOrEqual(gallery.frame.maxY, hint.frame.minY)
        XCTAssertLessThan(hint.frame.maxY, connect.scan.frame.minY)
        XCTAssertEqual(connect.scan.frame.width, 280, accuracy: 0.5)
        XCTAssertEqual(AccountAdding.otherWays(context: connect.context, from: connect).map(\.title), [Strings.Start.enterLink])
        UIView.performWithoutAnimation { connect.setUpServer() }
        for _ in 0..<100 where navigation.transitionCoordinator != nil { try await Task.sleep(for: .milliseconds(10)) }
        let setup = try XCTUnwrap(navigation.topViewController as? StartViewController)
        setup.loadViewIfNeeded()
        XCTAssertEqual(setup.role, .setup(.computer))
        XCTAssertNil(setup.welcomeVariant)
        XCTAssertNil(setup.navigationItem.leftBarButtonItem)
        XCTAssertFalse(setup.navigationItem.hidesBackButton)
        XCTAssertEqual(setup.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "start-more")
        XCTAssertEqual(OnboardingScan.source(setup, context: connect.context), .local)
        XCTAssertEqual(AccountAdding.otherWays(context: connect.context, from: setup).map(\.title),
                       [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount, Strings.AccountKind.cliServer])
        navigation.popViewController(animated: false)
        XCTAssertTrue(navigation.topViewController === connect)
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
