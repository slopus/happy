#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// Happy Cloud's network as a desktop sign-in asks it: the server's preview
/// and approve, every request kept. `approval` is the status approve
/// answers with. Nothing else answers.
private final class SignInNetwork: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [HTTPRequest] = []
    private var _approval = 200
    var requests: [HTTPRequest] { lock.withLock { _requests } }
    var approval: Int {
        get { lock.withLock { _approval } }
        set { lock.withLock { _approval = newValue } }
    }
    func asked(_ request: String) -> [HTTPRequest] { requests.filter { "\($0.method) \($0.url.path)" == request } }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        lock.withLock { _requests.append(request) }
        func answer(_ status: Int, _ body: String) -> HTTPResponse { HTTPResponse(status: status, body: Data(body.utf8)) }
        switch "\(request.method) \(request.url.path)" {
        case "POST /v0/desktop-signin/preview":
            let server = request.url.host?.split(separator: ".").first.map(String.init) ?? "acme"
            return answer(200, #"{"computerName":"Alex’s MacBook Pro","accountLabel":"Alex Rivera","serverName":"\#(server)","serverId":"416287e3-c53f-4610-8172-861c7bd5f865","expiresAt":4102444800000}"#)
        case "POST /v0/desktop-signin/approve":
            let status = approval
            return status == 200 ? answer(200, #"{"approved":true}"#) : answer(status, #"{"code":"rate_limited","error":"Slow down."}"#)
        // A phone launched again renews its access with the grant it kept.
        case "POST /token":
            let name = String(decoding: request.body ?? Data(), as: UTF8.self).contains("globex") ? "globex" : "acme"
            return answer(200, #"{"token_type":"Bearer","access_token":"\#(Self.token(for: name))","expires_in":3600}"#)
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

/// Happy Desktop's sign-in to Happy Cloud, approved on a phone: no step
/// that says it was approved and nothing to press. The server that
/// approved opens at once, on Continue setup on your computer while its
/// onboarding isn't finished (which opens the server by itself once it
/// is), or on its home. The phone only reads the server's onboarding
/// while it waits; Continue on this phone starts the server's own steps.
@MainActor
final class HostedCloudApprovalSetupWaitTests: XCTestCase {
    private static func gate(_ id: String) -> String {
        #"{"id":"\#(id)","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"registered":false}}"#
    }
    /// Optional steps still open: unfinished, though nothing blocks.
    private static let unfinished = #"{"finished":false,"completed":true,"blocking":[],"gates":[\#(gate("mobileApp"))]}"#
    private static let finished = #"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    override func tearDown() {
        OnboardingDriver.holdLimit = .seconds(3)
        super.tearDown()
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
    private func launch(_ server: Server, _ network: SignInNetwork = SignInNetwork(),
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
        let token = SignInNetwork.token(for: name)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        let account = try await app.connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                           access: .init(token: token, expiresAt: .distantFuture), name: name.capitalized)
        XCTAssertNil(account.setup, "signing in marks nothing")
        return account.id
    }

    private var code: String {
        DesktopSignInLink.prefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32)) + "." + CanonicalBase64URL.encode(Data(repeating: 5, count: 32))
    }

    private func top(_ app: App) -> UIViewController {
        var top: UIViewController = app.navigation
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    /// Happy Desktop's code read on what the app shows: the approval step.
    private func step(_ app: App) -> DesktopSignInViewController? {
        (top(app) as? CloudNavigationController)?.topViewController as? DesktopSignInViewController
    }

    /// The step, asking: the request read from the server and shown.
    private func scan(_ app: App) async throws -> DesktopSignInViewController {
        let host = try XCTUnwrap(app.navigation.topViewController)
        let result = await HappyScan.open(code, intent: .connect, context: app.context, on: host, start: .scan)
        XCTAssertEqual(result, .signingIn)
        try await until("the request, shown") { self.step(app)?.stage == .confirm }
        return try XCTUnwrap(step(app))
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

    // MARK: Approve, then by itself

    func testApprovedItOpensOnTheWaitThenTheServerByItselfWithNothingToPress() async throws {
        let server = Server(Self.unfinished)
        let network = SignInNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        let step = try await scan(app)
        XCTAssertEqual(step.details, .init(computer: "Alex’s MacBook Pro", account: "Alex Rivera", server: "@acme"))
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 0, "nothing is approved before Approve")
        XCTAssertNil(mark(acme, app))

        // The person's one answer; a second tap is nothing.
        step.primary.tapped()
        step.primary.tapped()
        // Until the server opens the step only spins: no other state, nothing to press.
        var stages: Set<String> = []
        try await until("the server's home, the step gone") {
            if let step = self.step(app) {
                stages.insert("\(step.stage)")
                XCTAssertEqual(step.primary.title, Strings.DesktopSignIn.approve)
                XCTAssertEqual(step.titleLabel.string, Strings.DesktopSignIn.title)
            }
            return self.home(app) != nil && self.step(app) == nil && app.connections.activeID == acme
        }
        XCTAssertTrue(stages.isSubset(of: ["approving"]), "\(stages)")
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1, "approved once")

        // Its setup is the computer's to walk: the wait, with the way to do it here.
        XCTAssertEqual(mark(acme, app), .waiting)
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        let wait = try XCTUnwrap(wait(over: app))
        wait.view.layoutIfNeeded()
        XCTAssertEqual(wait.titleLabel.string, "Continue setup on your computer")
        XCTAssertEqual(wait.bodyLabel.string, "Happy will open here when setup is complete.")
        XCTAssertTrue(wait.primary.isHidden, "nothing to press but the way past")
        XCTAssertEqual(wait.secondary?.title, "Continue on this phone")
        XCTAssertEqual(wait.secondary?.isHidden, false)
        XCTAssertNil(wait.navigationItem.leftBarButtonItem)
        XCTAssertEqual(wait.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "cloud-step-more", "no ✕: the way past is in its words")
        XCTAssertEqual(walk(over: app)?.viewControllers.count, 1)

        // Read again while the answer is the same, it stays.
        try await reads(acme, app)
        XCTAssertNotNil(self.wait(over: app))
        XCTAssertEqual(mark(acme, app), .waiting)

        // Setup finishes on the computer: the server, by itself.
        await server.say(Self.finished)
        try await reads(acme, app)
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertNil(mark(acme, app))
        XCTAssertEqual(app.navigation.viewControllers.count, 1)
        try await Task.sleep(for: .milliseconds(400))
        // The waiting phone only read: nothing completed, nothing skipped, nothing approved again.
        let writes = await server.writes
        XCTAssertEqual(writes, [])
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/preview").count, 1)
        withExtendedLifetime(app.coordinator) {}
    }

    func testAServerAlreadySetUpOpensOnItsHome() async throws {
        // Finished, and a server from before gates, which doesn't say.
        for onboarding in [Self.finished, "{}"] {
            let server = Server(onboarding)
            let network = SignInNetwork()
            let app = try await launch(server, network)
            let acme = try await signedIn(to: "acme", app)
            try await scan(app).primary.tapped()
            try await until("the server's home, the step gone") { self.home(app) != nil && self.step(app) == nil && app.connections.activeID == acme }
            XCTAssertNil(mark(acme, app), onboarding)
            try await Task.sleep(for: .milliseconds(700))
            XCTAssertNil(home(app)?.presentedViewController, "\(onboarding): something came up over home")
            XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)
            let writes = await server.writes
            XCTAssertEqual(writes, [], onboarding)
            app.window.isHidden = true
        }
    }

    /// Approved from the server already open: its home is never glimpsed
    /// between the step and the wait.
    func testApprovedFromTheServerAlreadyOpenTheWaitComesUpOverItsHome() async throws {
        let server = Server(Self.finished)
        let network = SignInNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("its home") { self.home(app) != nil }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(home(app)?.presentedViewController)

        // Its setup was reopened since (a step made required, say): unfinished now.
        await server.say(Self.unfinished)
        let before = try XCTUnwrap(home(app))
        // Signed in here, the phone's own walk may have finished its onboarding quietly before: not this test's.
        let early = await server.writes
        try await scan(app).primary.tapped()
        try await until("the wait over the same home") { self.wait(over: app) != nil }
        XCTAssertTrue(home(app) === before, "the same server, never left")
        XCTAssertEqual(mark(acme, app), .waiting)
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)
        try await reads(acme, app)
        let writes = await server.writes
        XCTAssertEqual(writes, early, "from approving on, the phone only reads")
    }

    // MARK: Continue on this phone

    func testContinueOnThisPhoneStartsTheServersOwnStepsAndIsNeverHeldAgain() async throws {
        let server = Server(Self.unfinished)
        let network = SignInNetwork()
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let app = try await launch(server, network, store: store, directory: directory)
        let acme = try await signedIn(to: "acme", app)
        try await scan(app).primary.tapped()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        let held = await server.writes
        XCTAssertEqual(held, [], "held, the phone only read")

        // The computer was left: the server's own steps, here.
        let wait = try XCTUnwrap(wait(over: app))
        await wait.secondary?.action?()
        try await until("the server's own step in the wait's place") {
            self.walk(over: app)?.viewControllers.last is OnboardingNotificationsViewController
        }
        XCTAssertNil(mark(acme, app))
        XCTAssertNil(self.wait(over: app))
        try await until("the step alone in the walk") { self.walk(over: app)?.viewControllers.count == 1 }
        let flow = try XCTUnwrap(Session.session(for: acme, context: app.context)).onboarding
        XCTAssertFalse(flow.holds)
        XCTAssertEqual(flow.flow.pinned, "mobileApp", "the walk a sign-in on the phone has")
        XCTAssertEqual(walk(over: app)?.viewControllers.last?.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "onboarding-exit")
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)

        // Not held after a restart either.
        app.window.isHidden = true
        let again = try await launch(server, network, store: store, directory: directory)
        XCTAssertNil(mark(acme, again))
        XCTAssertEqual(try XCTUnwrap(Session.session(for: acme, context: again.context)).onboarding.holds, false)
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertNil(self.wait(over: again))
    }

    func testTheWaitIsThereAfterARelaunchAndEndsByItself() async throws {
        let server = Server(Self.unfinished)
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let app = try await launch(server, store: store, directory: directory)
        let acme = try await signedIn(to: "acme", app)
        try await scan(app).primary.tapped()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        app.window.isHidden = true

        let again = try await launch(server, store: store, directory: directory)
        XCTAssertEqual(mark(acme, again), .waiting, "kept through a restart")
        try await until("the wait, again") { self.wait(over: again) != nil }
        XCTAssertEqual(self.wait(over: again)?.secondary?.title, "Continue on this phone")
        await server.say(Self.finished)
        try await reads(acme, again)
        try await until("home, with nothing over it") { self.home(again)?.presentedViewController == nil }
        XCTAssertNil(mark(acme, again))
        let writes = await server.writes
        XCTAssertEqual(writes, [])
    }

    // MARK: A server that doesn't say in time

    /// The one check after approving is bounded: a server that doesn't
    /// answer opens anyway, and neither approves again nor completes
    /// anything. What it says later shows by itself.
    func testAServerThatDoesNotAnswerInTimeOpensAnywayAndNothingIsSentTwice() async throws {
        OnboardingDriver.holdLimit = .milliseconds(300)
        let server = Server(Self.unfinished, held: true)
        let network = SignInNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        let step = try await scan(app)
        let started = ContinuousClock.now
        step.primary.tapped()
        try await until("the server's home, the step gone") { self.home(app) != nil && self.step(app) == nil && app.connections.activeID == acme }
        XCTAssertLessThan(ContinuousClock.now - started, .seconds(3), "opened once the limit passed")
        XCTAssertEqual(mark(acme, app), .checking, "not said yet: it opens as it is, and is still asked")
        XCTAssertNil(wait(over: app))
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1, "a slow answer approves nothing again")
        var writes = await server.writes
        XCTAssertEqual(writes, [])

        // It answers: unfinished, so the wait comes up by itself.
        await server.hold(false)
        try await reads(acme, app)
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        XCTAssertEqual(mark(acme, app), .waiting)
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)
        writes = await server.writes
        XCTAssertEqual(writes, [])
    }

    /// One that can't be reached at all opens at once, without the limit's wait.
    func testAServerThatCannotBeReachedOpensAtOnce() async throws {
        OnboardingDriver.holdLimit = .seconds(30)
        let server = Server(Self.unfinished)
        let network = SignInNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        let step = try await scan(app)
        await server.go(down: true)
        let started = ContinuousClock.now
        step.primary.tapped()
        try await until("the server's home, the step gone") { self.home(app) != nil && self.step(app) == nil && app.connections.activeID == acme }
        XCTAssertLessThan(ContinuousClock.now - started, .seconds(5), "no fixed wait")
        XCTAssertEqual(mark(acme, app), .checking)
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)
    }

    // MARK: Failure, retry, cancel

    func testARefusedApprovalStaysOnTheStepAndTryAgainApprovesOnce() async throws {
        let server = Server(Self.unfinished)
        let network = SignInNetwork()
        network.approval = 429
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        let start = try XCTUnwrap(app.navigation.viewControllers.first)
        let step = try await scan(app)
        step.primary.tapped()
        try await until("it says why not") { step.stage == .failed(.rateLimited) }
        XCTAssertEqual(step.primary.title, Strings.DesktopSignIn.retry)
        XCTAssertTrue(step.cancel.isEnabled)
        XCTAssertNil(mark(acme, app), "nothing approved, nothing held")
        XCTAssertTrue(app.navigation.viewControllers.first === start, "nothing opened")
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1)

        // Try again reads the request again, and waits for Approve again.
        network.approval = 200
        step.primary.tapped()
        try await until("the request, shown again") { step.stage == .confirm }
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 1, "Try again approves nothing by itself")
        step.primary.tapped()
        try await until("the wait over the server's home") { self.wait(over: app) != nil }
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 2)
        XCTAssertEqual(mark(acme, app), .waiting)
    }

    func testCancelApprovesNothingHoldsNothingAndOpensNothing() async throws {
        let server = Server(Self.unfinished)
        let network = SignInNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        let start = try XCTUnwrap(app.navigation.viewControllers.first)
        let step = try await scan(app)
        step.cancel.primaryAction?.performWithSender(nil, target: nil)
        try await until("the step gone") { self.step(app) == nil && app.navigation.presentedViewController == nil }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").count, 0)
        XCTAssertNil(mark(acme, app))
        XCTAssertTrue(app.navigation.viewControllers.first === start, "where it was scanned from")
        XCTAssertNil(wait(over: app))
    }

    // MARK: Which server

    /// With another server open, the one that approved is the one that
    /// opens and waits; the other is never marked.
    func testOnlyTheServerThatApprovedIsHeld() async throws {
        let server = Server(Self.unfinished)
        let network = SignInNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        let globex = try await signedIn(to: "globex", app)
        try await app.account.switchAccount(to: globex)
        try await until("the other server's home") { self.home(app) != nil && app.connections.activeID == globex }
        try await Task.sleep(for: .milliseconds(500))
        // Signed in to on the phone alone, and unfinished: its own steps, never the wait.
        XCTAssertNil(mark(globex, app))
        XCTAssertNil(wait(over: app))
        XCTAssertEqual(try XCTUnwrap(Session.session(for: globex, context: app.context)).onboarding.holds, false)
        // Its own walk is put away for later, as Save and exit does.
        if walk(over: app) != nil {
            try XCTUnwrap(Session.session(for: globex, context: app.context)).onboarding.send(.exit)
            try await until("its home") { self.home(app)?.presentedViewController == nil }
        }

        // Approved as the open account's; then as the other's, chosen on the card.
        let step = try await scan(app)
        XCTAssertEqual(step.details?.server, "@globex", "the open server answers first")
        try await choose("@acme", on: step)
        try await until("the other account's request") { step.stage == .confirm && step.details?.server == "@acme" }
        step.primary.tapped()
        try await until("the server that approved, open on its wait") { app.connections.activeID == acme && self.wait(over: app) != nil }
        XCTAssertEqual(mark(acme, app), .waiting)
        XCTAssertNil(mark(globex, app))
        XCTAssertEqual(network.asked("POST /v0/desktop-signin/approve").map { $0.url.host }, [URL(string: HappyCloud.server(named: "acme"))?.host])
    }

    /// Taps the account row and picks the account whose title has `handle` on the chooser it opens.
    private func choose(_ handle: String, on step: DesktopSignInViewController) async throws {
        let row = try XCTUnwrap(step.view.firstDescendant { $0.accessibilityIdentifier == "desktop-signin-account" } as? UIControl)
        row.sendActions(for: .touchUpInside)
        try await until("the accounts to choose from") { (step.presentedViewController as? UIAlertController).map { !$0.isBeingPresented } ?? false }
        let chooser = try XCTUnwrap(step.presentedViewController as? UIAlertController)
        let action = try XCTUnwrap(chooser.actions.first { $0.title?.hasSuffix(handle) == true }, "\(chooser.actions.map(\.title))")
        // `UIAlertAction` keeps its handler private; a test reaches it by key.
        typealias Handler = @convention(block) (UIAlertAction) -> Void
        let handler = unsafeBitCast(action.value(forKey: "handler") as AnyObject, to: Handler.self)
        await withCheckedContinuation { done in chooser.dismiss(animated: false) { done.resume() } }
        handler(action)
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
