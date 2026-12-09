#if canImport(UIKit)
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// Happy Cloud's API and its servers: each answer by `METHOD path` (or by
/// `METHOD url`, which wins), and any path held until released.
private actor CoverCloud: HTTPTransport {
    private(set) var requests: [HTTPRequest] = []
    private var answers: [String: (Int, String)] = [:]
    private var held: Set<String> = []
    private var waiting: [String: [CheckedContinuation<Void, Never>]] = [:]

    func answer(_ request: String, _ status: Int, _ body: String) { answers[request] = (status, body) }
    func hold(_ request: String) { held.insert(request) }
    func release(_ request: String) {
        held.remove(request)
        waiting.removeValue(forKey: request)?.forEach { $0.resume() }
    }
    func count(_ request: String) -> Int { requests.filter { "\($0.method) \($0.url.path)" == request }.count }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let path = "\(request.method) \(request.url.path)"
        let (status, body) = answers["\(request.method) \(request.url.absoluteString)"] ?? answers[path] ?? (404, #"{"code":"not_found","error":"Not found."}"#)
        if held.contains(path) { await withCheckedContinuation { waiting[path, default: []].append($0) } }
        return HTTPResponse(status: status, body: Data(body.utf8))
    }
}

/// A cloud server's daemon: ready, and nothing more.
private actor CoverDaemon: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        HTTP1Response(status: 200, body: Data((path == "/v0/health" ? #"{"ready":true}"# : "{}").utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() async {}
}

/// The connect flow's screen covered by something presented over it, and
/// put away by a link, in an app where presentations run: a kept
/// waitlisted server's own screen, as the switcher's row presents it
/// (`CloudScreens.presentWaitlist`).
@MainActor
final class HostedCloudFlowCoverTests: XCTestCase {
    private var cloud = CoverCloud()
    private var context: AppContext!
    private var driver: CloudFlowDriver!
    private var host: UIViewController!

    override func setUp() async throws {
        try await super.setUp()
        cloud = CoverCloud()
        let cloud = cloud, daemon = CoverDaemon()
        let accounts = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in daemon }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        accounts.agentConnections.tokens = OAuthTokenClient(http: cloud)
        context = AppContext(account: accounts, variant: .preview, version: "test")
        driver = CloudScreens.driver(for: context)
        driver.makeFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        host = UIViewController()
        let window = hostedKeyWindow(in: scene, root: host)
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
    }

    override func tearDown() async throws {
        driver.offScreen()
        CloudScreens.account = nil
        let connections = context.account.agentConnections
        for connection in connections.accounts {
            Session.forget(connection.id)
            try? await connections.remove(connection.id)
        }
        CloudScreens.waitlistEmails = [:]
        try await super.tearDown()
    }

    private var connections: AgentConnections { context.account.agentConnections }

    private func origin(_ name: String) -> String { HappyCloud.server(named: name) }

    private func token(for audience: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": audience, "sub": "steve"]) + ".c2ln"
    }

    private func says(_ name: String, _ access: String) async {
        await cloud.answer("GET \(origin(name))/v0/server/access", 200, #"{"access":"\#(access)"}"#)
    }

    private func until(_ what: String, seconds: Double = 5, _ done: () async -> Bool) async {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while ContinuousClock.now < deadline {
            if await done() { return }
            try? await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what); the flow is on \(driver.screen)")
    }

    private func quiet() async { try? await Task.sleep(for: .milliseconds(400)) }

    /// A waitlisted server kept on this phone, as a reservation keeps it.
    private func keep(_ name: String) async throws -> String {
        await says(name, "waitlisted")
        let origin = origin(name)
        let access = OAuthAccess(token: token(for: origin + "/"), expiresAt: Date().addingTimeInterval(3600))
        let method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "r-\(name)", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let signedIn = try driver.makeFlow(origin).keptWaitlisted(access: access, grant: grant)
        return try await context.account.addServer(signedIn, open: false, waitlisted: true).id
    }

    /// Its screen, presented from the switcher's row and at rest: asked
    /// once as it opens, still waitlisted.
    private func present(_ id: String) async throws -> (CloudAccessNavigationController, CloudWaitlistViewController) {
        CloudScreens.presentWaitlist(for: id, context: context, over: host)
        let presented = try XCTUnwrap(host.presentedViewController as? CloudAccessNavigationController)
        let waitlist = try XCTUnwrap(presented.topViewController as? CloudWaitlistViewController)
        await until("on screen, asked, at rest") {
            guard presented.transitionCoordinator == nil, waitlist.viewIfLoaded?.window != nil else { return false }
            if case .reserved(nil, _, nil) = driver.screen { return await cloud.count("GET /v0/server/access") >= 1 }
            return false
        }
        return (presented, waitlist)
    }

    /// Finding 9. A link puts the kept server's sheet away whole (the
    /// coordinator dismisses what is presented, unanimated) while its
    /// server is being asked: the flow is off screen with it, and the
    /// server then letting the account in opens nothing.
    func testAKeptServersSheetPutAwayByALinkOpensNothing() async throws {
        let kept = try await keep("hello")
        let (presented, _) = try await present(kept)
        await cloud.hold("GET /v0/server/access")
        await says("hello", "active")
        driver.send(.tick)
        await until("asked again") { await cloud.count("GET /v0/server/access") == 2 }

        // The link: what is presented goes (`AppCoordinator.linkHost`).
        host.dismiss(animated: false)
        await until("its sheet gone") { host.presentedViewController == nil && presented.presentingViewController == nil }
        guard case .closed = driver.screen else { return XCTFail("the flow outlived its sheet: \(driver.screen)") }

        await cloud.release("GET /v0/server/access")
        await quiet()
        guard case .closed = driver.screen else { return XCTFail("the late answer brought the flow back: \(driver.screen)") }
        XCTAssertNil(connections.activeID, "the server opened after its sheet was put away")
        XCTAssertTrue(connections.isWaitlisted(kept))
    }

    /// Finding 4. An alert over the kept server's screen while the server
    /// is asked: its answer, let in, waits under the alert. Nothing signs
    /// in or opens until the alert is put away; then the server opens.
    func testAnAnswerWaitsUnderAnAlert() async throws {
        let kept = try await keep("hello")
        let (presented, waitlist) = try await present(kept)
        await cloud.hold("GET /v0/server/access")
        await says("hello", "active")
        driver.send(.tick)
        await until("asked again") { await cloud.count("GET /v0/server/access") == 2 }

        let alert = UIAlertController(title: "Over the waitlist", message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        waitlist.present(alert, animated: false)
        await until("the alert up") { presented.presentedViewController === alert }
        await cloud.release("GET /v0/server/access")
        await quiet()
        guard case .reserved(nil, _, _?) = driver.screen else { return XCTFail("the answer was taken under the alert: \(driver.screen)") }
        XCTAssertNil(connections.activeID)
        XCTAssertTrue(connections.isWaitlisted(kept))

        alert.dismiss(animated: false)
        await until("the server open, the alert gone") { connections.activeID == kept }
        XCTAssertFalse(connections.isWaitlisted(kept))
    }
}
#endif
