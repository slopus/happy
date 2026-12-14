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

/// Setup desktop app, a Happy Cloud server's last offer once its walk is done
/// on the phone: over home while it stands, answered by Skip for now or by
/// Happy Desktop's sign-in approved here, and never offered again. Connect
/// your AI hands nothing to the computer.
@MainActor
final class HostedSetupDesktopTests: XCTestCase {
    private static func gate(_ id: String) -> String {
        #"{"id":"\#(id)","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}"#
    }
    /// Connect your AI still open: unfinished, though nothing blocks.
    private static let unfinished = #"{"finished":false,"completed":true,"blocking":[],"gates":[\#(gate("inference"))]}"#
    private static let finished = #"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#

    /// The kept onboarding is per server and outlives a test: each starts with none.
    private static let cacheKey = "happy.onboarding.cache.v1"

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
        UserDefaults.standard.removeObject(forKey: Self.cacheKey)
        addTeardownBlock { UserDefaults.standard.removeObject(forKey: Self.cacheKey) }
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

    /// Setup desktop app, standing over home: Happy Cloud's instructions.
    private func setupDesktop(over app: App) -> InstallDesktopViewController? {
        (walk(over: app)?.viewControllers.first as? InstallDesktopViewController).flatMap { $0.kind == .cloud ? $0 : nil }
    }

    private func offered(_ id: String) {
        SetupDesktopOffer.shared.offer(id)
        addTeardownBlock { SetupDesktopOffer.shared.complete(id) }
    }

    func testConnectYourAIOffersNoHandOff() async throws {
        let app = try await launch(Server(Self.unfinished))
        let acme = try await signedIn(to: "acme", app)
        offered(acme)
        let step = try await onConnectYourAI(app, acme)
        XCTAssertNil(step.tertiary, "no Set up AI on your computer")
        XCTAssertEqual(step.secondary?.title, "Skip for now")
        XCTAssertNil(setupDesktop(over: app), "Setup desktop app waits for the walk to be done")
    }

    /// The phone kept this server finished (another member's walk, or one
    /// before a new step), but the server says Connect your AI is open:
    /// Setup desktop app waits for the server's own answer, and is never
    /// glimpsed before the step.
    func testAKeptFinishedWalkOffersNothingBeforeTheServerAnswers() async throws {
        let app = try await launch(Server(Self.unfinished))
        let acme = try await signedIn(to: "acme", app)
        OnboardingCache.keep(Data(Self.finished.utf8), for: HappyCloud.server(named: "acme"))
        offered(acme)
        try await app.account.switchAccount(to: acme)
        let deadline = ContinuousClock.now + .seconds(8)
        while inference(over: app) == nil, ContinuousClock.now < deadline {
            XCTAssertNil(walk(over: app)?.viewControllers.first { ($0 as? InstallDesktopViewController)?.kind == .cloud }, "Setup desktop app before Connect your AI")
            try await Task.sleep(for: .milliseconds(5))
        }
        XCTAssertNotNil(inference(over: app), "Connect your AI")
        XCTAssertEqual(walk(over: app)?.viewControllers.count, 1)
        XCTAssertTrue(SetupDesktopOffer.shared.isPending(acme))
    }

    func testSetupDesktopComesLastAndSkipOpensTheServerForGood() async throws {
        let server = Server(Self.finished)
        let app = try await launch(server)
        let acme = try await signedIn(to: "acme", app)
        offered(acme)
        try await app.account.switchAccount(to: acme)
        try await until("Setup desktop app") { self.setupDesktop(over: app) != nil }
        let step = try XCTUnwrap(setupDesktop(over: app))
        step.view.layoutIfNeeded()
        XCTAssertEqual(step.titleLabel.string, "Setup desktop app")
        XCTAssertEqual(walk(over: app)?.viewControllers.count, 1, "nothing before it to go back to")
        XCTAssertTrue(step.navigationItem.hidesBackButton)
        XCTAssertEqual(step.preview.accessibilityIdentifier, "desktop-preview-cloud")
        XCTAssertFalse(step.skip.isHidden)
        XCTAssertEqual(step.skip.title, "Skip for now")
        let layout = try XCTUnwrap(step.layout)
        XCTAssertGreaterThan(layout.secondary.minY, layout.button.maxY, "Skip for now under Scan QR code")
        XCTAssertTrue(SetupDesktopOffer.shared.isPending(acme), "looking at the instructions answers nothing")

        step.skip.tapped()
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertFalse(SetupDesktopOffer.shared.isPending(acme))
        try await reads(acme, app)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertNil(home(app)?.presentedViewController, "never offered again")
    }

    func testAnApprovedDesktopSignInAnswersIt() async throws {
        let app = try await launch(Server(Self.finished))
        let acme = try await signedIn(to: "acme", app)
        offered(acme)
        try await app.account.switchAccount(to: acme)
        try await until("Setup desktop app") { self.setupDesktop(over: app) != nil }
        SetupDesktopOffer.shared.answer(acme)
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
    }

    func testAServerNotOfferedOpensOnHome() async throws {
        let app = try await launch(Server(Self.finished))
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("home") { self.home(app) != nil }
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertNil(setupDesktop(over: app))
    }
}
#endif
