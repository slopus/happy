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

/// Onboarding has no way out (Steve, 2026-12-14): no ✕ and no Back, only
/// ⋯ with Get help. A required Connect your AI holds the person until a
/// provider is connected; an optional one's single action is a ghost
/// Skip. Another server, then this one again: the step, never a finished
/// onboarding.
@MainActor
final class HostedOnboardingExitTests: XCTestCase {
    /// Connect your AI, required and open: it blocks.
    private static let blocked = #"{"finished":false,"completed":false,"blocking":["inference"],"gates":[{"id":"inference","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{}}]}"#
    /// Connect your AI, optional and open.
    private static let optional = #"{"finished":false,"completed":true,"blocking":[],"gates":[{"id":"inference","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}]}"#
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

    func testARequiredStepHasNoWayOutAndComesBack() async throws {
        let acme = Server(Self.blocked)
        let app = try await launch(acme: acme, globex: Server(Self.finished))
        let globexID = try await signedIn(to: "globex", app)
        let acmeID = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acmeID)
        // The server's word, not a walk cached by an earlier test.
        try await until("Connect your AI, required") { self.inference(over: app)?.primary.title == "Continue" }
        let step = try XCTUnwrap(inference(over: app))
        step.view.layoutIfNeeded()
        let bar = step.navigationItem
        XCTAssertNil(bar.leftBarButtonItem, "no Back between steps")
        XCTAssertTrue(bar.hidesBackButton)
        XCTAssertEqual(bar.rightBarButtonItem?.accessibilityIdentifier, "cloud-step-more", "only ⋯ with Get help, no ✕")
        XCTAssertNil(step.secondary, "no Skip")
        XCTAssertNil(step.tertiary, "no Set up AI on your computer")
        XCTAssertEqual(step.primary.title, "Continue", "a required step can't be skipped")
        XCTAssertFalse(step.primary.isEnabled, "until a provider is connected")

        // Another server, then this one again: the step, not a finished onboarding.
        try await app.account.switchAccount(to: globexID)
        try await until("globex's home") { self.bare(globexID, app) }
        try await app.account.switchAccount(to: acmeID)
        try await until("Connect your AI, opened again") { self.inference(over: app) != nil }
        let writes = await acme.writes
        XCTAssertFalse(writes.contains { $0.contains("/v0/onboarding/complete") }, "\(writes)")
    }

    func testAnOptionalStepOffersSkipInTheBar() async throws {
        let acme = Server(Self.optional)
        let app = try await launch(acme: acme, globex: Server(Self.finished))
        let acmeID = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acmeID)
        try await until("Connect your AI, optional") { self.inference(over: app)?.navigationItem.rightBarButtonItem?.title == "Skip" }
        let step = try XCTUnwrap(inference(over: app))
        step.view.layoutIfNeeded()
        let skip = try XCTUnwrap(step.navigationItem.rightBarButtonItem)
        XCTAssertEqual(skip.accessibilityIdentifier, "onboarding-secondary", "Skip in ⋯'s place")
        XCTAssertTrue(skip.isEnabled)
        XCTAssertNil(step.secondary?.superview, "not under Continue")
        XCTAssertEqual(step.primary.title, "Continue")
        XCTAssertFalse(step.primary.isEnabled, "until a provider is connected")
        XCTAssertNil(step.tertiary)
    }
}
#endif
