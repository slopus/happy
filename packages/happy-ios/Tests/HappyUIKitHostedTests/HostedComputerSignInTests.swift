#if canImport(UIKit)
import Foundation
import HappyCrypto
@testable import HappyCore
@testable import HappyUI
import HappyLayout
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
    var issuingGrant: (@MainActor @Sendable () async throws -> Void)?
    var loseResult = false
    var servers: String?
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
        case "POST /v1/device-grants":
            try await issuingGrant?()
            return HTTPResponse(status: grant.0, body: Data(grant.1.utf8))
        case "POST /v2/auth/sign-in-request/result":
            if loseResult {
                if paths().filter({ $0.hasSuffix("/result") }).count == 1 { throw URLError(.networkConnectionLost) }
                return HTTPResponse(status: 410, body: Data())
            }
            return HTTPResponse(status: 204, body: Data())
        case "POST /v2/auth/sign-in-request/cancel": return HTTPResponse(status: 204, body: Data())
        case "GET /v1/servers":
            guard let servers else { throw URLError(.notConnectedToInternet) }
            return HTTPResponse(status: 200, body: Data(servers.utf8))
        default: throw URLError(.notConnectedToInternet)
        }
    }

    /// The account's list: `chats` are the servers whose onboarding chat is open.
    static func list(_ names: [String], chats: [String]) -> String {
        let servers = names.map { #"{"id":"\#($0)","name":"\#($0)","url":"\#(HappyCloud.server(named: $0))","onboarding_chat_open":\#(chats.contains($0))}"# }
        return #"{"servers":[\#(servers.joined(separator: ","))]}"#
    }

    /// An access token for the Happy Cloud server `name`, as its member.
    static func token(for name: String, sub: String = "alex") -> String {
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: name) + "/", "sub": sub]) + ".c2ln"
    }
}

/// A Happy Cloud server answering `GET /v0/onboarding` with `onboarding`.
private actor Server: AgentTransport {
    var onboarding: String
    var asked: [String] = []
    private(set) var cancellations: [String] = []
    private(set) var cancelledAsOriginalMember = false
    private var offline = false
    func setOffline(_ value: Bool) { offline = value }
    private var delayNextRead = false
    private(set) var delaying = false
    func delayRead() { delayNextRead = true }

    init(_ onboarding: String) { self.onboarding = onboarding }
    func say(_ onboarding: String) { self.onboarding = onboarding }
    var writes: [String] { asked.filter { !$0.hasPrefix("GET ") } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true}"#.utf8))
        case "/v0/onboarding/desktop/cancel":
            let json = try JSONDecoder().decode([String: String].self, from: body ?? Data())
            guard let id = json["handoffId"], json.count == 1 else { throw URLError(.badServerResponse) }
            cancellations.append(id)
            cancelledAsOriginalMember = credential == CloudNetwork.token(for: "acme")
            if cancelledAsOriginalMember, onboarding.contains(id) {
                onboarding = #"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#
            }
            return HTTP1Response(status: 200, body: Data(#"{"cancelled":true}"#.utf8))
        case "/v0/onboarding":
            if offline { throw URLError(.notConnectedToInternet) }
            if delayNextRead {
                delayNextRead = false
                delaying = true
                let old = onboarding
                try await Task.sleep(for: .milliseconds(600))
                delaying = false
                return HTTP1Response(status: 200, body: Data(old.utf8))
            }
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

/// Explicit legacy links still open approval. Onboarding itself waits
/// only for a real server requirement, without asking for a sign-in code.
@MainActor
final class HostedComputerSignInTests: XCTestCase {
    private static func gate(_ id: String, status: String = "open", requirement: String = "optional", data: String = "{}") -> String {
        #"{"id":"\#(id)","scope":"member","requirement":"\#(requirement)","status":"\#(status)","blocking":\#(requirement == "required" && status == "open"),"canComplete":true,"data":\#(data)}"#
    }
    private static let requiredWait = #"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#
    /// Connect your AI open, nothing linked.
    private static let nothingLinked = #"{"finished":false,"completed":false,"blocking":["inference"],"gates":[\#(gate("inference", requirement: "required"))]}"#
    /// Connect your AI skipped, nothing linked.
    private static let skippedAI = #"{"finished":false,"completed":true,"blocking":[],"gates":[\#(gate("inference", status: "skipped"))]}"#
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

    override func setUp() async throws {
        try await super.setUp()
        // The walk reads this on every refresh. The host has no notification
        // registration, so asking the OS can stall the whole handoff.
        let readPermission = OnboardingDriver.notificationPermission
        OnboardingDriver.notificationPermission = { .denied }
        addTeardownBlock { @MainActor in OnboardingDriver.notificationPermission = readPermission }
    }

    private func launch(_ server: Server, _ network: CloudNetwork, other: Server? = nil) async throws -> App {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { credential in
                if let other, credential.signIn?.userId != "u1" || credential.publicUrl == HappyCloud.server(named: "globex") { return other }
                return server
            },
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
            for connection in account.agentConnections.accounts {
                OnboardingCache.forgetComputer(for: connection.id)
                Session.forget(connection.id)
            }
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
    private func signedIn(to name: String, _ app: App, user: String = "u1", sub: String = "alex", select: Bool = true) async throws -> String {
        let server = HappyCloud.server(named: name)
        let method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        return try await app.connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: user),
                                                   access: .init(token: CloudNetwork.token(for: name, sub: sub), expiresAt: .distantFuture), name: name.capitalized, select: select).id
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

    /// For review, only where `HAPPY_SHOTS_DIR` is set. With
    /// `HAPPY_SHOTS_SCREEN` set, the simulator's own picture instead, which
    /// draws glass truly: the test leaves `<path>.ready` and waits for
    /// whoever watches for it to take the picture
    /// (`xcrun simctl io <udid> screenshot <path>`) and remove it.
    private func shot(_ app: App, _ name: String) async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        try await Task.sleep(for: .milliseconds(700))
        let window = app.window
        let device = UIScreen.main.bounds.height < 700 ? "se" : "pro"
        let path = "\(dir)/ios-\(name)-\(device).png"
        if ProcessInfo.processInfo.environment["HAPPY_SHOTS_SCREEN"] != nil {
            let ready = path + ".ready"
            XCTAssertTrue(FileManager.default.createFile(atPath: ready, contents: nil))
            try await until("the screenshot of \(name)", 30) { !FileManager.default.fileExists(atPath: ready) }
            return
        }
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: path))
    }

    private func confirming(_ step: ComputerSignInViewController) -> Bool { if case .confirming = step.stage { true } else { false } }

    func testOfflineLaunchPollingMissedHintsAndResyncAlwaysUseTheServerAnswer() async throws {
        let interval = OnboardingDriver.setupInterval
        OnboardingDriver.setupInterval = .milliseconds(120)
        defer { OnboardingDriver.setupInterval = interval }
        let server = Server(#"{"gates":[],"desktopHandoff":{"state":"pending","required":true,"expiresAt":1}}"#)
        await server.setOffline(true)
        let app = try await launch(server, CloudNetwork())
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        let session = try XCTUnwrap(Session.session(for: id, context: app.context))
        let driver = session.onboarding
        try await until("failed launch GET was retried") { await server.asked.filter { $0 == "GET /v0/onboarding" }.count >= 2 }
        XCTAssertNil(driver.flow.onboarding)
        await server.setOffline(false)
        try await until("recovered without an SSE event") { driver.flow.pinned == Onboarding.setupGate }
        XCTAssertEqual(driver.flow.onboarding?.desktopHandoff?.state, .pending, "the server owns expiry")

        await server.say(#"{"gates":[],"finished":true}"#)
        await session.store.externalEvent(.object(["type": .string("onboarding.updated"), "payload": .object(["state": .string("complete")])]))
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(driver.flow.pinned, Onboarding.setupGate, "neither an event payload nor a missing field releases the wait")

        await server.say(#"{"gates":[],"desktopHandoff":{"state":"unrecognized","required":false}}"#)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(driver.flow.pinned, Onboarding.setupGate)
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"waiting","required":false}}"#)
        try await until("missed the redemption event") { driver.flow.onboarding?.desktopHandoff?.state == .waiting }
        OnboardingDriver.setupInterval = .seconds(60)
        try await Task.sleep(for: .milliseconds(300))
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"complete","required":false}}"#)
        await session.store.externalResync(loadSidebar: false)
        try await until("a stream gap re-reads the server") { driver.flow.screen == .away }
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#)
        await session.store.externalEvent(.object(["type": .string("onboarding.updated")]))
        try await until("hint rechecks fresh gates") { driver.flow.pinned == Onboarding.computerGate }
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty)
    }

    func testOtherAccountOrServerCannotInheritAPendingHandoff() async throws {
        let acme = Server(#"{"gates":[],"desktopHandoff":{"state":"pending","required":true}}"#)
        let other = Server(#"{"gates":[],"desktopHandoff":{"state":"complete","required":false}}"#)
        let app = try await launch(acme, CloudNetwork(), other: other)
        let first = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: first)
        try await until("the original account waits") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let waiting = try XCTUnwrap(Session.session(for: first, context: app.context)?.onboarding)
        for (name, user) in [("acme", "u2"), ("globex", "u1")] {
            let otherID = try await signedIn(to: name, app, user: user)
            XCTAssertNotEqual(otherID, first)
            try await app.account.switchAccount(to: otherID)
            let driver = try XCTUnwrap(Session.session(for: otherID, context: app.context)?.onboarding)
            try await until("other login starts fresh") { driver.flow.onboarding?.desktopHandoff?.state == .complete }
            XCTAssertEqual(driver.flow.screen, .away)
            XCTAssertEqual(waiting.flow.onboarding?.desktopHandoff?.state, .pending)
            try await app.account.switchAccount(to: first)
            try await until("original wait restored") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        }
        await acme.say(#"{"gates":[],"desktopHandoff":{"state":"complete","required":false}}"#)
        try await waiting.read()
        XCTAssertEqual(waiting.flow.screen, .away)
        let originalWrites = await acme.writes, otherWrites = await other.writes
        XCTAssertTrue(originalWrites.isEmpty && otherWrites.isEmpty)
    }

    func testSwitchAfterGrantBeforeResultCleansUpOnlyOriginalLoginAndResumesWaiting() async throws {
        let server = Server(#"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#)
        let other = Server(#"{"gates":[],"desktopHandoff":{"state":"complete","required":false}}"#)
        let network = CloudNetwork()
        let app = try await launch(server, network, other: other)
        let globex = try await signedIn(to: "globex", app)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("original required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let original = try XCTUnwrap(Session.session(for: acme, context: app.context)?.onboarding)
        let bearer = try XCTUnwrap(app.connections.cloudBearer(for: acme))
        let approval = app.connections.computerSignIn(try XCTUnwrap(SignInRequestLink(network.requester.text)))
        let request = try await approval.claim()
        let handoff = UUID().uuidString
        network.grant = (200, #"{"sealed":"c2VhbGVk","onboarding":"inference","handoffId":"\#(handoff)"}"#)
        network.issuingGrant = {
            await server.say(#"{"gates":[],"desktopHandoff":{"state":"pending","required":true,"handoffId":"\#(handoff)"}}"#)
            try await original.read() // the grant's SSE hint beat its HTTP reply
            XCTAssertEqual(original.flow.pinned, Onboarding.setupGate)
            try await app.account.switchAccount(to: globex)
        }
        defer { network.issuingGrant = nil }
        do { try await original.approve(approval, request: request, bearer: bearer); XCTFail("the phone switched servers") }
        catch ComputerSignIn.Failure.cancelled {}
        XCTAssertFalse(network.paths().contains("/v2/auth/sign-in-request/result"))
        let cancelled = await server.cancellations, originalMember = await server.cancelledAsOriginalMember, otherWrites = await other.writes
        XCTAssertEqual(cancelled, [handoff])
        XCTAssertTrue(originalMember)
        XCTAssertTrue(otherWrites.isEmpty)
        try await until("the source rechecks after cancelling the grant") { original.flow.onboarding?.desktopHandoff?.state == .some(.none) }
        try await app.account.switchAccount(to: acme)
        try await until("the source resumes waiting") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
    }

    func testLostResultReplyClearsOnlyAfterMatchingRedemptionAndThenOpensHome() async throws {
        try await lostReply(required: true)
    }

    func testDesktopRedeemsWhilePhoneIsRetryingALostResult() async throws {
        try await lostReply(required: true, early: true)
    }

    func testLostPairReplyFinishesOnceWhenServerConfirmsOptionalRedemption() async throws {
        try await lostReply(required: false)
    }

    private func lostReply(required: Bool, early: Bool = false) async throws {
        let handoff = UUID().uuidString
        let server = Server(Self.requiredWait)
        let network = CloudNetwork()
        network.loseResult = true
        network.grant = (200, #"{"sealed":"c2VhbGVk","onboarding":"\#(required ? "inference" : "pair")","handoffId":"\#(handoff)"}"#)
        let app = try await launch(server, network)
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        try await until("required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))
        let original = try XCTUnwrap(Session.session(for: id, context: app.context)?.onboarding)
        XCTAssertTrue(app.coordinator.open(try XCTUnwrap(URL(string: network.requester.text))))
        try await until("approval") { self.approval(over: computer).map(self.confirming) == true }
        let overlay = try XCTUnwrap(approval(over: computer))
        overlay.primary.tapped()
        if early {
            try await until("first submission") { network.paths().contains("/v2/auth/sign-in-request/result") }
            XCTAssertEqual(overlay.stage, .approving)
        } else {
            try await until("reply lost, no redemption yet") { if case .failed = overlay.stage { true } else { false } }
        }
        if required && !early {
            await server.say(#"{"gates":[],"desktopHandoff":{"state":"waiting","required":false,"handoffId":"\#(UUID().uuidString)"}}"#)
            try await original.read()
            try await Task.sleep(for: .milliseconds(400))
            XCTAssertNotNil(overlay.view.window, "an unrelated handoff cannot confirm this scan")
        }
        if required {
            await server.say(#"{"gates":[],"desktopHandoff":{"state":"waiting","required":false,"handoffId":"\#(handoff)"}}"#)
            try await original.read()
            // The required wait becomes optional as soon as the server says so.
            try await until("stale error gone, ordinary wait visible", 3) {
                self.step(OnboardingNoticeViewController.self, over: app)?.secondary?.title == Strings.SetupWait.openAnyway && overlay.view.window == nil
            }
        } else {
            await server.say(#"{"gates":[],"desktopHandoff":{"state":"none","required":false,"pairRedeemed":true}}"#)
            try await original.read()
            try await until("pair completed") { await server.writes.contains("POST /v0/onboarding/complete") }
        }
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"complete","required":false}}"#)
        try await original.read()
        try await until("home without a stale overlay", 3) { self.home(app)?.presentedViewController == nil && overlay.view.window == nil }
        let writes = await server.writes
        XCTAssertEqual(writes, required ? [] : ["POST /v0/onboarding/complete"])
        XCTAssertFalse(network.paths().contains("/v2/auth/sign-in-request/cancel"))
        XCTAssertEqual(network.paths().filter { $0 == "/v1/device-grants" }.count, 1)
    }

    func testSameMemberSignsInAgainDuringGrantWithoutHandingOffTheNewSession() async throws {
        let server = Server(#"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#)
        let network = CloudNetwork()
        let app = try await launch(server, network)
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        try await until("original required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let original = try XCTUnwrap(Session.session(for: id, context: app.context)?.onboarding)
        let bearer = try XCTUnwrap(app.connections.cloudBearer(for: id))
        let link = try XCTUnwrap(SignInRequestLink(network.requester.text))
        let approval = app.connections.computerSignIn(link)
        let request = try await approval.claim()
        OnboardingCache.keepComputerSignedIn(for: id)
        network.grant = (200, #"{"sealed":"c2VhbGVk","onboarding":"inference","handoffId":"\#(UUID().uuidString)"}"#)
        network.issuingGrant = { [weak self] in
            guard let self else { throw CancellationError() }
            await server.say(Self.nothingLinked)
            let again = try await self.signedIn(to: "acme", app)
            XCTAssertEqual(id, again)
        }
        defer { network.issuingGrant = nil }
        do { try await original.approve(approval, request: request, bearer: bearer); XCTFail("approval was replaced") }
        catch ComputerSignIn.Failure.cancelled {}
        XCTAssertFalse(network.paths().contains("/v2/auth/sign-in-request/result"))
        XCTAssertFalse(OnboardingCache.computerSignedIn(for: id))
        let current = try XCTUnwrap(Session.session(for: id, context: app.context)?.onboarding)
        XCTAssertFalse(original === current)
        try await until("older server, same person, new login") { current.flow.pinned == "inference" }
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty)
    }

    func testDelayedReadFromPreviousLoginCannotFinishForTheNextOne() async throws {
        let server = Server(#"{"gates":[],"desktopHandoff":{"state":"waiting","required":false}}"#)
        let app = try await launch(server, CloudNetwork())
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        let session = try XCTUnwrap(Session.session(for: id, context: app.context))
        try await until("original session waits") { session.onboarding.flow.pinned == Onboarding.setupGate }
        let original = session.onboarding
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"none","required":false,"pairRedeemed":true}}"#)
        await server.delayRead()
        let read = Task { try? await original.read() }
        try await until("old session GET in flight") { await server.delaying }
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#)
        let again = try await signedIn(to: "acme", app)
        XCTAssertEqual(id, again)
        try await until("a required wait for this login") { session.onboarding.flow.pinned == Onboarding.computerGate }
        await read.value
        XCTAssertEqual(session.onboarding.flow.pinned, Onboarding.computerGate)
        XCTAssertFalse(original === session.onboarding)
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty)
    }

    func testOptionalDesktopSignInIsNeverInsertedOnAnUnfinishedPhone() async throws {
        let server = Server(#"{"finished":false,"gates":[],"desktopHandoff":{"state":"none","required":false,"desktop":false}}"#)
        let app = try await launch(server, CloudNetwork())
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        let driver = try XCTUnwrap(Session.session(for: id, context: app.context)?.onboarding)
        try await until("the server answered") { driver.flow.onboarding != nil && self.home(app) != nil }
        XCTAssertNil(driver.flow.pinned)
        XCTAssertEqual(driver.flow.plan?.sequence, [])
        XCTAssertNil(walk(over: app))
    }

    func testOptionalDesktopWaitCanExitWithoutScanningOrCompleting() async throws {
        let server = Server(#"{"finished":true,"gates":[],"desktopHandoff":{"state":"waiting","required":false}}"#)
        let app = try await launch(server, CloudNetwork())
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        try await until("waiting for desktop") { self.walk(over: app) != nil }
        let wait = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))
        XCTAssertTrue(wait.primary.isHidden)
        let exit = try XCTUnwrap(wait.secondary)
        XCTAssertFalse(exit.isHidden)
        await exit.action?()
        try await until("back to the server") { self.walk(over: app) == nil }
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty)
    }

    func testConnectYourAIHasNoWayToTheComputer() async throws {
        let server = Server(Self.nothingLinked)
        let app = try await launch(server, CloudNetwork())
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("Connect your AI") { self.step(OnboardingInferenceViewController.self, over: app) != nil }
        let inference = try XCTUnwrap(step(OnboardingInferenceViewController.self, over: app))
        inference.view.layoutIfNeeded()
        XCTAssertNil(inference.tertiary, "no Set up AI on your computer (Steve, 2026-12-14)")
        XCTAssertFalse(inference.primary.isEnabled, "required: Continue waits for a provider")
    }

    func testSwitchingFromRequiredComputerSetupKeepsItsDriverAndAsksBeforeLeaving() async throws {
        let network = CloudNetwork()
        let app = try await launch(Server(Self.requiredWait), network)
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        try await until("required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))
        let original = OnboardingScan.confirm
        defer { OnboardingScan.confirm = original }
        var choices: [OnboardingScan] = []
        OnboardingScan.confirm = { destination, host in
            XCTAssertTrue(host === computer)
            choices.append(destination)
            return false
        }
        let phone = PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32))
        await HappyScan.open(phone, intent: .addAccount, context: app.context, on: computer, start: .scan)
        try await until("phone sign-in choice") { choices == [.phone] }
        XCTAssertTrue(app.coordinator.open(try XCTUnwrap(URL(string: phone))))
        try await until("external link choice") { choices == [.phone, .phone] }
        XCTAssertTrue(step(OnboardingNoticeViewController.self, over: app) === computer)
        XCTAssertNil(computer.presentedViewController)
        XCTAssertTrue(network.paths().isEmpty)
        XCTAssertFalse(OnboardingCache.computerSignedIn(for: id))
        XCTAssertTrue(app.coordinator.open(try XCTUnwrap(URL(string: network.requester.text))))
        try await until("approval on this step") { self.approval(over: computer).map(self.confirming) == true }
        XCTAssertEqual(choices, [.phone, .phone])
        XCTAssertNil(computer.secondary)
        XCTAssertTrue(computer.primary.isHidden)
    }

    func testRequiredSetupWaitsForServerWithoutOfferingAScan() async throws {
        let interval = OnboardingDriver.setupInterval
        OnboardingDriver.setupInterval = .milliseconds(120)
        defer { OnboardingDriver.setupInterval = interval }
        let server = Server(Self.requiredWait)
        let network = CloudNetwork()
        let app = try await launch(server, network)
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        try await until("required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let wait = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))
        XCTAssertEqual(wait.titleLabel.string, Strings.SetupWait.title)
        XCTAssertTrue(wait.primary.isHidden)
        XCTAssertNil(wait.secondary)
        XCTAssertTrue(network.paths().isEmpty)
        await server.say(#"{"gates":[],"desktopHandoff":{"state":"complete","required":false}}"#)
        try await until("released by fallback poll") { self.home(app)?.presentedViewController == nil }
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty)
    }

    func testOlderServerWithSkippedAIAddsNoLocalRequirement() async throws {
        let server = Server(Self.skippedAI)
        let app = try await launch(server, CloudNetwork())
        let id = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: id)
        let driver = try XCTUnwrap(Session.session(for: id, context: app.context)?.onboarding)
        try await until("older server answered") { driver.flow.onboarding != nil && self.home(app) != nil }
        XCTAssertNil(driver.flow.pinned)
        XCTAssertNil(driver.flow.onboarding?.gate(Onboarding.computerGate))
        XCTAssertNil(walk(over: app))
    }

    func testLegacyLinkStillChecksTheComputerAndUsesTheOpenLogin() async throws {
        let server = Server(Self.requiredWait)
        let network = CloudNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))
        XCTAssertTrue(app.coordinator.open(try XCTUnwrap(URL(string: network.requester.text))))
        try await until("the computer and its emoji") { self.approval(over: computer).map(self.confirming) == true }
        let approval = try XCTUnwrap(approval(over: computer))
        approval.view.layoutIfNeeded()
        let shown = approval.view.firstDescendant { ($0 as? StyledLabel)?.string == "Alex’s MacBook · macOS" }
        XCTAssertNotNil(shown, "the computer's name and platform")
        XCTAssertEqual((approval.view.firstDescendant { $0.accessibilityIdentifier == "computer-sign-in-emoji" } as? PairingEmojiLabel)?.string,
                       network.requester.emoji.joined(separator: " "))
        XCTAssertEqual(approval.primary.title, "They match")
        XCTAssertEqual(approval.secondary?.title, "They don’t match")
        try answersShareTheirRow(approval, app)
        try await shot(app, "computer-sign-in-confirm")
        app.window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraLarge
        try await Task.sleep(for: .milliseconds(300))
        try answersShareTheirRow(approval, app)
        try await shot(app, "computer-sign-in-confirm-large")
        app.window.traitOverrides.remove(UITraitPreferredContentSizeCategory.self)

        approval.primary.tapped()
        try await until("approved") { network.paths().contains("/v2/auth/sign-in-request/result") }
        XCTAssertEqual(network.paths(),
                       ["/v2/auth/sign-in-request/claim", "/v1/device-grants", "/v2/auth/sign-in-request/result"])
        let grant = try XCTUnwrap(network.requests.first { $0.url.path == "/v1/device-grants" })
        XCTAssertEqual(grant.url.host, URL(string: HappyCloud.api)?.host)
        XCTAssertEqual(grant.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme"), "the open server's own session")
        let result = try XCTUnwrap(network.requests.first { $0.url.path.hasSuffix("/result") })
        XCTAssertEqual(result.url.host, URL(string: HappyCloud.accounts)?.host, "the relay, never the code's host")
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty, "the approval alone cannot release a server requirement")
    }

    /// They don't match and They match: equal pills on the bottom line,
    /// They match last; where their words don't fit, They match over the other.
    private func answersShareTheirRow(_ approval: ComputerSignInViewController, _ app: App) throws {
        approval.view.layoutIfNeeded()
        let match = approval.primary, other = try XCTUnwrap(approval.secondary)
        XCTAssertEqual(match.glass, other.glass, "neither leads")
        XCTAssertEqual(match.frame.width, other.frame.width, accuracy: 0.5)
        let column = CloudStageLayout.column(size: approval.view.bounds.size, safeArea: LayoutInsets(approval.view.safeAreaInsets))
        let fit = max(match.wordsWidth, other.wordsWidth) + 16 <= (column - 12) / 2
        if fit {
            XCTAssertEqual(other.frame.minY, match.frame.minY, accuracy: 0.5)
            XCTAssertEqual(match.frame.minX - other.frame.maxX, 12, accuracy: 0.5)
        } else {
            XCTAssertEqual(other.frame.minY - match.frame.maxY, 12, accuracy: 0.5)
        }
        for button in [match, other] { XCTAssertLessThanOrEqual(button.wordsWidth, button.label.bounds.width + 0.5, "\(button.title) is whole") }
        print("ANSWERS", app.window.bounds.size, fit ? "side by side" : "stacked", match.frame, other.frame, match.wordsWidth, other.wordsWidth)
    }

    func testOlderServerWithLinkedAIGoesStraightToTeam() async throws {
        let server = Server(Self.linked)
        let app = try await launch(server, CloudNetwork())
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("on to Team") { self.step(OnboardingTeammatesViewController.self, over: app) != nil }
        XCTAssertFalse(OnboardingCache.computerSignedIn(for: acme))
    }

    /// They don't match cancels; a phone signed in from another device is
    /// told why it can't sign others in.
    func testDontMatchCancelsAndIneligibleSaysWhy() async throws {
        let server = Server(Self.requiredWait)
        let network = CloudNetwork()
        let app = try await launch(server, network)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))

        XCTAssertTrue(app.coordinator.open(try XCTUnwrap(URL(string: network.requester.text))))
        try await until("confirming") { self.approval(over: computer).map(self.confirming) == true }
        approval(over: computer)?.secondary?.tapped()
        XCTAssertEqual(approval(over: computer)?.stage, .rejected)
        try await until("cancelled") { network.paths().contains("/v2/auth/sign-in-request/cancel") }
        XCTAssertFalse(network.paths().contains("/v1/device-grants"))
        approval(over: computer)?.secondary?.tapped()
        try await until("gone") { self.approval(over: computer) == nil }

        network.grant = (403, #"{"code":"ineligible","error":"x"}"#)
        XCTAssertTrue(app.coordinator.open(try XCTUnwrap(URL(string: network.requester.text))))
        try await until("confirming again") { self.approval(over: computer).map(self.confirming) == true }
        approval(over: computer)?.primary.tapped()
        try await until("refused") { if case .failed = self.approval(over: computer)?.stage { true } else { false } }
        XCTAssertEqual(approval(over: computer)?.bodyLabel.string,
                       "This phone’s sign-in came from another device, so it can’t sign in other devices. Sign in on your computer directly.")
        try await shot(app, "computer-sign-in-ineligible")
        XCTAssertFalse(network.paths().contains("/v2/auth/sign-in-request/result"))
        XCTAssertFalse(OnboardingCache.computerSignedIn(for: acme))
    }

    /// acme open, globex being set up, the code scanned outside its chat:
    /// `chats` are the open chats the account's list names, nil: not read;
    /// `elsewhere`: globex isn't signed in to on this phone.
    /// `second`: acme is signed in to as a second member too, `u2`, with these people kept.
    /// `globexOpen`: globex is the one open.
    private func scannedOutsideTheChat(chats: [String]?, elsewhere: Bool = false, second: [TeamUser]? = nil, globexOpen: Bool = false) async throws -> (App, CloudNetwork, ComputerSignInViewController, UIViewController) {
        let network = CloudNetwork()
        let app = try await launch(Server(#"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#), network)
        let acme = try await signedIn(to: "acme", app)
        let globex = elsewhere ? nil : try await signedIn(to: "globex", app)
        if let second {
            let id = try await signedIn(to: "acme", app, user: "u2", sub: "kim")
            let folder = try XCTUnwrap(OfflineFile.directory(for: id))
            addTeardownBlock { OfflineFile.remove(id) }
            let people = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(second))
            try await Task.detached {
                let storage = try SyncStorage(url: folder.appendingPathComponent("direct.sqlite"))
                try await storage.commit(.init(value: people, cursor: nil), named: "users")
                try await storage.close()
            }.value
        }
        try await app.account.switchAccount(to: globexOpen ? try XCTUnwrap(globex) : acme)
        try await until("the open server's home") { self.home(app) != nil && self.home(app)?.presentedViewController == nil }
        let home = try XCTUnwrap(home(app))
        network.servers = chats.map { CloudNetwork.list(["acme", "globex"], chats: $0) }
        CloudScreens.account = CloudAccount.preview(token: "account", http: network)
        await HappyScan.open(network.requester.text, intent: .connect, context: app.context, on: home, start: .scan)
        try await until("confirming") { self.approval(over: home).map(self.confirming) == true }
        let approval = try XCTUnwrap(approval(over: home))
        approval.view.layoutIfNeeded()
        return (app, network, approval, home)
    }

    private func serverButton(_ approval: ComputerSignInViewController) throws -> UIButton {
        try XCTUnwrap(approval.view.firstDescendant { $0.accessibilityIdentifier == "computer-sign-in-server" } as? UIButton)
    }

    func testAScanOutsideTheChatGoesToTheServerBeingSetUpNotTheOpenOne() async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(chats: ["globex"])
        XCTAssertEqual(try serverButton(approval).configuration?.title, "It will be signed in to New server as you.")
        XCTAssertTrue(approval.primary.isEnabled)
        try await shot(app, "computer-sign-in-new-server")
        approval.primary.tapped()
        try await until("Finish on your computer") { approval.stage == .done }
        let grant = try XCTUnwrap(network.requests.first { $0.url.path == "/v1/device-grants" })
        XCTAssertEqual(grant.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "globex"))
        XCTAssertEqual(grant.headers["Happy-Onboarding"], "pair", "as the chat's own card asks")
    }

    func testWithNoChatOpenItIsTheOpenServersAndSaysSo() async throws {
        let (_, network, approval, _) = try await scannedOutsideTheChat(chats: [])
        XCTAssertTrue(try XCTUnwrap(serverButton(approval).configuration?.title).contains("acme"))
        approval.primary.tapped()
        try await until("Finish on your computer") { approval.stage == .done }
        XCTAssertEqual(network.requests.first { $0.url.path == "/v1/device-grants" }?.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme"))
    }

    private func pick(_ name: String, _ approval: ComputerSignInViewController) throws {
        try XCTUnwrap(serverButton(approval).menu?.children.compactMap { $0 as? UIAction }.first { $0.title.contains(name) }).performWithSender(nil, target: nil)
    }

    private func approves(_ approval: ComputerSignInViewController, for name: String, _ network: CloudNetwork) async throws {
        XCTAssertTrue(approval.primary.isEnabled)
        approval.primary.tapped()
        try await until("Finish on your computer") { approval.stage == .done }
        XCTAssertEqual(network.requests.first { $0.url.path == "/v1/device-grants" }?.headers["Authorization"], "Bearer " + CloudNetwork.token(for: name))
    }

    /// No server is assumed: They match does nothing until one is picked.
    private func mustPick(_ line: String, _ approval: ComputerSignInViewController, _ network: CloudNetwork) async throws {
        XCTAssertEqual(try serverButton(approval).configuration?.title, line)
        XCTAssertGreaterThanOrEqual(try serverButton(approval).frame.height, 44)
        XCTAssertFalse(approval.primary.isEnabled)
        approval.primary.tapped()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(confirming(approval), "nothing approved without a server")
        XCTAssertFalse(network.paths().contains("/v1/device-grants"))
    }

    func testTwoChatsOpenWaitsForThePersonsPick() async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(chats: ["acme", "globex"])
        XCTAssertEqual(try serverButton(approval).menu?.children.count, 2)
        try await mustPick("Choose which server to sign it in to", approval, network)
        try await shot(app, "computer-sign-in-choose-server")
        try pick("globex", approval)
        try await approves(approval, for: "globex", network)
    }

    /// As after a launch: no account session, so whose chat is open isn't known.
    func testTheListUnreadItIsTheOpenServersNamedAndNeedsNoChoice() async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(chats: nil)
        XCTAssertEqual(try serverButton(approval).configuration?.title, "It will be signed in to @acme as you.")
        XCTAssertEqual(try serverButton(approval).menu?.children.count, 2)
        try await shot(app, "computer-sign-in-open-server")
        try await approves(approval, for: "acme", network)
    }

    func testTheListUnreadThePersonMayStillPickAnother() async throws {
        let (_, network, approval, _) = try await scannedOutsideTheChat(chats: nil)
        try pick("globex", approval)
        try await approves(approval, for: "globex", network)
    }

    private func ticked(_ approval: ComputerSignInViewController) throws -> [String] {
        try serverButton(approval).menu?.children.compactMap { $0 as? UIAction }.filter { $0.state == .on }.map(\.title) ?? []
    }

    /// Two members' sign-ins to one server: each says whose it is, one is
    /// ticked, and the one picked is the one granted with.
    func testTwoAccountsOnOneServerAreToldApart() async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(
            chats: nil, second: [TeamUser(id: "u1", name: "Sam Lee"), TeamUser(id: "u2", name: "Kim Ito")])
        XCTAssertEqual(try serverButton(approval).configuration?.title, "It will be signed in to @acme · Sam Lee as you.")
        XCTAssertEqual(Set(try serverButton(approval).menu?.children.map(\.title) ?? []), ["@acme · Sam Lee", "@acme · Kim Ito", "@globex"])
        XCTAssertEqual(try ticked(approval), ["@acme · Sam Lee"])
        try pick("Kim Ito", approval)
        XCTAssertEqual(try serverButton(approval).configuration?.title, "It will be signed in to @acme · Kim Ito as you.")
        XCTAssertEqual(try ticked(approval), ["@acme · Kim Ito"])
        try await shot(app, "computer-sign-in-two-accounts")
        approval.primary.tapped()
        try await until("Finish on your computer") { approval.stage == .done }
        XCTAssertEqual(network.requests.first { $0.url.path == "/v1/device-grants" }?.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme", sub: "kim"))
    }

    private static let openFirst = "Open the account you want first, then scan again."

    private func rows(_ approval: ComputerSignInViewController) throws -> [UIAction] {
        try serverButton(approval).menu?.children.compactMap { $0 as? UIAction } ?? []
    }

    /// Two accounts here read "@acme"`whose`: only the open one is offered, and said to be it.
    private func onlyTheOpenOne(_ whose: String, second: [TeamUser], shot name: String? = nil) async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(chats: nil, second: second)
        XCTAssertEqual(try serverButton(approval).configuration?.title, "It will be signed in to @acme\(whose) (open account) as you.")
        XCTAssertEqual(try rows(approval).map(\.title), ["@acme\(whose) (open account)", "@globex"])
        XCTAssertEqual(try ticked(approval), ["@acme\(whose) (open account)"])
        if let name { try await shot(app, name) }
        try await approves(approval, for: "acme", network)
    }

    func testOfTwoAccountsOfOneNameOnlyTheOpenOneIsOffered() async throws {
        try await onlyTheOpenOne(" · Sam Lee", second: [TeamUser(id: "u1", name: "Sam Lee"), TeamUser(id: "u2", name: "Sam Lee")])
    }

    func testOfTwoAccountsWithNoNamesKeptOnlyTheOpenOneIsOffered() async throws {
        try await onlyTheOpenOne("", second: [], shot: "computer-sign-in-open-account")
    }

    /// Setup chats going on, on a server with two accounts that read the same: the same rule.
    func testWithTwoChatsOpenOnlyTheOpenAccountOfTheSameNameIsOffered() async throws {
        let (_, network, approval, _) = try await scannedOutsideTheChat(chats: ["acme", "globex"], second: [])
        try await mustPick("Choose which server to sign it in to", approval, network)
        XCTAssertEqual(Set(try rows(approval).map(\.title)), ["New server · @acme (open account)", "New server · @globex"])
        try pick("@acme", approval)
        try await approves(approval, for: "acme", network)
    }

    /// Neither open: neither can be picked; the one then opened is, once scanned for again.
    func testOfTwoAccountsOfOneNameNeitherOpenNoneIsOfferedUntilOneIsOpened() async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(chats: ["acme"], second: [], globexOpen: true)
        try await mustPick(Self.openFirst, approval, network)
        let row = try XCTUnwrap(rows(approval).first { $0.title == "New server" })
        XCTAssertTrue(row.attributes.contains(.disabled))
        XCTAssertEqual(row.subtitle, Self.openFirst)
        XCTAssertEqual(try rows(approval).map(\.title), ["@globex", "New server"])
        try await shot(app, "computer-sign-in-open-first")
        approval.secondary?.tapped()
        try await until("cancelled") { network.paths().last == "/v2/auth/sign-in-request/cancel" }
        approval.secondary?.tapped()
        try await until("put away") { self.approval(over: self.home(app)) == nil && self.home(app)?.presentedViewController == nil }
        try await opensAndScansAgain(app, network, "New server (open account)")
    }

    /// The server the only one here, nothing open: said before the code is claimed, so it stays good to scan again.
    func testWithNothingOpenTheOnlyServersAccountsOfOneNameAskToOpenOne() async throws {
        let network = CloudNetwork()
        let app = try await launch(Server(#"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#), network)
        app.account.agentConnections.open(nil)
        for (user, sub) in [("u1", "alex"), ("u2", "kim")] {
            _ = try await signedIn(to: "acme", app, user: user, sub: sub, select: false)
        }
        CloudScreens.account = CloudAccount.preview(token: "account", http: network)
        let top = try XCTUnwrap(app.navigation.topViewController)
        try await askedToOpenFirst(app, network, on: top)
        try await opensAndScansAgain(app, network, "@acme (open account)")
    }

    /// One of the two signed out: the other still can't be told from it, so it isn't offered in its place.
    func testASignedOutAccountOfTheSameNameStillCounts() async throws {
        let network = CloudNetwork()
        let app = try await launch(Server(#"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#), network)
        app.account.agentConnections.open(nil)
        for (user, sub) in [("u1", "alex"), ("u2", "kim")] {
            _ = try await signedIn(to: "acme", app, user: user, sub: sub, select: false)
        }
        let first = try XCTUnwrap(app.connections.accounts.first { app.connections.userId(for: $0.id) == "u1" }).id
        await app.connections.sessionEnded(first)
        XCTAssertTrue(app.connections.signedOut(first))
        CloudScreens.account = CloudAccount.preview(token: "account", http: network)
        let top = try XCTUnwrap(app.navigation.topViewController)
        try await askedToOpenFirst(app, network, on: top)
        try await opensAndScansAgain(app, network, "@acme (open account)")
    }

    /// From the start screen, which first asks whether to go on to a computer's code.
    private func askedToOpenFirst(_ app: App, _ network: CloudNetwork, on top: UIViewController) async throws {
        let original = OnboardingScan.confirm
        defer { OnboardingScan.confirm = original }
        OnboardingScan.confirm = { destination, _ in destination == .computer }
        await HappyScan.open(network.requester.text, intent: .connect, context: app.context, on: top, start: .scan)
        try await until("said") { self.approval(over: top)?.stage == .failed(Self.openFirst) }
        XCTAssertTrue(network.paths().isEmpty)
        try await shot(app, "computer-sign-in-open-first-only-server")
        try XCTUnwrap(approval(over: top)).secondary?.tapped()
        try await until("put away") { top.presentedViewController == nil }
    }

    /// The second account opened, as the switcher and Your servers open one, and the code scanned again.
    private func opensAndScansAgain(_ app: App, _ network: CloudNetwork, _ name: String) async throws {
        let second = try XCTUnwrap(app.connections.accounts.first { app.connections.userId(for: $0.id) == "u2" }).id
        let left = self.home(app)
        try await app.account.switchAccount(to: second)
        try await until("its home") {
            guard let home = self.home(app), home !== left else { return false }
            return app.connections.activeID == second && home.presentedViewController == nil && home.viewIfLoaded?.window != nil
        }
        let home = try XCTUnwrap(home(app))
        await HappyScan.open(network.requester.text, intent: .connect, context: app.context, on: home, start: .scan)
        try await until("confirming") { self.approval(over: home).map(self.confirming) == true }
        let again = try XCTUnwrap(approval(over: home))
        XCTAssertEqual(try serverButton(again).configuration?.title, "It will be signed in to \(name) as you.")
        again.primary.tapped()
        try await until("Finish on your computer") { again.stage == .done }
        XCTAssertEqual(network.requests.first { $0.url.path == "/v1/device-grants" }?.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme", sub: "kim"))
    }

    /// Two servers called the same say their addresses.
    func testTwoServersOfOneNameAreToldApart() async throws {
        let kept = UserDefaults.standard.dictionary(forKey: "happy.cloud.titles.v1")
        defer { UserDefaults.standard.set(kept, forKey: "happy.cloud.titles.v1") }
        for name in ["acme", "globex"] { OnboardingCache.keepTitle("Studio", for: HappyCloud.server(named: name)) }
        let (_, network, approval, _) = try await scannedOutsideTheChat(chats: nil)
        XCTAssertEqual(try serverButton(approval).configuration?.title, "It will be signed in to Studio · @acme as you.")
        XCTAssertEqual(try ticked(approval), ["Studio · @acme"])
        try pick("Studio · @globex", approval)
        XCTAssertEqual(try ticked(approval), ["Studio · @globex"])
        try await approves(approval, for: "globex", network)
    }

    func testAServerBeingSetUpButNotSignedInToHereIsSaidToBeMissing() async throws {
        let (app, network, approval, _) = try await scannedOutsideTheChat(chats: ["globex"], elsewhere: true)
        try await mustPick("Your new server isn’t listed. Scan from its chat, or choose another.", approval, network)
        try await shot(app, "computer-sign-in-unlisted-server")
        try pick("acme", approval)
        try await approves(approval, for: "acme", network)
    }

    /// The app's download code says so from the computer step too, and signs nothing in.
    func testTheDownloadCodeOnTheComputerStepSaysSo() async throws {
        let network = CloudNetwork()
        let app = try await launch(Server(Self.requiredWait), network)
        let acme = try await signedIn(to: "acme", app)
        try await app.account.switchAccount(to: acme)
        try await until("required wait") { self.step(OnboardingNoticeViewController.self, over: app) != nil }
        let computer = try XCTUnwrap(step(OnboardingNoticeViewController.self, over: app))
        await HappyScan.open("https://link.happy.engineering/download", intent: .addAccount, context: app.context, on: computer, start: .openedLink)
        try await until("the download code's alert") { (computer.presentedViewController as? UIAlertController)?.title == Strings.Scan.downloadCodeTitle }
        XCTAssertTrue(network.paths().isEmpty)
        computer.dismiss(animated: false)
    }

    /// Entered or scanned anywhere else, the code goes to the server on
    /// screen; with none, it says so and claims nothing.
    func testAnyScanApprovesForTheServerOnScreenOrSaysThereIsNone() async throws {
        let network = CloudNetwork()
        let app = try await launch(Server(#"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#), network)
        let top = try XCTUnwrap(app.navigation.topViewController)
        let original = OnboardingScan.confirm
        defer { OnboardingScan.confirm = original }
        OnboardingScan.confirm = { destination, _ in
            XCTAssertEqual(destination, .computer)
            return true
        }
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
        let bottom = done.primary.convert(done.primary.bounds, to: done.view).maxY
        XCTAssertEqual(bottom, max(done.view.bounds.height, done.scroll.contentSize.height) - CloudStageLayout.bottomLine(safeBottom: done.view.safeAreaInsets.bottom), accuracy: 1, "alone on the bottom line")
        try await shot(app, "computer-sign-in-done")
        XCTAssertEqual(network.requests.first { $0.url.path == "/v1/device-grants" }?.headers["Authorization"], "Bearer " + CloudNetwork.token(for: "acme"))
        XCTAssertFalse(OnboardingCache.computerSignedIn(for: acme), "only onboarding's step is kept")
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
