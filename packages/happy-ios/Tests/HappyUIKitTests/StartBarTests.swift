#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// The slides have the standard navigation bar, clear over their gradient,
/// with ⋯ in it, and whatever takes their place keeps the bar. It once hid
/// the bar and drew its own controls: a `happy://terminal?` link opened
/// over them, signed out, made an account whose home replaced them as the
/// stack's only screen, and that home had no bar (no account switcher, no
/// Settings) until a relaunch.
@MainActor
final class StartBarTests: XCTestCase {
    private static let sizes = [CGSize(width: 440, height: 956), CGSize(width: 393, height: 852), CGSize(width: 375, height: 667)]

    private func start(size: CGSize = CGSize(width: 393, height: 852)) -> (UIWindow, UINavigationController, AppContext) {
        LegacyFonts.registerBundledFonts()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: .inMemory())
        let context = AppContext(account: account, variant: .development, version: "test")
        let navigation = UINavigationController(rootViewController: StartViewController(context: context))
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = navigation
        window.isHidden = false
        navigation.view.layoutIfNeeded()
        return (window, navigation, context)
    }

    private func frame(_ id: String, in window: UIWindow) throws -> CGRect {
        func find(_ view: UIView) -> UIView? { view.accessibilityIdentifier == id ? view : view.subviews.lazy.compactMap(find).first }
        let view = try XCTUnwrap(find(window), id)
        return view.convert(view.bounds, to: window)
    }

    /// ⋯ is the bar's own item at the right, nothing at the left; under
    /// the slides Continue alone, and its menu is the ways in and help.
    func testTheSlidesHaveContinueAloneAndTheBarsMore() throws {
        let (window, navigation, context) = start()
        defer { window.isHidden = true }
        let intro = try XCTUnwrap(navigation.topViewController as? StartViewController)
        XCTAssertFalse(navigation.isNavigationBarHidden)
        XCTAssertEqual(intro.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "intro-more")
        XCTAssertNotNil(intro.navigationItem.rightBarButtonItem?.menu)
        XCTAssertNil(intro.navigationItem.leftBarButtonItem)
        let scroll = try XCTUnwrap(intro.view.subviews.first { $0 is UIScrollView })
        XCTAssertEqual(scroll.subviews.compactMap { $0 as? RoundButton }, [intro.onward], "no Scan QR code on the slides")
        XCTAssertEqual(intro.onward.title, Strings.Common.continueAction)
        XCTAssertNil(intro.onward.glass)
        XCTAssertTrue(intro.onward.display == .filled)
        let gallery = try XCTUnwrap(scroll.subviews.compactMap { $0 as? StartGalleryView }.first)
        XCTAssertEqual(gallery.slides.count, 4)
        XCTAssertLessThanOrEqual(gallery.frame.maxY, intro.onward.frame.minY)
        XCTAssertEqual(intro.onward.frame.width, 280, accuracy: 0.5)
        XCTAssertEqual(AccountAdding.otherWays(context: context, from: intro).map(\.title), [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount])
    }

    /// Continue goes to Connect, signed out, and Back returns.
    func testContinueGoesToConnect() async throws {
        let (window, navigation, context) = start()
        defer { window.isHidden = true }
        let intro = try XCTUnwrap(navigation.topViewController as? StartViewController)
        UIView.performWithoutAnimation { intro.goOn() }
        for _ in 0..<100 where navigation.transitionCoordinator != nil { try await Task.sleep(for: .milliseconds(10)) }
        let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        connect.loadViewIfNeeded()
        XCTAssertEqual(connect.primary.title, Strings.Onboarding.scanButton)
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.signInTitle)
        XCTAssertEqual(connect.secondary.glass, .regular)
        XCTAssertNil(connect.navigationItem.leftBarButtonItem)
        XCTAssertFalse(connect.navigationItem.hidesBackButton)
        XCTAssertEqual(connect.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "connect-more")
        XCTAssertNil(OnboardingScan.source(connect, context: context), "a code there switches nothing")
        XCTAssertEqual(AccountAdding.otherWays(context: context, from: connect).map(\.title), [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount])
        navigation.popViewController(animated: false)
        XCTAssertTrue(navigation.topViewController === intro)
    }

    /// Connect's and Your servers' two buttons are at one place, signed in
    /// or not, whatever the accounts have, the first where the slides'
    /// Continue is. ⋯ stays in the bar.
    func testTheButtonsHoldStillFromTheSlidesOn() async throws {
        for size in Self.sizes {
            var (window, navigation, context) = start(size: size)
            let onward = try frame("intro-continue", in: window)
            navigation.pushViewController(ConnectViewController(context: context), animated: false)
            window.layoutIfNeeded()
            let scan = try frame("connect-scan", in: window), second = try frame("connect-sign-in", in: window)
            XCTAssertEqual(scan, onward, "\(size)")
            XCTAssertEqual(second.width, scan.width)
            XCTAssertEqual(second.minX, scan.minX)
            XCTAssertGreaterThan(second.minY, scan.maxY)
            XCTAssertLessThanOrEqual(second.maxY, window.bounds.maxY - window.safeAreaInsets.bottom)
            for listed in [[], ["acme", "personal"]] {
                window.isHidden = true
                (window, navigation, context) = start(size: size)
                try await context.account.cloudDirectory?.keep(.savable(http: ListedCloud(servers: listed)))
                let connect = ConnectViewController(context: context), servers = ServersViewController(context: context)
                navigation.pushViewController(connect, animated: false)
                window.layoutIfNeeded()
                XCTAssertEqual([try frame("connect-scan", in: window), try frame("connect-continue", in: window)], [scan, second], "signed in, \(size)")
                navigation.pushViewController(servers, animated: false)
                window.layoutIfNeeded()
                XCTAssertEqual([try frame("servers-create-desktop", in: window), try frame("servers-create-here", in: window)], [scan, second], "loading, \(size)")
                for _ in 0..<200 where servers.sections.first?.home == nil { try await Task.sleep(for: .milliseconds(10)) }
                window.layoutIfNeeded()
                XCTAssertEqual(servers.isEmpty, listed.isEmpty)
                XCTAssertEqual([try frame("servers-create-desktop", in: window), try frame("servers-create-here", in: window)], [scan, second], "\(listed), \(size)")
                XCTAssertEqual([connect, servers].map { $0.navigationItem.rightBarButtonItems?.map(\.accessibilityIdentifier) }, [["connect-more"], ["servers-more"]])
            }
            window.isHidden = true
        }
    }

    /// The art and the title are at one place on the slides, the computer's
    /// steps and the sign-in, on a tall phone and a short one.
    func testTheArtAndTheTitleHoldStillAcrossOnboarding() async throws {
        /// The art's square and its title's top, in the window.
        func hero(_ screen: UIViewController, in window: UIWindow) throws -> (art: CGRect, title: CGFloat) {
            window.layoutIfNeeded()
            let scroll = try XCTUnwrap(screen.view.subviews.lazy.compactMap { $0 as? UIScrollView }.first)
            if let connect = screen as? ConnectViewController {
                let layout = try XCTUnwrap(connect.layout)
                return (scroll.convert(layout.art, to: window), scroll.convert(layout.title, to: window).minY)
            }
            let gallery = try XCTUnwrap(scroll.subviews.lazy.compactMap { $0 as? StartGalleryView }.first)
            let layout = try XCTUnwrap(gallery.layout)
            let title = try XCTUnwrap(layout.titles.first)
            return (gallery.convert(layout.art, to: window), gallery.convert(title, to: window).minY)
        }
        for size in Self.sizes {
            let (window, navigation, context) = start(size: size)
            defer { window.isHidden = true }
            let slides = try hero(XCTUnwrap(navigation.topViewController), in: window)
            for (what, screen) in [("Connect", ConnectViewController(context: context)), ("the sign-in", CloudWelcomeViewController(context: context)),
                                   ("the other first screen", CloudWelcomeViewController(context: context, isFirst: true))] as [(String, UIViewController)] {
                navigation.setViewControllers([screen], animated: false)
                let other = try hero(screen, in: window)
                for (x, y) in [(other.art.minX, slides.art.minX), (other.art.minY, slides.art.minY), (other.art.width, slides.art.width), (other.title, slides.title)] {
                    XCTAssertEqual(x, y, accuracy: 0.5, "\(what), \(size)")
                }
            }
        }
    }

    /// The stack's root swapped with nothing pushed over it, as an
    /// account's home replaces it (`AppCoordinator.install`).
    func testTheScreenThatReplacesStartHasTheBar() async throws {
        let (window, navigation, _) = start()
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
        let (window, navigation, _) = start()
        defer { window.isHidden = true }
        navigation.pushViewController(UIViewController(), animated: false)
        navigation.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(navigation.isNavigationBarHidden)
    }
}
#endif
