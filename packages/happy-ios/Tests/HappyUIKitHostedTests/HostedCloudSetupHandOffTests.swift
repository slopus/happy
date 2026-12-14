#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// Happy Cloud's token endpoint, as a phone launched again renews its
/// access with the grant it kept. Nothing else answers.
private final class TokenNetwork: HTTPTransport, @unchecked Sendable {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        guard "\(request.method) \(request.url.path)" == "POST /token" else { throw URLError(.notConnectedToInternet) }
        let name = String(decoding: request.body ?? Data(), as: UTF8.self).contains("globex") ? "globex" : "acme"
        return HTTPResponse(status: 200, body: Data(#"{"token_type":"Bearer","access_token":"\#(Self.token(for: name))","expires_in":3600}"#.utf8))
    }

    /// An access token for the Happy Cloud server `name`, as its member.
    static func token(for name: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: name) + "/", "sub": "alex"]) + ".c2ln"
    }
}

/// A Happy Cloud server as a phone signed in to it reads it: ready, and
/// answering `GET /v0/onboarding` with `onboarding`. `held`, that answer
/// waits until it is let go; `down`, nothing answers.
private actor Server: AgentTransport {
    var onboarding: String
    var held = false
    var down = false
    var asked: [String] = []

    init(_ onboarding: String, held: Bool = false) { self.onboarding = onboarding; self.held = held }
    func say(_ onboarding: String) { self.onboarding = onboarding }
    func hold(_ held: Bool) { self.held = held }
    func go(down: Bool) { self.down = down }
    func requests(_ suffix: String) -> [String] { asked.filter { $0.hasSuffix(suffix) } }
    /// Everything but reads.
    var writes: [String] { asked.filter { !$0.hasPrefix("GET ") } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        if down { throw URLError(.cannotConnectToHost) }
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true}"#.utf8))
        case "/v0/onboarding":
            while held { try await Task.sleep(for: .milliseconds(20)) }
            return HTTP1Response(status: 200, body: Data(onboarding.utf8))
        default: return HTTP1Response(status: 200, body: Data("{}".utf8))
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// Connect your AI's Set up AI on your computer: the server's setup goes
/// to Happy on the computer. The phone holds on Continue setup on your
/// computer, saying where to finish it, and only reads the server: nothing
/// is completed or skipped from here. Finished there, the server opens by
/// itself; Continue on this phone brings its own steps back, and it is
/// never held again.
@MainActor
final class HostedCloudSetupHandOffTests: XCTestCase {
    private static func gate(_ id: String) -> String {
        #"{"id":"\#(id)","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}"#
    }
    /// Connect your AI still open: unfinished, though nothing blocks.
    private static let unfinished = #"{"finished":false,"completed":true,"blocking":[],"gates":[\#(gate("inference"))]}"#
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

    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("cloud-approval-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    /// The app at launch, with whatever `store` and `directory` kept.
    private func launch(_ server: Server, _ network: TokenNetwork = TokenNetwork(),
                        store: any AgentConnectionCredentialStore = InMemoryAgentConnectionCredentialStore(), directory: URL? = nil) async throws -> App {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: directory,
            agentConnectionCredentialStore: store, agentTransport: { _ in server },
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

    /// A Happy Cloud server this phone is signed in to, as its own sign-in
    /// leaves it; its connection's ID.
    @discardableResult
    private func signedIn(to name: String, _ app: App) async throws -> String {
        let server = HappyCloud.server(named: name)
        let method = HappyCloud.method(server: server)
        let token = TokenNetwork.token(for: name)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        let account = try await app.connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                           access: .init(token: token, expiresAt: .distantFuture), name: name.capitalized)
        XCTAssertNil(account.setup, "signing in marks nothing")
        return account.id
    }

    private func home(_ app: App) -> AgentHomeViewController? { app.navigation.viewControllers.first as? AgentHomeViewController }

    /// What stands over home once nothing is moving: onboarding's navigation.
    private func walk(over app: App) -> OnboardingNavigationController? {
        guard let flow = home(app)?.presentedViewController as? OnboardingNavigationController, !flow.isBeingDismissed, !flow.isBeingPresented else { return nil }
        return flow
    }

    /// Continue setup on your computer, standing over home.
    private func wait(over app: App) -> OnboardingNoticeViewController? {
        guard let screen = walk(over: app)?.viewControllers.last as? OnboardingNoticeViewController,
              screen.titleLabel.string == Strings.SetupWait.title else { return nil }
        return screen
    }

    private func mark(_ id: String, _ app: App) -> SetupWait? { app.connections.accounts.first { $0.id == id }?.setup }

    /// The server's own read of its onboarding, as an `onboarding.updated`
    /// event or a reconnect makes it (`Session.followCloud`).
    private func reads(_ id: String, _ app: App) async throws {
        try await XCTUnwrap(Session.session(for: id, context: app.context)).onboarding.read()
    }

    /// Connect your AI, standing over home.
    private func inference(over app: App) -> OnboardingInferenceViewController? {
        walk(over: app)?.viewControllers.last as? OnboardingInferenceViewController
    }

    /// Signed in on the phone: the server's own walk, on Connect your AI.
    private func onConnectYourAI(_ app: App, _ acme: String) async throws -> OnboardingInferenceViewController {
        try await app.account.switchAccount(to: acme)
        try await until("Connect your AI") { self.inference(over: app) != nil }
        let step = try XCTUnwrap(inference(over: app))
        step.view.layoutIfNeeded()
        return step
    }

    func testSetUpOnTheComputerWaitsThenOpensByItselfAndOnlyReads() async throws {
        let server = Server(Self.unfinished)
        let app = try await launch(server)
        let acme = try await signedIn(to: "acme", app)
        let step = try await onConnectYourAI(app, acme)
        XCTAssertEqual(step.tertiary?.title, "Set up AI on your computer")
        XCTAssertEqual(step.tertiary?.isHidden, false, "offered before anything is linked")
        XCTAssertEqual(step.secondary?.title, "Skip for now", "Skip for now stays")
        XCTAssertEqual(step.primary.title, "Continue")
        XCTAssertFalse(step.primary.isEnabled, "Continue as before: off until linked")
        let before = await server.writes

        step.tertiary?.tapped()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        XCTAssertEqual(mark(acme, app), .waiting)
        let wait = try XCTUnwrap(wait(over: app))
        wait.view.layoutIfNeeded()
        XCTAssertEqual(wait.bodyLabel.string, "Open Happy Cloud on your computer, sign in with the same account and choose @acme. Happy will open here when setup is complete.")
        XCTAssertTrue(wait.primary.isHidden)
        XCTAssertEqual(wait.secondary?.title, "Continue on this phone")

        // Read again while the answer is the same, it stays.
        try await reads(acme, app)
        XCTAssertNotNil(self.wait(over: app))
        // Setup finishes on the computer: the server, by itself.
        await server.say(Self.finished)
        try await reads(acme, app)
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertNil(mark(acme, app))
        try await Task.sleep(for: .milliseconds(400))
        let writes = await server.writes
        XCTAssertEqual(writes, before, "from the hand-off on, the phone only reads: nothing completed or skipped")
    }

    func testContinueOnThisPhoneBringsConnectYourAIBackAndIsKeptThroughARestart() async throws {
        let server = Server(Self.unfinished)
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let app = try await launch(server, store: store, directory: directory)
        let acme = try await signedIn(to: "acme", app)
        try await onConnectYourAI(app, acme).tertiary?.tapped()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        app.window.isHidden = true

        // Kept through a restart.
        let again = try await launch(server, store: store, directory: directory)
        XCTAssertEqual(mark(acme, again), .waiting)
        try await until("the wait, again") { self.wait(over: again) != nil }
        let held = await server.writes
        XCTAssertFalse(held.contains { $0.contains("onboarding") }, "\(held)")

        // The computer was left: Connect your AI here again, as it was.
        await self.wait(over: again)?.secondary?.action?()
        try await until("Connect your AI in the wait's place") { self.inference(over: again) != nil }
        XCTAssertNil(mark(acme, again))
        let flow = try XCTUnwrap(Session.session(for: acme, context: again.context)).onboarding
        XCTAssertFalse(flow.holds)
        XCTAssertEqual(inference(over: again)?.tertiary?.isHidden, false, "offered again")
    }
}

private extension UIView {
    func firstDescendant(where matches: (UIView) -> Bool) -> UIView? {
        if matches(self) { return self }
        for view in subviews { if let found = view.firstDescendant(where: matches) { return found } }
        return nil
    }
}
#endif
