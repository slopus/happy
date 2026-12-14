#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// Happy Cloud's token endpoint, as a phone renews its access. Nothing else answers.
private final class Tokens: HTTPTransport, @unchecked Sendable {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        guard "\(request.method) \(request.url.path)" == "POST /token" else { throw URLError(.notConnectedToInternet) }
        let name = String(decoding: request.body ?? Data(), as: UTF8.self).contains("globex") ? "globex" : "acme"
        return HTTPResponse(status: 200, body: Data(#"{"token_type":"Bearer","access_token":"\#(Self.token(for: name))","expires_in":3600}"#.utf8))
    }

    static func token(for name: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: name) + "/", "sub": "alex"]) + ".c2ln"
    }
}

/// A Happy Cloud server answering `GET /v0/onboarding` with `onboarding`.
private actor Server: AgentTransport {
    let onboarding: String
    var asked: [String] = []

    init(_ onboarding: String) { self.onboarding = onboarding }
    var writes: [String] { asked.filter { !$0.hasPrefix("GET ") } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true}"#.utf8))
        case "/v0/onboarding": return HTTP1Response(status: 200, body: Data(onboarding.utf8))
        default: return HTTP1Response(status: 200, body: Data("{}".utf8))
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// Onboarding's ✕ closes the walk onto the server's home, even on a
/// required Connect your AI: never the first screen, never another
/// server. There is no Back between steps. Opened again, or the app back
/// in front, a step that still blocks shows again, never a finished
/// onboarding.
@MainActor
final class HostedOnboardingExitTests: XCTestCase {
    /// Connect your AI, required and open: it blocks.
    private static let blocked = #"{"finished":false,"completed":false,"blocking":["inference"],"gates":[{"id":"inference","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{}}]}"#
    private static let finished = #"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    private struct App {
        let account: AccountController
        let context: AppContext
        let navigation: UINavigationController
        let window: UIWindow
        let coordinator: AppCoordinator
        @MainActor var connections: AgentConnections { account.agentConnections }
    }

    private func until(_ what: String, _ seconds: Double = 8, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)", file: file, line: line)
        throw CancellationError()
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

    private func launch(acme: Server, globex: Server) async throws -> App {
        let network = Tokens()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            agentTransport: { String(describing: $0).contains("globex") ? globex : acme },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: network, connector: NoSockets())
        account.agentConnections.tokens = OAuthTokenClient(http: network)
        await account.agentConnections.setForeground(false)
        await account.restore()
        let context = AppContext(account: account, variant: .preview, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            for connection in account.agentConnections.accounts { Session.forget(connection.id) }
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let navigation = try XCTUnwrap(stack(in: window))
        try await until("a root") { !navigation.viewControllers.isEmpty }
        try await Task.sleep(for: .milliseconds(400))
        return App(account: account, context: context, navigation: navigation, window: window, coordinator: coordinator)
    }

    @discardableResult
    private func signedIn(to name: String, _ app: App) async throws -> String {
        let server = HappyCloud.server(named: name)
        let method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        let account = try await app.connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                           access: .init(token: Tokens.token(for: name), expiresAt: .distantFuture), name: name.capitalized)
        return account.id
    }

    private func home(_ app: App) -> AgentHomeViewController? { app.navigation.viewControllers.first as? AgentHomeViewController }

    private func walk(over app: App) -> OnboardingNavigationController? {
        guard let flow = home(app)?.presentedViewController as? OnboardingNavigationController, !flow.isBeingDismissed, !flow.isBeingPresented else { return nil }
        return flow
    }

    private func inference(over app: App) -> OnboardingInferenceViewController? {
        walk(over: app)?.viewControllers.last as? OnboardingInferenceViewController
    }

    /// `id`'s home, with nothing over it.
    private func bare(_ id: String, _ app: App) -> Bool {
        guard let home = home(app), home.presentedViewController == nil else { return false }
        return app.connections.activeID == id && app.account.showsAgentConnections
    }

    func testExitOnARequiredStepStaysOnTheServerAndItsStepComesBack() async throws {
        let acme = Server(Self.blocked)
        let app = try await launch(acme: acme, globex: Server(Self.finished))
        let globexID = try await signedIn(to: "globex", app)
        let acmeID = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acmeID)
        try await until("Connect your AI") { self.inference(over: app) != nil }
        let step = try XCTUnwrap(inference(over: app))
        step.view.layoutIfNeeded()
        let bar = step.navigationItem
        XCTAssertNil(bar.leftBarButtonItem, "no Back between steps")
        XCTAssertTrue(bar.hidesBackButton)
        XCTAssertEqual(step.secondary?.isHidden ?? true, true, "a required step offers no Skip for now")
        let more = try XCTUnwrap(bar.rightBarButtonItem)
        XCTAssertEqual(more.accessibilityIdentifier, "onboarding-more")
        let exit = try XCTUnwrap(more.menu?.children.first as? UIAction)
        XCTAssertEqual(exit.title, "Save and exit")

        // ⋯ › Save and exit: this server's home, not the first screen or another server.
        exit.performWithSender(nil, target: nil)
        try await until("acme's home, nothing over it") { self.bare(acmeID, app) }
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(bare(acmeID, app), "the step stays put away while the server stays open")
        let writes = await acme.writes
        XCTAssertFalse(writes.contains { $0.contains("/v0/onboarding/complete") }, "\(writes)")

        // Back in front: the step that blocks is back.
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await until("Connect your AI, with the app back") { self.inference(over: app) != nil }
        (inference(over: app)?.navigationItem.rightBarButtonItem?.menu?.children.first as? UIAction)?.performWithSender(nil, target: nil)
        try await until("acme's home again") { self.bare(acmeID, app) }

        // Another server, then this one again: the step, not a finished onboarding.
        try await app.account.switchAccount(to: globexID)
        try await until("globex's home") { self.bare(globexID, app) }
        try await app.account.switchAccount(to: acmeID)
        try await until("Connect your AI, opened again") { self.inference(over: app) != nil }
        let again = await acme.writes
        XCTAssertFalse(again.contains { $0.contains("/v0/onboarding/complete") }, "\(again)")
    }
}
#endif
