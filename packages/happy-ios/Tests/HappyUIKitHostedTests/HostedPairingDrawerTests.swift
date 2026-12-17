#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        throw URLError(.notConnectedToInternet)
    }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection {
        throw URLError(.notConnectedToInternet)
    }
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

/// Pairing a computer (Pair my computer, its code scanned, the emoji
/// matched) ends on the computer's home, and the drawer opens there: from
/// ☰ and from the edge, as on any home. In the app's own window, through
/// the coordinator, from the first screen and from Connect over a home.
/// A direct XCTestCase, so CI's shards (`hosted-test-shard.py`) find it.
@MainActor
final class HostedPairingDrawerTests: XCTestCase {
    private func wait(_ what: String, timeout: Duration = .seconds(10), _ done: () -> Bool) async throws {
        let deadline = ContinuousClock.now + timeout
        while !done() {
            guard ContinuousClock.now < deadline else {
                XCTFail("timed out waiting for \(what)")
                throw CancellationError()
            }
            try await Task.sleep(for: .milliseconds(30))
        }
    }

    private func stack(in window: UIWindow) -> UINavigationController? {
        var queue = [window.rootViewController].compactMap { $0 }
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if let navigation = next as? UINavigationController { return navigation }
            queue += next.children
        }
        return nil
    }

    private func credentials(_ address: String) throws -> AgentConnectionCredentials {
        try JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"\#(address)","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8))
    }

    /// A computer's code, as Happy Desktop's Mobile access shows it, for a
    /// computer that never answers: the pairing screen waits, as it does
    /// while the person compares the emoji.
    private func pairingCode() throws -> String {
        let bundle: [String: Any] = [
            "v": 1, "a": "127.0.0.1", "p": 1, "n": "Mac Studio",
            "t": CanonicalBase64URL.encode(Data(repeating: 7, count: 32)),
            "e": (Date().timeIntervalSince1970 + 86_400) * 1000,
        ]
        return PairingLink.prefix + CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
    }

    private func app(existing: Bool) async throws -> (AccountController, AppContext, UINavigationController, UIWindow, AppCoordinator) {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "an iPad keeps its sidebar")
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            agentTransport: { _ in Unreachable() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: NoSockets())
        await account.agentConnections.setForeground(false)
        await account.restore()
        if existing {
            try await account.addAgentConnection(credentials("pairing-drawer-old"), name: "Laptop")
        }
        let context = AppContext(account: account, variant: .preview, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
            for id in account.agentConnections.accounts.map(\.id) {
                Session.forget(id)
                try? await account.agentConnections.remove(id)
            }
        }
        let navigation = try XCTUnwrap(stack(in: window))
        try await wait("the first screen") {
            existing ? navigation.viewControllers.first is AgentHomeViewController : navigation.viewControllers.first is StartViewController
        }
        try await wait("settled") { navigation.transitionCoordinator == nil }
        try await Task.sleep(for: .milliseconds(600))
        return (account, context, navigation, window, coordinator)
    }

    /// Pair my computer's screen, then the pairing screen its code opens,
    /// pushed on `navigation`; the computer's account added as the emoji
    /// match does; then its home, settled.
    private func pair(on navigation: UINavigationController, account: AccountController, context: AppContext, window: UIWindow) async throws -> AgentHomeViewController {
        let install = InstallDesktopViewController(context: context)
        navigation.pushViewController(install, animated: true)
        try await wait("Pair my computer") { navigation.transitionCoordinator == nil && navigation.topViewController === install }
        XCTAssertTrue(PairingFlow.openIfAgentPairing(try pairingCode(), context: context, on: install, start: .scan))
        try await wait("the pairing screen") { navigation.transitionCoordinator == nil && navigation.topViewController is AgentPairingViewController }
        try await Task.sleep(for: .milliseconds(300))

        let phone = try XCTUnwrap(stack(in: window))
        let before = phone.viewControllers.first
        try await account.addAgentConnection(credentials("pairing-drawer-new"), name: "Mac Studio")
        let deadline = ContinuousClock.now + .seconds(10)
        func arrived() -> Bool {
            phone.viewControllers.count == 1 && phone.transitionCoordinator == nil
                && phone.viewControllers.first is AgentHomeViewController && phone.viewControllers.first !== before
                && window.rootViewController?.presentedViewController == nil
        }
        while !arrived(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(30)) }
        guard arrived() else {
            XCTFail("never the computer's home: \(phone.viewControllers), presented \(String(describing: window.rootViewController?.presentedViewController))")
            throw CancellationError()
        }
        try await Task.sleep(for: .milliseconds(800))
        return try XCTUnwrap(phone.viewControllers.first as? AgentHomeViewController)
    }

    private func checkDrawer(home: AgentHomeViewController) throws {
        let navigation = try XCTUnwrap(home.navigationController)
        let drawer = try XCTUnwrap(PhoneDrawer.of(navigation), "no drawer on the paired computer's home")
        XCTAssertTrue(drawer.home === home, "the drawer serves another home")
        XCTAssertNil(navigation.presentedViewController, "still presented: \(String(describing: navigation.presentedViewController))")
        XCTAssertTrue(drawer.canOpen, "the drawer can't open over the paired computer's home")
        // ☰, as a tap sends it.
        let menu = try XCTUnwrap(home.navigationItem.leftBarButtonItems?.first)
        XCTAssertEqual(menu.accessibilityIdentifier, "drawer-menu")
        menu.primaryAction?.performWithSender(nil, target: nil)
        XCTAssertTrue(drawer.isOut, "☰ didn't open the drawer")
        drawer.close(animated: false)
        XCTAssertFalse(drawer.isOut)
    }

    /// From the first screen: Pair my computer, the code, the emoji.
    func testPairingFromTheFirstScreenEndsOnAHomeWhoseDrawerOpens() async throws {
        let (account, context, navigation, window, coordinator) = try await app(existing: false)
        let home = try await pair(on: navigation, account: account, context: context, window: window)
        try checkDrawer(home: home)
        withExtendedLifetime(coordinator) {}
    }

    /// From Connect over a computer's home (the account menu's Add): the
    /// same, in Connect's own stack, full screen.
    func testPairingFromConnectEndsOnAHomeWhoseDrawerOpens() async throws {
        let (account, context, navigation, window, coordinator) = try await app(existing: true)
        let old = try XCTUnwrap(navigation.viewControllers.first)
        AccountAdding.connect(context: context, from: old)
        try await wait("Connect") { (window.rootViewController?.presentedViewController as? UINavigationController)?.transitionCoordinator == nil && window.rootViewController?.presentedViewController != nil }
        let connect = try XCTUnwrap(window.rootViewController?.presentedViewController as? UINavigationController)
        try await Task.sleep(for: .milliseconds(400))
        let home = try await pair(on: connect, account: account, context: context, window: window)
        XCTAssertFalse(home === old)
        try checkDrawer(home: home)
        withExtendedLifetime(coordinator) {}
    }
}
#endif
