#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

/// The API's list of the account's servers, counting how often it is asked.
private actor Listing: HTTPTransport {
    private(set) var asked = 0

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        if request.url.path == "/v1/me" { return HTTPResponse(status: 200, body: Data(#"{"account":{"id":"a1"}}"#.utf8)) }
        guard request.method == "GET", request.url.path == "/v1/servers" else { throw URLError(.notConnectedToInternet) }
        asked += 1
        return HTTPResponse(status: 200, body: Data(#"{"account":{"id":"a1"},"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}]}"#.utf8))
    }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

private struct Unreachable: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        throw URLError(.cannotConnectToHost)
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }
    func reset() async {}
    func close() async {}
}

/// Happy Cloud's flows reached from outside its first screen, in the App
/// Store app: a server's Sign In, invite links, `happy://cloud/servers`,
/// and signing out of Happy Cloud in the account menu.
@MainActor
final class HostedCloudEntryTests: XCTestCase {
    override func setUp() async throws {
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            CloudScreens.pendingJoin = nil
            CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
        }
        // An invite's preview goes nowhere from a test.
        CloudScreens.inviteHTTP = NoNetwork()
    }

    private func controller(agentTransport: @escaping @Sendable (AgentConnectionCredentials) -> any AgentTransport = { _ in Unreachable() }) -> AccountController {
        AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: .hosted(),
            agentTransport: agentTransport,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: NoSockets()
        )
    }

    private func until(_ seconds: Double = 5, _ condition: () -> Bool) async throws -> Bool {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        return condition()
    }

    /// Happy Desktop's code for this phone opened from the Camera, cold
    /// (before the account is restored) and warm (with the first still up,
    /// which the new one replaces): straight to its confirmation, nothing
    /// in between.
    func testPhonePairingLinkOpensOnItsConfirmationColdAndWarm() async throws {
        let account = controller()
        await account.agentConnections.setForeground(false)
        let context = AppContext(account: account, variant: .production, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        CloudScreens.account = nil
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let url = try XCUnwrapURL(PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 3, count: 32)))
        func steps() -> [PhonePairingViewController] {
            var found: [PhonePairingViewController] = []
            var top = window.rootViewController
            while let next = top?.presentedViewController {
                if !next.isBeingDismissed, let step = (next as? CloudNavigationController)?.topViewController as? PhonePairingViewController { found.append(step) }
                top = next
            }
            return found
        }
        coordinator.start()
        XCTAssertTrue(coordinator.open(url))
        let cold = try await until { steps().count == 1 }
        XCTAssertTrue(cold)
        let first = try XCTUnwrap(steps().first)
        XCTAssertEqual(first.titleLabel.string, "Confirm on your computer")
        // Warm, with the first still up: the new code's step in its place.
        XCTAssertTrue(coordinator.open(url))
        let warm = try await until { steps().count == 1 && steps().first !== first }
        XCTAssertTrue(warm)
        XCTAssertEqual(steps().first?.titleLabel.string, "Confirm on your computer")
        withExtendedLifetime(coordinator) {}
    }

    func testASignedOutCloudServerSignsInAgain() async throws {
        let controller = controller()
        await controller.agentConnections.setForeground(false)
        let origin = HappyCloud.server(named: "entry-test")
        let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r1", clientId: "happy"), userId: "u1")
        let server = try await controller.agentConnections.addServer(try AgentOrigin(origin), signIn: record,
                                                                     access: OAuthAccess(token: "a1", expiresAt: nil), name: "entry-test")
        addTeardownBlock { @MainActor in
            controller.cancelAddingAccount()
            Session.forget(server.id)
            try? await controller.agentConnections.remove(server.id)
        }
        let context = AppContext(account: controller, variant: .production, version: "test")
        let home = AgentHomeViewController(context: context, id: server.id)
        let navigation = UINavigationController(rootViewController: home)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        window.layoutIfNeeded()

        let credential = try XCTUnwrap(controller.agentConnections.credential(for: server.id))
        await controller.agentConnections.authorization(credential, for: server.id).signInRequired()
        let signedOut = try await until { home.showsSignedOut }
        XCTAssertTrue(signedOut, "home still shows the server")
        let view = try XCTUnwrap(home.view.subviews.compactMap { $0 as? ServerSignedOutView }.first)

        view.button.sendActions(for: .primaryActionTriggered)
        let opened = try await until { home.presentedViewController is CloudNavigationController }
        XCTAssertTrue(opened, "Sign In did nothing: \(String(describing: home.presentedViewController))")
        let flow = try XCTUnwrap(home.presentedViewController as? CloudNavigationController)
        XCTAssertTrue(flow.viewControllers.first is CloudWelcomeViewController, "signed out: the sign-in its servers follow, not \(flow.viewControllers)")
    }

    func testAnInviteLinkThatReachesTheAppOpens() async throws {
        let account = controller()
        await account.agentConnections.setForeground(false)
        await account.restore()
        try await account.signIn(Credentials(token: "t", secret: Data(repeating: 5, count: 32)))
        addTeardownBlock { @MainActor in account.cancelAddingAccount() }
        let context = AppContext(account: account, variant: .production, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let home = try await until { window.rootViewController != nil && Self.top(of: window) is LegacyHomeViewController }
        XCTAssertTrue(home, "the window never showed home")
        try await Task.sleep(for: .milliseconds(600))

        // Both forms of the link, in the App Store app: each opens on the invite itself, shown before any sign-in,
        // and a newer one takes the place of the one on screen.
        func shown() -> CloudInviteViewController? {
            let flow = window.rootViewController?.presentedViewController as? CloudNavigationController
            return flow.flatMap { $0.isBeingDismissed ? nil : $0.viewControllers.first as? CloudInviteViewController }
        }
        let token = "q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR"
        let universal = try XCUnwrapURL("https://\(HappyCloud.web)/join#\(token)")
        XCTAssertTrue(coordinator.open(universal), "the invite was refused")
        let opened = try await until { shown()?.viewIfLoaded?.window != nil }
        XCTAssertTrue(opened, "the invite opened nothing")
        let first = try XCTUnwrap(shown())
        let asked = try await until { first.phase != .loading }
        XCTAssertTrue(asked, "the invite never asked what it offers")
        guard case .failed(let words) = first.phase else { return XCTFail("shown at once, signed out, from the API (out of reach here): \(first.phase)") }
        XCTAssertTrue(ConnectivityProblem.allCases.map(Strings.Connectivity.message).contains(words), "the network blamed, never the server: \(words)")
        XCTAssertNil(CloudScreens.account)
        XCTAssertNil(CloudScreens.pendingJoin, "opening a link joins nothing and keeps nothing to join later")

        // The web page's Open in Happy; here without a token that could be
        // one, so it is refused with nothing asked.
        let scheme = try XCUnwrapURL("happy://cloud/join#short")
        XCTAssertTrue(coordinator.open(scheme), "happy://cloud/join isn't the app's")
        let replaced = try await until { shown().map { $0 !== first && $0.viewIfLoaded?.window != nil } ?? false }
        XCTAssertTrue(replaced, "the second link didn't take the first's place")
        XCTAssertEqual(shown()?.phase, .refused(CloudInviteRefusal(.invalid)))
        XCTAssertEqual(shown()?.titleLabel.string, "Invalid invitation")
        XCTAssertEqual(shown()?.primary.title, Strings.CloudConnect.inviteClose)

        // One met inside the app (a link in a message opens through its
        // screen's `openBrowser`): the same invite screen, by the same
        // way, and no browser anywhere.
        window.rootViewController?.presentedViewController?.dismiss(animated: false)
        account.cancelAddingAccount()
        let screen = try XCTUnwrap(Self.top(of: window))
        let closed = try await until { shown() == nil && screen.viewIfLoaded?.window != nil }
        XCTAssertTrue(closed, "the flow never closed")
        let inside = try XCUnwrapURL("https://\(HappyCloud.web)/join?utm_source=chat#\(token)")
        screen.openBrowser(inside)
        let third = try await until { shown()?.viewIfLoaded?.window != nil }
        XCTAssertTrue(third, "a link tapped inside the app opened no invite")
        XCTAssertNotEqual(shown()?.phase, .refused(CloudInviteRefusal(.invalid)), "its token was read, the query beside it ignored")
        XCTAssertFalse(screen.navigationController?.viewControllers.contains { $0 is BrowserViewController } ?? true, "no browser was pushed for it")
        XCTAssertNil(CloudScreens.pendingJoin)

        // A server's join page is also an invite. Its other pages aren't.
        let serverJoin = try XCUnwrapURL("https://acme.\(HappyCloud.web)/join#\(token)")
        XCTAssertTrue(coordinator.open(serverJoin))
        for other in ["https://\(HappyCloud.web)/", "https://acme.\(HappyCloud.web)/#\(token)"] {
            XCTAssertFalse(coordinator.open(try XCUnwrapURL(other)), other)
        }
        withExtendedLifetime(coordinator) {}
    }

    /// `happy://cloud/servers`, what the web's join page opens after
    /// someone joins in a phone's browser: Connect, as the account menu's
    /// Add opens it. Signed in, it has the account's servers, asked for
    /// then, so the one just joined is among them.
    func testTheServersLinkOpensTheAccountsServers() async throws {
        let account = controller()
        await account.agentConnections.setForeground(false)
        await account.restore()
        try await account.signIn(Credentials(token: "t", secret: Data(repeating: 7, count: 32)))
        addTeardownBlock { @MainActor in account.cancelAddingAccount() }
        let context = AppContext(account: account, variant: .production, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let home = try await until { window.rootViewController != nil && Self.top(of: window) is LegacyHomeViewController }
        XCTAssertTrue(home, "the window never showed home")
        try await Task.sleep(for: .milliseconds(600))
        func first() -> UIViewController? {
            let flow = window.rootViewController?.presentedViewController as? CloudNavigationController
            return flow.flatMap { $0.isBeingDismissed ? nil : $0.viewControllers.first }
        }

        // Signed out: the sign-in, then the servers.
        XCTAssertTrue(coordinator.open(try XCUnwrapURL("happy://cloud/servers")), "happy://cloud/servers isn't the app's")
        let welcomed = try await until { first()?.viewIfLoaded?.window != nil }
        XCTAssertTrue(welcomed, "the link opened nothing")
        let welcome = try XCTUnwrap(first() as? CloudWelcomeViewController, "\(String(describing: first()))")
        XCTAssertEqual(welcome.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        let listing = Listing()
        await welcome.signIn(with: .github) { CloudAccount.preview(token: "account", refreshToken: "r1", http: listing) }
        let entry = try XCTUnwrap(account.cloudDirectory?.entries.first)
        addTeardownBlock { @MainActor in try? await account.signOutCloud(entry) }
        let came = try await until { (first() as? ServersViewController)?.sections.first?.rows.count == 1 }
        XCTAssertTrue(came, "signed in, the servers take the sign-in's place")
        let signedInto = try XCTUnwrap(first())
        XCTAssertEqual(signedInto.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        let before = await listing.asked
        XCTAssertTrue(coordinator.open(try XCUnwrapURL("HAPPY://Cloud/servers?from=join#joined")))
        let listed = try await until { first().map { $0 !== signedInto && $0.viewIfLoaded?.window != nil } ?? false }
        XCTAssertTrue(listed, "the second link didn't take the first's place")
        let servers = try XCTUnwrap(first() as? ServersViewController, "\(String(describing: first()))")
        XCTAssertEqual(servers.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        var asked = before
        for _ in 0..<250 where asked == before {
            try await Task.sleep(for: .milliseconds(20))
            asked = await listing.asked
        }
        XCTAssertEqual(asked, before + 1, "the list is asked for as the link opens")
        XCTAssertNotNil(account.cloudDirectory?.entries.first?.session, "opening it signs nobody out")
        XCTAssertNil(CloudScreens.pendingJoin)

        // Again (another server joined in the browser): asked again.
        XCTAssertTrue(coordinator.open(try XCUnwrapURL("happy://cloud/servers")))
        let again = try await until { first().map { $0 !== servers && $0 is ServersViewController && $0.viewIfLoaded?.window != nil } ?? false }
        XCTAssertTrue(again, "a newer link didn't open a fresh list")
        for _ in 0..<250 where asked < before + 2 {
            try await Task.sleep(for: .milliseconds(20))
            asked = await listing.asked
        }
        XCTAssertEqual(asked, before + 2, "freshly loaded each time")

        // Other happy://cloud links aren't it.
        for other in ["happy://cloud/servers/", "happy://cloud/", "https://\(HappyCloud.web)/servers"] {
            XCTAssertNil(CloudLink(other), other)
        }
        withExtendedLifetime(coordinator) {}
    }

    /// Show My Servers on a refused invite that is the sheet's first
    /// screen: the list takes its place with the sheet's Close, so the
    /// person is never left on a first screen with no Back and no Close.
    func testShowMyServersFromTheSheetsFirstScreenKeepsItsClose() async throws {
        let account = controller()
        await account.agentConnections.setForeground(false)
        addTeardownBlock { @MainActor in account.cancelAddingAccount() }
        let context = AppContext(account: account, variant: .production, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        // A home with no navigation of its own: the flow is a sheet over it.
        let home = UIViewController()
        let window = hostedKeyWindow(in: scene, root: home)
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        window.layoutIfNeeded()
        let entry = try await XCTUnwrap(account.cloudDirectory).keep(CloudAccount.preview(token: "account", refreshToken: "r1", http: Listing()))
        addTeardownBlock { @MainActor in try? await account.signOutCloud(entry) }

        // A link without a token: refused at once, signed in.
        AccountAdding.connectToCloud(context: context, from: home, invite: .invalid)
        let flow = try XCTUnwrap(home.presentedViewController as? CloudNavigationController, "the flow is a sheet")
        let screen = try XCTUnwrap(flow.viewControllers.first as? CloudInviteViewController)
        XCTAssertEqual(flow.viewControllers.count, 1, "the invite is the sheet's first screen")
        XCTAssertEqual(screen.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        let up = try await until { screen.viewIfLoaded?.window != nil && !flow.isBeingPresented && flow.transitionCoordinator == nil }
        XCTAssertTrue(up, "the invite never came up")
        XCTAssertEqual(screen.titleLabel.string, "Invalid invitation")
        XCTAssertEqual(screen.primary.title, Strings.CloudConnect.inviteShowServers)

        screen.primary.tapped()
        let listed = try await until { flow.topViewController is ServersViewController && flow.transitionCoordinator == nil }
        XCTAssertTrue(listed, "Show My Servers showed no list: \(flow.viewControllers)")
        let list = try XCTUnwrap(flow.topViewController as? ServersViewController)
        XCTAssertEqual(flow.viewControllers.count, 1, "in the invite's place: no Back to an invite that is over")
        let close = try XCTUnwrap(list.navigationItem.leftBarButtonItem, "the list is a first screen with no way out")
        XCTAssertEqual(close.accessibilityIdentifier, "cloud-close")
        let shown = try await until { list.viewIfLoaded?.window != nil }
        XCTAssertTrue(shown)
        XCTAssertTrue(flow.navigationBar.topItem === list.navigationItem)

        // And it closes the flow.
        let action = try XCTUnwrap(close.primaryAction)
        action.performWithSender(close, target: nil)
        let gone = try await until { home.presentedViewController == nil }
        XCTAssertTrue(gone, "Close left the flow up")
    }

    func testTheAccountMenuIsTheAccountsAndOneAdd() async throws {
        let account = controller()
        await account.agentConnections.setForeground(false)
        try await account.signIn(Credentials(token: "t", secret: Data(repeating: 6, count: 32)))
        let context = AppContext(account: account, variant: .production, version: "test")
        let switcher = AccountSwitcher(context: context, controller: UIViewController())
        func ways() -> [UIMenuElement] { (switcher.menuElements().last as? UIMenu)?.children ?? [] }

        // One Add, which opens Connect; nothing of Happy Cloud's own,
        // signed in to it or not.
        for live in [false, true] {
            CloudScreens.account = live ? CloudAccount.preview(token: "account", http: NoNetwork()) : nil
            let add = try XCTUnwrap(ways().first as? UIAction)
            XCTAssertEqual(ways().count, 1, "the menu adds more than Add")
            XCTAssertEqual(add.accessibilityIdentifier, "account-add")
            XCTAssertEqual(add.title, Strings.AccountSwitcher.add)
        }
        CloudScreens.account = nil
    }

    private func XCUnwrapURL(_ text: String) throws -> URL { try XCTUnwrap(URL(string: text), text) }

    private static func top(of window: UIWindow) -> UIViewController? {
        var queue = [window.rootViewController].compactMap { $0 }
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if let navigation = next as? UINavigationController { return navigation.viewControllers.first }
            queue += next.children
        }
        return nil
    }
}
#endif
