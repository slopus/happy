#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import UIKit
import WebKit
import XCTest

/// A navigation as WebKit hands one to the browser's delegate.
private final class Navigation: WKNavigationAction {
    private final class Frame: WKFrameInfo {
        var main = true
        override var isMainFrame: Bool { main }
    }
    private let url: URL
    private let kind: WKNavigationType
    private let frame: Frame?

    /// `frame`: the main one (true), another (false), or none (a new window).
    init(_ url: URL, kind: WKNavigationType = .linkActivated, frame: Bool? = true) {
        self.url = url
        self.kind = kind
        self.frame = frame.map { main in
            let frame = Frame()
            frame.main = main
            // Never let go: WebKit's own dealloc reads what only WebKit
            // sets up, and traps on a frame made here.
            _ = Unmanaged.passRetained(frame)
            return frame
        }
        super.init()
    }

    override var request: URLRequest { URLRequest(url: url) }
    override var navigationType: WKNavigationType { kind }
    override var targetFrame: WKFrameInfo? { frame }
}

/// A Happy Cloud invite link met inside the app (a message, a document, a
/// page in the app's browser) goes to its invite, never to a browser: its
/// token would be in a web view's address and history.
@MainActor
final class CloudInviteInAppLinkTests: XCTestCase {
    private static let token = "q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR"
    private var window: UIWindow?
    private var observer: (any NSObjectProtocol)?
    /// What screens asked the coordinator to open: an invite, read, or a
    /// link as text.
    @MainActor private final class Asked {
        var invites: [CloudInviteLink] = []
        var links: [String] = []
        var count: Int { invites.count + links.count }
        var isEmpty: Bool { count == 0 }
    }
    private var asked = Asked()

    private func show(_ screen: UIViewController) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = screen
        window.makeKeyAndVisible()
        self.window = window
        screen.view.layoutIfNeeded()
        let asked = Asked()
        self.asked = asked
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = NotificationCenter.default.addObserver(forName: AppCoordinator.openLinkRequested, object: window, queue: nil) { note in
            let invite = note.userInfo?["invite"] as? CloudInviteLink
            let link = note.userInfo?["link"] as? String
            MainActor.assumeIsolated {
                if let invite { asked.invites.append(invite) }
                if let link { asked.links.append(link) }
            }
        }
    }

    override func tearDown() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    /// Every way a screen opens a web address funnels through
    /// `openBrowser`: an invite, in either form, is handed to the
    /// coordinator as the link it is, and no browser is made for it.
    func testALinkAScreenOpensGoesToItsInviteNotABrowser() throws {
        let invite = try XCTUnwrap(CloudInvite(token: Self.token))
        for link in ["https://\(HappyCloud.web)/join#\(Self.token)", "https://\(HappyCloud.web)/join?utm_source=chat#\(Self.token)",
                     "happy://cloud/join#\(Self.token)"] {
            let screen = UIViewController()
            let navigation = UINavigationController(rootViewController: screen)
            show(navigation)
            screen.openBrowser(try XCTUnwrap(URL(string: link)))
            XCTAssertEqual(asked.count, 1, link)
            XCTAssertEqual(asked.invites, [.invite(invite)], link)
            XCTAssertTrue(asked.links.isEmpty, "\(link): not as text, which another route would read")
            XCTAssertEqual(navigation.viewControllers.count, 1, "\(link): no browser pushed")
            XCTAssertNil(screen.presentedViewController, link)
            XCTAssertNil(navigation.presentedViewController, link)
            window?.isHidden = true
        }
        // One at the invite's address without a token is still the
        // invite's (it says it doesn't work), not a page to load.
        let screen = UIViewController()
        show(UINavigationController(rootViewController: screen))
        screen.openBrowser(try XCTUnwrap(URL(string: "https://\(HappyCloud.web)/join")))
        XCTAssertEqual(asked.invites, [.invalid])
        XCTAssertEqual(screen.navigationController?.viewControllers.count, 1)
    }

    /// In the app's browser: wherever a page goes with an invite link (a
    /// tap, a redirect, a script, a new window), the load is stopped
    /// before it starts and the invite opens in the app; a frame's load
    /// of one just stops. Other pages load as ever.
    func testTheBrowserNeverLoadsAnInviteLink() throws {
        let invite = try XCTUnwrap(CloudInvite(token: Self.token))
        let link = try XCTUnwrap(URL(string: "https://\(HappyCloud.web)/join#\(Self.token)"))
        let browser = BrowserViewController(url: try XCTUnwrap(URL(string: "https://example.com/")))
        let navigation = UINavigationController(rootViewController: browser)
        show(navigation)
        let web = WKWebView(frame: .zero)
        func decide(_ action: WKNavigationAction) -> WKNavigationActionPolicy? {
            var decided: WKNavigationActionPolicy?
            browser.webView(web, decidePolicyFor: action) { decided = $0 }
            return decided
        }
        for kind in [WKNavigationType.linkActivated, .other, .formSubmitted, .reload, .backForward] {
            asked.invites = []
            XCTAssertEqual(decide(Navigation(link, kind: kind)), .cancel, "\(kind.rawValue): the page never loads")
            XCTAssertEqual(asked.invites, [.invite(invite)], "\(kind.rawValue)")
            XCTAssertTrue(asked.links.isEmpty, "\(kind.rawValue)")
        }
        asked.invites = []
        XCTAssertEqual(decide(Navigation(link, frame: false)), .cancel, "a frame doesn't load it either")
        XCTAssertTrue(asked.isEmpty, "and a frame opens nothing")
        XCTAssertNil(web.backForwardList.currentItem, "nothing of it is in the history")
        XCTAssertEqual(navigation.viewControllers.count, 1)

        // A new window (target=_blank, window.open) for one.
        asked.invites = []
        XCTAssertNil(browser.webView(web, createWebViewWith: WKWebViewConfiguration(), for: Navigation(link, frame: nil), windowFeatures: WKWindowFeatures()))
        XCTAssertEqual(asked.invites, [.invite(invite)])
        XCTAssertEqual(navigation.viewControllers.count, 1, "no second browser for it")

        // The web host's other pages are pages.
        asked.invites = []
        XCTAssertEqual(decide(Navigation(try XCTUnwrap(URL(string: "https://\(HappyCloud.web)/")))), .allow)
        XCTAssertEqual(decide(Navigation(try XCTUnwrap(URL(string: "https://example.com/join#\(Self.token)")))), .allow)
        XCTAssertTrue(asked.isEmpty)
    }
}
#endif
