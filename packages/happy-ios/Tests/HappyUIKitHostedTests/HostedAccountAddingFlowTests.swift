#if canImport(UIKit)
import Foundation
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A flow that added an account ends over the new account's home, with no
/// glimpse of the old one and no push forward (Steve, preview 103: "it
/// shows old account after authenticating and getting back to the home.
/// also it navigates forward"). Presented full screen, as Happy Cloud is,
/// the new home goes in under it first and the flow is then dismissed,
/// animated, over it. Pushed on the stack, it dissolves into the new home.
@MainActor
final class HostedAccountAddingFlowTests: XCTestCase {
    /// The window at the moment the new root went in.
    private struct Installed {
        var stack: [UIViewController]
        var presented: UIViewController?
        var presentedLeaving: Bool
        var transitioning: Bool
        /// The only transition under way is the flow leaving, if any.
        var onlyFlowLeaving: Bool
        var fades: Int
    }

    @MainActor
    private final class Roots {
        var installed: [Installed] = []
        nonisolated(unsafe) private var token: NSObjectProtocol?
        private weak var shell: ShellViewController?

        init(window: UIWindow, shell: ShellViewController) {
            self.shell = shell
            token = NotificationCenter.default.addObserver(forName: AppCoordinator.rootDidChange, object: window, queue: nil) { [weak self, weak window] _ in
                MainActor.assumeIsolated {
                    guard let self, let shell = self.shell else { return }
                    let layer = shell.crossfadeView.layer
                    let fades = (layer.animationKeys() ?? []).compactMap { layer.animation(forKey: $0) as? CATransition }.filter { $0.type == .fade }.count
                    let presented = window?.rootViewController?.presentedViewController
                    let coordinator = shell.stackTransition
                    let leaving = coordinator.map { $0.viewController(forKey: .from) === presented && presented != nil } ?? true
                    self.installed.append(Installed(stack: shell.stack, presented: presented, presentedLeaving: presented?.isBeingDismissed ?? false,
                                                    transitioning: coordinator != nil, onlyFlowLeaving: leaving, fades: fades))
                }
            }
        }

        deinit { if let token { NotificationCenter.default.removeObserver(token) } }
    }

    private var roots: Roots?

    private func until(_ seconds: Double = 5, _ condition: () -> Bool) async throws -> Bool {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        return condition()
    }

    /// Two Happy accounts, the second open, in a window the coordinator owns.
    private func app() async throws -> (AccountController, ShellViewController, UIWindow, first: AccountSummary.ID, AppContext, AppCoordinator) {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: NoSockets())
        await account.agentConnections.setForeground(false)
        await account.restore()
        try await account.signIn(Credentials(token: "first", secret: Data(repeating: 3, count: 32)))
        let first = try XCTUnwrap(account.session?.keys.anonID)
        try await account.signIn(Credentials(token: "second", secret: Data(repeating: 4, count: 32)))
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
        }
        let shell = try XCTUnwrap(window.rootViewController as? ShellViewController)
        let home = try await until { shell.stack.first is LegacyHomeViewController }
        XCTAssertTrue(home, "the window never showed home: \(shell.stack)")
        try await Task.sleep(for: .milliseconds(600))
        roots = Roots(window: window, shell: shell)
        return (account, shell, window, first, context, coordinator)
    }

    func testAPresentedFlowLeavesOverTheNewHome() async throws {
        let (account, shell, window, first, context, coordinator) = try await app()
        let old = try XCTUnwrap(shell.stack.first)
        let flow = CloudNavigationController(rootViewController: CloudWelcomeViewController(context: context))
        flow.modalPresentationStyle = .fullScreen
        old.present(flow, animated: false)
        XCTAssertTrue(window.rootViewController?.presentedViewController === flow)

        try await account.switchAccount(to: first)
        let replaced = try await until { shell.stack.first !== old }
        XCTAssertTrue(replaced, "home was never replaced: \(shell.stack)")
        XCTAssertEqual(account.session?.keys.anonID, first, "the account the flow added is the one open")

        let shown = try XCTUnwrap(roots?.installed.last, "the root never went in")
        XCTAssertEqual(shown.stack.count, 1, "\(shown.stack)")
        XCTAssertTrue(shown.stack.first is LegacyHomeViewController)
        XCTAssertFalse(shown.stack.first === old, "the old home was still under the flow")
        XCTAssertTrue(shown.presented === flow, "the flow went before the new home was in")
        XCTAssertTrue(shown.presentedLeaving, "the flow wasn't dismissed over the new home")
        XCTAssertTrue(shown.onlyFlowLeaving, "something besides the flow leaving was animating: the new home was pushed")
        XCTAssertEqual(shown.fades, 0, "the old home dissolved into the new one in view")
        let gone = try await until { window.rootViewController?.presentedViewController == nil }
        XCTAssertTrue(gone, "the flow stayed")
        XCTAssertEqual(shell.stack.count, 1)
        withExtendedLifetime(coordinator) {}
    }

    func testAPushedFlowDissolvesIntoTheNewHome() async throws {
        let (account, shell, _, first, context, coordinator) = try await app()
        let old = try XCTUnwrap(shell.stack.first)
        old.navigationController?.pushViewController(CloudWelcomeViewController(context: context), animated: false)
        XCTAssertEqual(shell.stack.count, 2)

        try await account.switchAccount(to: first)
        let replaced = try await until { shell.stack.first !== old && shell.stack.count == 1 }
        XCTAssertTrue(replaced, "the stack never became the new home: \(shell.stack)")
        XCTAssertEqual(account.session?.keys.anonID, first)
        let shown = try XCTUnwrap(roots?.installed.last)
        XCTAssertEqual(shown.stack.count, 1, "\(shown.stack)")
        XCTAssertTrue(shown.stack.first is LegacyHomeViewController)
        XCTAssertFalse(shown.transitioning, "the new home was pushed forward")
        XCTAssertGreaterThan(shown.fades, 0, "the flow didn't dissolve into the new home")
        withExtendedLifetime(coordinator) {}
    }
}
#endif
