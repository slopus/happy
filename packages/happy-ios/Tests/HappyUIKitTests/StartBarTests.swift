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
        XCTAssertEqual(item.rightBarButtonItem?.accessibilityIdentifier, "start-more")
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

    /// The toggle over Start, Self Hosted chosen first, chooses only
    /// Start's words and where it leads: desktop setup, or Happy Cloud's
    /// sign-in.
    func testTheToggleChoosesStartsWordsAndNextStep() async throws {
        let (window, navigation) = start()
        defer { window.isHidden = true }
        let screen = try XCTUnwrap(navigation.topViewController as? StartViewController)
        let view = screen.view!
        let local = try XCTUnwrap(find("start-toggle-self-hosted", in: view) as? UIControl)
        let cloud = try XCTUnwrap(find("start-toggle-cloud", in: view) as? UIControl)
        let button = try XCTUnwrap(find("start-button", in: view) as? RoundButton)
        XCTAssertEqual(screen.way, .computer)
        XCTAssertTrue(local.accessibilityTraits.contains(.selected))
        XCTAssertEqual(cloud.accessibilityLabel, "Happy Cloud, Beta")
        XCTAssertEqual(button.title, "Pair my computer")
        XCTAssertLessThanOrEqual(cloud.convert(cloud.bounds, to: view).maxY, button.convert(button.bounds, to: view).minY, "the toggle is over Start")
        local.sendActions(for: .touchUpInside)
        XCTAssertEqual(screen.way, .computer)
        XCTAssertEqual(button.title, "Pair my computer")
        button.tapped()
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(navigation.topViewController is InstallDesktopViewController, "\(navigation.viewControllers)")

        // Happy Cloud, on a first screen of its own.
        let (other, cloudNavigation) = start()
        defer { other.isHidden = true }
        let cloudScreen = try XCTUnwrap(cloudNavigation.topViewController as? StartViewController)
        let cloudView = cloudScreen.view!
        let cloudHalf = try XCTUnwrap(find("start-toggle-cloud", in: cloudView) as? UIControl)
        let cloudButton = try XCTUnwrap(find("start-button", in: cloudView) as? RoundButton)
        cloudHalf.sendActions(for: .touchUpInside)
        XCTAssertEqual(cloudScreen.way, .cloud)
        XCTAssertTrue(cloudHalf.accessibilityTraits.contains(.selected))
        XCTAssertEqual(cloudButton.title, "Sign up")
        // And back, and to Happy Cloud again.
        try XCTUnwrap(find("start-toggle-self-hosted", in: cloudView) as? UIControl).sendActions(for: .touchUpInside)
        XCTAssertEqual(cloudScreen.way, .computer)
        XCTAssertEqual(cloudButton.title, "Pair my computer")
        cloudHalf.sendActions(for: .touchUpInside)
        cloudButton.tapped()
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(cloudNavigation.topViewController is CloudWelcomeViewController, "\(cloudNavigation.viewControllers)")
    }

    private func find(_ identifier: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == identifier { return view }
        return view.subviews.lazy.compactMap { self.find(identifier, in: $0) }.first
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
