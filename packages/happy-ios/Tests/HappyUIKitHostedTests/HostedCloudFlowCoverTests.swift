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
        XCTAssertTrue(connections.isWaitlisted(kept), "an answer nobody took let the server in")
        XCTAssertFalse(context.account.accounts.contains { $0.id == kept }, "switchable on an answer nobody took")

        // The app's own recheck (the foreground, a push) lets the person in all the same.
        let admitted = await connections.recheckWaitlisted()
        XCTAssertEqual(admitted, [kept])
        XCTAssertFalse(connections.isWaitlisted(kept))
        await context.account.setShowsAgentConnections(true)
        XCTAssertTrue(context.account.accounts.contains { $0.id == kept }, "let in, and not switchable")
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
        XCTAssertTrue(connections.isWaitlisted(kept), "the held answer let the server in under the alert")

        alert.dismiss(animated: false)
        await until("the server open, the alert gone") { connections.activeID == kept }
        XCTAssertFalse(connections.isWaitlisted(kept))
    }

    // MARK: What the reviews of the clients asked of the driver

    private static func find(_ id: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == id { return view }
        for child in view.subviews { if let found = find(id, in: child) { return found } }
        return nil
    }

    /// A kept server's own sign-in ended while its screen is open: its ask
    /// answers `failed`, never `expired`; no token is asked for it and the
    /// account signed in stays. The screen shows it signed out, Sign In
    /// over the waitlist; Sign In puts the sheet away and brings Happy
    /// Cloud's sign-in up where it was.
    func testAKeptServersEndedSignInIsShownSignedOutAndSignsNobodyOut() async throws {
        let account = CloudAccount.preview(token: "account", http: cloud)
        CloudScreens.account = account
        let kept = try await keep("hello")
        let (presented, waitlist) = try await present(kept)
        await connections.sessionEnded(kept)
        XCTAssertTrue(connections.signedOut(kept))
        driver.send(.tick)
        await until("shown signed out") { waitlist.signedOutView != nil }
        // Asked again on the next tick, as any failure is.
        guard case .reserved(nil, _, _) = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertTrue(CloudScreens.account === account, "the account was signed out for the server's own sign-in")
        let tokens = await cloud.count("POST /v1/servers/hello/token")
        XCTAssertEqual(tokens, 0, "a token was asked for the server on its own")

        try XCTUnwrap(waitlist.signedOutView).button.sendActions(for: .primaryActionTriggered)
        await until("Happy Cloud's sign-in where the sheet was") {
            presented.presentingViewController == nil && host.presentedViewController is CloudNavigationController
        }
        // Happy Cloud's own flow, the account still signed in: its list being read.
        switch driver.screen {
        case .loading, .list, .loadFailed: break
        default: XCTFail("\(driver.screen)")
        }
    }

    /// The whole way back for a server both waitlisted and signed out:
    /// its row opens Happy Cloud's sign-in, the person signs in again, the
    /// list has the server, and its tap keeps it again in the same row:
    /// its waitlist, signed in.
    func testAWaitlistedServerSignedOutIsSignedInAgainToItsWaitlist() async throws {
        let kept = try await keep("hello")
        await connections.sessionEnded(kept)
        XCTAssertTrue(connections.signedOut(kept))
        let origin = origin("hello")
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[{"id":"hello","name":"hello","url":"\#(origin)/","role":"owner"}],"server_waitlist":true,"account":{"id":"a1","name":"Alex","email":"alex@example.com"}}"#)
        await cloud.answer("POST /v1/servers/hello/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600,"refresh_token":"r2-hello"}"#)

        // The switcher's row: the server signed out, Happy Cloud's sign-in.
        CloudScreens.presentWaitlist(for: kept, context: context, over: host)
        await until("Happy Cloud's sign-in") {
            (host.presentedViewController as? CloudNavigationController)?.topViewController is CloudWelcomeViewController
        }
        let sheet = try XCTUnwrap(host.presentedViewController as? CloudNavigationController)
        let welcome = try XCTUnwrap(sheet.topViewController as? CloudWelcomeViewController)
        await until("the welcome at rest") { sheet.transitionCoordinator == nil && welcome.viewIfLoaded?.window != nil }

        // Signed in again: the list, with the server.
        await CloudScreens.signedIn(CloudAccount.preview(token: "account", http: cloud), method: nil, context: context, from: welcome)
        await until("the list") { sheet.topViewController is CloudServersViewController && sheet.transitionCoordinator == nil }
        let list = try XCTUnwrap(sheet.topViewController as? CloudServersViewController)
        await until("its row") { Self.find("cloud-server-hello", in: list.view) != nil }
        try XCTUnwrap(Self.find("cloud-server-hello", in: list.view) as? CloudServerRow).tapped()

        // Kept again, in the same row: its waitlist, signed in.
        await until("its waitlist") {
            guard case .reserved(_?, _, _) = driver.screen else { return false }
            return (sheet.topViewController as? CloudWaitlistViewController)?.connection != nil
        }
        let waitlist = try XCTUnwrap(sheet.topViewController as? CloudWaitlistViewController)
        XCTAssertEqual(waitlist.connection, kept, "kept again in another row")
        XCTAssertFalse(connections.signedOut(kept))
        XCTAssertTrue(connections.isWaitlisted(kept))
        XCTAssertEqual(connections.accounts.map(\.id), [kept])
        XCTAssertNil(waitlist.signedOutView)
    }

    /// Taking the cover away and putting the next screen up is one move:
    /// a step replacing the flow's screen once the alert over it has gone
    /// (`CloudScreens.replace`) keeps the flow covered in between, so the
    /// held answer isn't let go by a screen the person never saw.
    func testTheCoverGoingAndTheNextScreenComingAreOneMove() async throws {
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
        await until("the answer held") { driver.runner.holding }

        let next = UIViewController()
        CloudScreens.replace(from: waitlist, with: next)
        var between: (covered: Bool, holding: Bool)?
        alert.dismiss(animated: false) { between = (self.driver.covered, self.driver.runner.holding) }
        await until("the alert gone") { between != nil }
        XCTAssertEqual(between?.covered, true, "the flow's screen was on top between the alert and the next screen")
        XCTAssertEqual(between?.holding, true)
        await until("the next screen up") { presented.topViewController === next && presented.transitionCoordinator == nil }
        await quiet()
        guard case .reserved(nil, _, _?) = driver.screen else { return XCTFail("the answer was let go in between: \(driver.screen)") }
        XCTAssertNil(connections.activeID, "\(kept) opened in between")
        XCTAssertTrue(connections.isWaitlisted(kept), "the held answer let the server in")
    }

    /// A waitlisted server kept on the phone is in Settings' accounts
    /// card as well as the switcher: a tap shows its waitlist, and its
    /// hold signs it out, so a kept row is never shown with no way to
    /// remove it.
    func testAKeptWaitlistedServerCanBeRemovedInSettings() async throws {
        let kept = try await keep("hello")
        // Beside a server in use, so Settings has a profile to show.
        let origin = origin("acme")
        let access = OAuthAccess(token: token(for: origin + "/"), expiresAt: Date().addingTimeInterval(3600))
        let method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "r-acme", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let usable = try await context.account.addServer(driver.makeFlow(origin).keptWaitlisted(access: access, grant: grant), open: false).id
        await context.account.setShowsAgentConnections(true)
        XCTAssertFalse(connections.isWaitlisted(usable))

        let settings = SettingsViewController(context: context, computer: nil)
        let navigation = UINavigationController(rootViewController: settings)
        host.present(navigation, animated: false)
        await until("its row in the accounts card") { settings.shownRow("waitlist:\(kept)") != nil }
        let row = try XCTUnwrap(settings.shownRow("waitlist:\(kept)"))
        XCTAssertEqual(row.title, "@hello")
        XCTAssertEqual(row.subtitle, Strings.AccountSwitcher.waitlist)
        XCTAssertNotNil(row.action, "a tap shows nothing")
        XCTAssertEqual(row.menu.map(\.title), [Strings.signOut])

        // Signed out, as its hold's Sign out does once confirmed.
        settings.signOut(kept, direct: true)
        await until("gone from the phone") { !connections.accounts.contains { $0.id == kept } }
        await until("gone from the card") { settings.shownRow("waitlist:\(kept)") == nil }
        XCTAssertTrue(connections.accounts.contains { $0.id == usable }, "another server went with it")
    }
}
#endif
