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
    private func start(close: (() -> Void)? = nil) -> (UIWindow, UINavigationController) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil)
        let context = AppContext(account: account, variant: .development, version: "test")
        let start = ConnectViewController(context: context)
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

    func testConnectHasOneFilledActionAndNoChosenSetup() throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        XCTAssertEqual(connect.titleLabel.string, L.onboarding_connectTitle)
        XCTAssertEqual(connect.bodyLabel.string, L.onboarding_connectBody)
        XCTAssertEqual(connect.primary.title, Strings.Onboarding.scanButton)
        XCTAssertTrue(connect.primary.display == .filled)
        XCTAssertNil(connect.secondary)
        XCTAssertNil(connect.tertiary)
        XCTAssertNil(OnboardingScan.source(connect, context: connect.context))
        XCTAssertEqual(connect.scroll.subviews.compactMap { $0 as? RoundButton }, [connect.primary])
        XCTAssertFalse(connect.scroll.subviews.contains { $0 is ConnectToggle || $0 is StartGalleryView })
        XCTAssertGreaterThanOrEqual(connect.titleLabel.frame.minY, try XCTUnwrap(connect.art).frame.maxY)
        XCTAssertGreaterThanOrEqual(connect.bodyLabel.frame.minY, connect.titleLabel.frame.maxY)
        XCTAssertGreaterThanOrEqual(connect.primary.frame.minY, connect.bodyLabel.frame.maxY)
        XCTAssertEqual(connect.primary.frame.width, 280, accuracy: 0.5)
        XCTAssertEqual(AccountAdding.otherWays(context: connect.context, from: connect).map(\.title), [Strings.Start.enterLink])
        UIView.performWithoutAnimation { connect.setUpServer() }
        let setup = try XCTUnwrap(navigation.topViewController as? StartViewController)
        setup.loadViewIfNeeded()
        XCTAssertTrue(setup.way == .computer)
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
