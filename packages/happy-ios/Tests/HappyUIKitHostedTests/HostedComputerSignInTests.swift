#if canImport(UIKit)
import Foundation
import HappyCrypto
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A computer's request, as Happy Desktop makes it.
private struct Requester {
    let keys = try! SigningKeyPair(seed: Data(repeating: 7, count: 32))
    let document = Data(#"{"v":1,"encryptionKey":"\#(CanonicalBase64URL.encode(Data(repeating: 5, count: 32)))","name":"Alex’s MacBook","platform":"macos","appVersion":"2026.12.4"}"#.utf8)
    var text: String { SignInRequestLink.prefix + CanonicalBase64URL.encode(keys.publicKey) }
    var id: String { CanonicalBase64URL.encode(Hashing.sha256(keys.publicKey)) }
    var emoji: [String] { ComputerSignIn.emoji(publicKey: keys.publicKey, document: document) }
    var claimed: String {
        let signature = try! keys.sign(Data("happy-sign-in-request:v1\n".utf8) + document)
        return #"{"id":"\#(id)","publicKey":"\#(CanonicalBase64URL.encode(keys.publicKey))","document":"\#(CanonicalBase64URL.encode(document))","signature":"\#(CanonicalBase64URL.encode(signature))","expiresAt":4102444800000}"#
    }
}

/// Happy Cloud's token endpoint, the relay and the cluster's device
/// grants, as the contract says they answer. Every request is kept.
private final class CloudNetwork: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [HTTPRequest] = []
    var grant: (Int, String) = (200, #"{"sealed":"c2VhbGVk","expiresAt":4102444800000}"#)
    let requester = Requester()
    var requests: [HTTPRequest] { lock.withLock { _requests } }
    /// The sign-in's own requests, in order.
    func paths() -> [String] { requests.map(\.url.path).filter { $0.contains("sign-in-request") || $0.contains("device-grants") } }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let grant = lock.withLock { _requests.append(request); return self.grant }
        switch "\(request.method) \(request.url.path)" {
        case "POST /token":
            let name = String(decoding: request.body ?? Data(), as: UTF8.self).contains("globex") ? "globex" : "acme"
            return HTTPResponse(status: 200, body: Data(#"{"token_type":"Bearer","access_token":"\#(Self.token(for: name))","expires_in":3600}"#.utf8))
        case "POST /v2/auth/sign-in-request/claim": return HTTPResponse(status: 200, body: Data(requester.claimed.utf8))
        case "POST /v1/device-grants": return HTTPResponse(status: grant.0, body: Data(grant.1.utf8))
        case "POST /v2/auth/sign-in-request/result", "POST /v2/auth/sign-in-request/cancel": return HTTPResponse(status: 204, body: Data())
        default: throw URLError(.notConnectedToInternet)
        }
    }

    /// An access token for the Happy Cloud server `name`, as its member.
    static func token(for name: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: name) + "/", "sub": "alex"]) + ".c2ln"
    }
}

/// A Happy Cloud server answering `GET /v0/onboarding` with `onboarding`.
private actor Server: AgentTransport {
    var onboarding: String
    var asked: [String] = []

    init(_ onboarding: String) { self.onboarding = onboarding }
    func say(_ onboarding: String) { self.onboarding = onboarding }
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

/// Continue on your computer, after Connect your AI: Scan QR code signs
/// the computer in to the server just set up, and the walk goes on with no
/// Done of its own. With nothing linked for AI it can't be skipped; with
/// AI linked, Skip for now goes on. The same approval opens from any scan
/// or link for the server on screen, and says so when there is none.
@MainActor
final class HostedComputerSignInTests: XCTestCase {
    private static func gate(_ id: String, status: String = "open", requirement: String = "optional", data: String = "{}") -> String {
        #"{"id":"\#(id)","scope":"member","requirement":"\#(requirement)","status":"\#(status)","blocking":\#(requirement == "required" && status == "open"),"canComplete":true,"data":\#(data)}"#
    }
    /// Connect your AI open, nothing linked.
    private static let nothingLinked = #"{"finished":false,"completed":false,"blocking":["inference"],"gates":[\#(gate("inference", requirement: "required"))]}"#
    /// AI linked, Team still open.
    private static let linked = #"{"finished":false,"completed":true,"blocking":[],"gates":[\#(gate("inference", status: "done", data: #"{"connected":["anthropic"]}"#)),\#(gate("teammates"))]}"#

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
        Self.forget()
        addTeardownBlock { Self.forget() }
    }

    /// What one test's servers left on this phone opens another's walk elsewhere.
    private nonisolated static func forget() {
        UserDefaults.standard.removeObject(forKey: "happy.onboarding.computer-signed-in.v1")
        UserDefaults.standard.removeObject(forKey: "happy.onboarding.cache.v1")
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

    private func launch(_ server: Server, _ network: CloudNetwork) async throws -> App {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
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
        return try await app.connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                   access: .init(token: CloudNetwork.token(for: name), expiresAt: .distantFuture), name: name.capitalized).id
    }

    private func home(_ app: App) -> AgentHomeViewController? { app.navigation.viewControllers.first as? AgentHomeViewController }

    private func walk(over app: App) -> OnboardingNavigationController? {
        guard let flow = home(app)?.presentedViewController as? OnboardingNavigationController, !flow.isBeingDismissed, !flow.isBeingPresented else { return nil }
        return flow
    }

    private func step<T: UIViewController>(_ type: T.Type, over app: App) -> T? { walk(over: app)?.viewControllers.last as? T }

    /// The approval, over whatever `root` shows.
    private func approval(over root: UIViewController?) -> ComputerSignInViewController? {
        var top = root
        while let next = top?.presentedViewController {
            if let navigation = next as? UINavigationController, let step = navigation.viewControllers.first as? ComputerSignInViewController, !navigation.isBeingPresented {
                return step
            }
            top = next
        }
        return nil
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set.
    private func shot(_ app: App, _ name: String) async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try await Task.sleep(for: .milliseconds(700))
        let window = app.window
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let device = UIScreen.main.bounds.height < 700 ? "se" : "pro"
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: "\(dir)/ios-\(name)-\(device).png"))
    }

    private func confirming(_ step: ComputerSignInViewController) -> Bool { if case .confirming = step.stage { true } else { false } }

    func testNothingLinkedSignsTheComputerInWithNoSkipThenOpensTheServer() async throws {
        let server = Server(Self.nothingLinked)
        let network = CloudNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("Connect your AI") { self.step(OnboardingInferenceViewController.self, over: app) != nil }
        let inference = try XCTUnwrap(step(OnboardingInferenceViewController.self, over: app))
        inference.view.layoutIfNeeded()
        XCTAssertEqual(inference.tertiary?.title, "Set up AI on your computer")
        inference.tertiary?.tapped()

        try await until("Continue on your computer") { self.step(OnboardingComputerViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingComputerViewController.self, over: app))
        computer.view.layoutIfNeeded()
        XCTAssertEqual(computer.titleLabel.string, "Continue on your computer")
        XCTAssertNotNil(computer.view.firstDescendant { ($0 as? StyledLabel)?.string.contains("happy.engineering") == true })
        XCTAssertEqual(computer.primary.title, "Scan QR code")
        XCTAssertEqual(computer.secondary?.isHidden, true, "nothing linked: no Skip for now")
        XCTAssertNil(app.connections.accounts.first { $0.id == acme }?.setup, "nothing is handed to the computer to hold the phone")
        try await shot(app, "continue-on-computer-required")

        // Something else scanned: said, nothing sent.
        computer.open("https://example.com/")
        XCTAssertNil(approval(over: computer))

        computer.open(network.requester.text)
        try await until("the computer and its emoji") { self.approval(over: computer).map(self.confirming) == true }
        let approval = try XCTUnwrap(approval(over: computer))
        approval.view.layoutIfNeeded()
        let shown = approval.view.firstDescendant { ($0 as? StyledLabel)?.string == "Alex’s MacBook · macOS" }
        XCTAssertNotNil(shown, "the computer's name and platform")
        XCTAssertEqual((approval.view.firstDescendant { $0.accessibilityIdentifier == "computer-sign-in-emoji" } as? PairingEmojiLabel)?.string,
                       network.requester.emoji.joined(separator: " "))
        XCTAssertEqual(approval.primary.title, "They match")
        XCTAssertEqual(approval.secondary?.title, "Don’t match")
        try await shot(app, "computer-sign-in-confirm")

        approval.primary.tapped()
        try await until("home, with nothing over it, and no Done") { self.home(app)?.presentedViewController == nil }
        XCTAssertEqual(network.paths(),
                       ["/v2/auth/sign-in-request/claim", "/v1/device-grants", "/v2/auth/sign-in-request/result"])
        let grant = try XCTUnwrap(network.requests.first { $0.url.path == "/v1/device-grants" })
        XCTAssertEqual(grant.url.host, URL(string: HappyCloud.api)?.host)
        XCTAssertEqual(grant.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme"), "the open server's own session")
        let result = try XCTUnwrap(network.requests.first { $0.url.path.hasSuffix("/result") })
        XCTAssertEqual(result.url.host, URL(string: HappyCloud.accounts)?.host, "the relay, never the code's host")
        XCTAssertTrue(OnboardingCache.computerSignedIn(HappyCloud.server(named: "acme")))
        try await Task.sleep(for: .milliseconds(300))
        let writes = await server.writes
        XCTAssertTrue(writes.contains("POST /v0/onboarding/complete"), "the walk ended there: \(writes)")
        XCTAssertFalse(writes.contains { $0.contains("/skip") }, "nothing skipped: \(writes)")
        XCTAssertNil(walk(over: app), "AI is the computer's now: not shown again")
    }

    func testAILinkedOffersSkipForNow() async throws {
        let server = Server(Self.linked)
        let app = try await launch(server, CloudNetwork())
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("Continue on your computer") { self.step(OnboardingComputerViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingComputerViewController.self, over: app))
        computer.view.layoutIfNeeded()
        XCTAssertEqual(computer.secondary?.isHidden, false)
        XCTAssertEqual(computer.secondary?.title, "Skip for now")
        try await shot(app, "continue-on-computer-optional")
        await computer.secondary?.action?()
        try await until("on to Team") { self.step(OnboardingTeammatesViewController.self, over: app) != nil }
        XCTAssertFalse(OnboardingCache.computerSignedIn(HappyCloud.server(named: "acme")))
    }

    /// They don't match cancels; a phone signed in from another device is
    /// told why it can't sign others in.
    func testDontMatchCancelsAndIneligibleSaysWhy() async throws {
        let server = Server(Self.linked)
        let network = CloudNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("Continue on your computer") { self.step(OnboardingComputerViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingComputerViewController.self, over: app))

        computer.open(network.requester.text)
        try await until("confirming") { self.approval(over: computer).map(self.confirming) == true }
        approval(over: computer)?.secondary?.tapped()
        XCTAssertEqual(approval(over: computer)?.stage, .rejected)
        try await until("cancelled") { network.paths().contains("/v2/auth/sign-in-request/cancel") }
        XCTAssertFalse(network.paths().contains("/v1/device-grants"))
        approval(over: computer)?.secondary?.tapped()
        try await until("gone") { self.approval(over: computer) == nil }

        network.grant = (403, #"{"code":"ineligible","error":"x"}"#)
        computer.open(network.requester.text)
        try await until("confirming again") { self.approval(over: computer).map(self.confirming) == true }
        approval(over: computer)?.primary.tapped()
        try await until("refused") { if case .failed = self.approval(over: computer)?.stage { true } else { false } }
        XCTAssertEqual(approval(over: computer)?.bodyLabel.string,
                       "This phone’s sign-in came from another device, so it can’t sign in other devices. Sign in on your computer directly.")
        try await shot(app, "computer-sign-in-ineligible")
        XCTAssertFalse(network.paths().contains("/v2/auth/sign-in-request/result"))
        XCTAssertFalse(OnboardingCache.computerSignedIn(HappyCloud.server(named: "acme")))
    }

    /// Entered or scanned anywhere else, the code goes to the server on
    /// screen; with none, it says so and claims nothing.
    func testAnyScanApprovesForTheServerOnScreenOrSaysThereIsNone() async throws {
        let network = CloudNetwork()
        let app = try await launch(Server(#"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#), network)
        let top = try XCTUnwrap(app.navigation.topViewController)
        let none = await HappyScan.open(network.requester.text, intent: .connect, context: app.context, on: top, start: .pasteLink)
        XCTAssertEqual(none, .signingComputerIn)
        try await until("no server") { if case .failed = self.approval(over: top)?.stage { true } else { false } }
        XCTAssertEqual(approval(over: top)?.bodyLabel.string, Strings.ComputerSignIn.noServer)
        try await shot(app, "computer-sign-in-no-server")
        XCTAssertTrue(network.paths().isEmpty, "nothing claimed")
        approval(over: top)?.secondary?.tapped()
        try await until("gone") { self.approval(over: top) == nil }

        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("acme's home") { self.home(app) != nil && self.home(app)?.presentedViewController == nil }
        let home = try XCTUnwrap(home(app))
        await HappyScan.open(network.requester.text, intent: .connect, context: app.context, on: home, start: .scan)
        try await until("confirming") { self.approval(over: home).map(self.confirming) == true }
        approval(over: home)?.primary.tapped()
        try await until("Finish on your computer") { self.approval(over: home)?.stage == .done }
        let done = try XCTUnwrap(approval(over: home))
        XCTAssertEqual(done.titleLabel.string, "Finish on your computer")
        XCTAssertEqual(done.primary.title, "Done")
        try await shot(app, "computer-sign-in-done")
        XCTAssertEqual(network.requests.first { $0.url.path == "/v1/device-grants" }?.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme"))
        XCTAssertFalse(OnboardingCache.computerSignedIn(HappyCloud.server(named: "acme")), "only onboarding's step is kept")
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
