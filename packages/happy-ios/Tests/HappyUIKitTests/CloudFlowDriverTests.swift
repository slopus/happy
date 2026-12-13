#if canImport(UIKit)
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// Happy Cloud's accounts API and its servers, as the connect flow calls
/// them: each request kept, each answer given by `METHOD path` (or by
/// `METHOD url`, which wins), and any path held until released.
private actor FlowCloud: HTTPTransport {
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

    /// The paths asked, in order, with their methods.
    var asked: [String] { requests.map { "\($0.method) \($0.url.path)" } }
    func count(_ request: String) -> Int { asked.filter { $0 == request }.count }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let path = "\(request.method) \(request.url.path)"
        // What it answers is what the API said when it was asked, however late it arrives.
        let (status, body) = answers["\(request.method) \(request.url.absoluteString)"] ?? answers[path] ?? (404, #"{"code":"not_found","error":"Not found."}"#)
        if held.contains(path) { await withCheckedContinuation { waiting[path, default: []].append($0) } }
        return HTTPResponse(status: status, body: Data(body.utf8))
    }
}

/// A cloud server's daemon: ready, and nothing more, unless told; any
/// `METHOD path` held until released.
private actor FlowDaemon: AgentTransport {
    private(set) var requests: [String] = []
    private var held: Set<String> = []
    private var waiting: [String: [CheckedContinuation<Void, Never>]] = [:]

    func hold(_ request: String) { held.insert(request) }
    func release(_ request: String) {
        held.remove(request)
        waiting.removeValue(forKey: request)?.forEach { $0.resume() }
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let request = "\(method) \(path)"
        requests.append(request)
        if held.contains(request) { await withCheckedContinuation { waiting[request, default: []].append($0) } }
        return HTTP1Response(status: 200, body: Data((path == "/v0/health" ? #"{"ready":true}"# : "{}").utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() async {}
}

/// The connect flow on the phone (`CloudFlowDriver`), end to end against a
/// fake network: the real screens in a real navigation stack, driven by
/// the taps a person makes. One test per path the flow promises; the
/// model itself is checked against its vectors (`CloudFlowVectorsTests`).
@MainActor
final class CloudFlowDriverTests: XCTestCase {
    private var window: UIWindow?
    private var cloud = FlowCloud()
    private var daemon = FlowDaemon()
    private var context: AppContext!
    private var driver: CloudFlowDriver!
    private var navigation: UINavigationController!
    private var start: UIViewController!
    private var account: CloudAccount!

    private typealias Model = CloudFlowDriver.Model

    override func setUp() async throws {
        try await super.setUp()
        cloud = FlowCloud()
        daemon = FlowDaemon()
        let cloud = cloud, daemon = daemon
        let accounts = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in daemon }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        accounts.agentConnections.tokens = OAuthTokenClient(http: cloud)
        context = AppContext(account: accounts, variant: .preview, version: "test")
        driver = CloudScreens.driver(for: context)
        driver.makeFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        account = CloudAccount.preview(token: "account", http: cloud)
        start = UIViewController()
        navigation = UINavigationController(rootViewController: start)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        self.window = window
        // Every sign-in the server answers: a member it knows.
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
    }

    override func tearDown() async throws {
        driver.offScreen()
        CloudScreens.account = nil
        let connections = context.account.agentConnections
        for connection in connections.accounts {
            Session.forget(connection.id)
            try? await connections.remove(connection.id)
        }
        OnboardingPresenter.created = []
        OnboardingPresenter.serverPictures = [:]
        OnboardingPresenter.joins = [:]
        CloudScreens.waitlistEmails = [:]
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    // MARK: The fake network

    private func origin(_ name: String) -> String { HappyCloud.server(named: name) }

    private func server(_ name: String) -> String {
        #"{"id":"\#(name)","name":"\#(name)","url":"\#(origin(name))/","role":"owner"}"#
    }

    /// `GET /v1/servers`: the list, the waitlist's setting and the account, in one answer.
    private func lists(_ names: [String], waitlist: Bool = false) async {
        let body = #"{"servers":[\#(names.map(server).joined(separator: ","))],"server_waitlist":\#(waitlist),"account":{"id":"a1","email":"alex@example.com"}}"#
        await cloud.answer("GET /v1/servers", 200, body)
    }

    /// An access token for `audience`, as the accounts service issues one: unsigned.
    private func token(for audience: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": audience, "sub": "steve"]) + ".c2ln"
    }

    /// The server `name` exists: making it answers 201, its token is
    /// issued, and it says `access` to whoever asks.
    private func serves(_ name: String, _ access: String) async {
        await cloud.answer("POST /v1/servers", 201, #"{"server":\#(server(name))}"#)
        await cloud.answer("POST /v1/servers/\(name)/token", 200, #"{"access_token":"\#(token(for: origin(name) + "/"))","token_type":"Bearer","expires_in":3600,"refresh_token":"r-\#(name)"}"#)
        await says(name, access)
    }

    private func says(_ name: String, _ access: String) async {
        await cloud.answer("GET \(origin(name))/v0/server/access", 200, #"{"access":"\#(access)"}"#)
    }

    // MARK: Driving

    private func settle(_ what: String = "", until done: () async -> Bool) async {
        for _ in 0..<300 {
            if await done() { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never settled: \(what); the flow is on \(driver.screen), the stack \(stack)")
    }

    /// Nothing more comes: what was to happen has.
    private func quiet() async {
        try? await Task.sleep(for: .milliseconds(250))
    }

    private var top: UIViewController? { navigation.topViewController }
    private var stack: [String] { navigation.viewControllers.map { $0 === start ? "Start" : String(describing: type(of: $0)).replacingOccurrences(of: "ViewController", with: "").replacingOccurrences(of: "Cloud", with: "") } }
    private var connections: AgentConnections { context.account.agentConnections }

    /// Happy Cloud opened, signed in: the flow's first screen, pushed over the first screen.
    private func open() {
        CloudScreens.account = account
        navigation.pushViewController(CloudScreens.first(context: context), animated: false)
    }

    private func on<T: UIViewController>(_ type: T.Type) async throws -> T {
        await settle("\(type) on top") { top is T && navigation.transitionCoordinator == nil }
        return try XCTUnwrap(top as? T, "\(stack)")
    }

    private func row(_ name: String, in list: CloudServersViewController) async throws -> CloudServerRow {
        func find(_ view: UIView) -> CloudServerRow? {
            if let row = view as? CloudServerRow, row.accessibilityIdentifier?.hasSuffix("-\(name)") == true { return row }
            return view.subviews.lazy.compactMap(find).first
        }
        await settle("the row of \(name)") { find(list.view) != nil }
        return try XCTUnwrap(find(list.view))
    }

    /// Back, as the bar's button or the edge swipe pops.
    private func back() async {
        navigation.popViewController(animated: false)
        await settle("the pop") { navigation.transitionCoordinator == nil }
        try? await Task.sleep(for: .milliseconds(50))
    }

    private func isList(_ screen: Model.Screen) -> Bool {
        if case .list = screen { true } else { false }
    }

    // MARK: The paths

    private var desktopLink: String {
        let value = CanonicalBase64URL.encode(Data(repeating: 1, count: 32))
        return DesktopSignInLink.prefix + value + "." + value
    }

    private func offerDesktop() async {
        await cloud.answer("POST /v0/desktop-signin/preview", 200,
            #"{"computerName":"Alex’s laptop","accountLabel":"Alex Chen","serverName":"acme","serverId":"416287e3-c53f-4610-8172-861c7bd5f865","expiresAt":4102444800000}"#)
        await cloud.answer("POST /v0/desktop-signin/approve", 200, #"{"approved":true}"#)
    }

    func testDesktopLinkResumesAfterMobileCloudSignInButWaitsForApproval() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await offerDesktop()
        CloudScreens.account = nil
        // Unhosted UIKit tests have no presentation animator. Mount the
        // same flow directly. HostedCloudEntryTests covers presentation.
        guard case .desktopSignIn(let link) = HappyScan.route(desktopLink, intent: .addAccount, context: context) else { return XCTFail() }
        navigation = DesktopSignInViewController.flow(link, context: context)
        window?.rootViewController = navigation
        let welcome = try await on(CloudWelcomeViewController.self)
        await CloudScreens.signedIn(account, method: nil, context: context, from: welcome)
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let step = try await on(DesktopSignInViewController.self)
        await settle("preview") { step.stage == .confirm }
        XCTAssertEqual(step.details, .init(computer: "Alex’s laptop", account: "Alex Chen", server: "@acme"))
        XCTAssertTrue(step.primary.isEnabled)
        let before = await cloud.count("POST /v0/desktop-signin/approve")
        XCTAssertEqual(before, 0)
        step.primary.tapped()
        step.primary.tapped()
        // Approved, the server opens by itself: no step says so, and there is nothing to press.
        XCTAssertEqual(step.stage, .approving)
        XCTAssertFalse(step.cancel.isEnabled, "nothing is left to cancel")
        let kept = try XCTUnwrap(connections.desktopSignInAccounts.first)
        await settle("the server opened") { connections.activeID == kept.id }
        await quiet()
        XCTAssertEqual(step.stage, .approving, "the step had no other state on the way")
        XCTAssertEqual(step.primary.title, Strings.DesktopSignIn.approve)
        let after = await cloud.count("POST /v0/desktop-signin/approve")
        XCTAssertEqual(after, 1)
        // A server that says nothing of its setup (this one answers `{}`) holds nothing.
        XCTAssertNil(connections.accounts.first { $0.id == kept.id }?.setup)
        let completed = await daemon.requests.filter { $0.hasPrefix("POST /v0/onboarding") }
        XCTAssertEqual(completed, [], "nothing is completed or skipped from here")

        // Happy Desktop's session is checked against the phone's: the
        // server signed in to on the way is a lasting one, kept with its
        // own grant, and nothing here signs it out.
        XCTAssertEqual(connections.desktopSignInAccounts.count, 1)
        XCTAssertEqual(connections.desktopSignInAccounts.map(\.id), [kept.id])
        XCTAssertFalse(connections.signedOut(kept.id))
        XCTAssertEqual(connections.credential(for: kept.id)?.signIn?.grant.refreshToken, "r-acme")
        let revoked = await cloud.requests.filter { $0.url.path == "/revoke" }.map { String(decoding: $0.body ?? Data(), as: UTF8.self) }
        XCTAssertEqual(revoked, [], "approving revokes nothing, the accounts session included")
    }

    /// Cancel after signing in on the way approves nothing, and the
    /// server signed in to stays on the phone, opened as any joined one.
    func testCancelAfterSigningInKeepsTheServerAndApprovesNothing() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await offerDesktop()
        CloudScreens.account = nil
        guard case .desktopSignIn(let link) = HappyScan.route(desktopLink, intent: .addAccount, context: context) else { return XCTFail() }
        navigation = DesktopSignInViewController.flow(link, context: context)
        window?.rootViewController = navigation
        let welcome = try await on(CloudWelcomeViewController.self)
        await CloudScreens.signedIn(account, method: nil, context: context, from: welcome)
        try await row("acme", in: try await on(CloudServersViewController.self)).tapped()
        let step = try await on(DesktopSignInViewController.self)
        await settle("preview") { step.stage == .confirm }
        XCTAssertTrue(step.navigationItem.leftBarButtonItem === step.cancel)
        step.cancel.primaryAction?.performWithSender(nil, target: nil)
        await settle("the server opened") { connections.activeID != nil }
        await quiet()
        let approvals = await cloud.count("POST /v0/desktop-signin/approve")
        XCTAssertEqual(approvals, 0)
        XCTAssertEqual(connections.desktopSignInAccounts.count, 1)
        XCTAssertTrue(connections.accounts.allSatisfy { $0.setup == nil }, "a server signed in to on the phone is never held for a computer")
        let revoked = await cloud.requests.filter { $0.url.path == "/revoke" }.map { String(decoding: $0.body ?? Data(), as: UTF8.self) }
        XCTAssertEqual(revoked, [], "Cancel revokes nothing")
    }

    /// A code that is over says so and offers the scanner for a new one;
    /// one that ran out while the accounts were listed asks nothing more.
    func testACodeThatIsOverOffersTheScannerAndAsksNothingMore() async throws {
        await cloud.answer("POST /v0/desktop-signin/preview", 404, #"{"code":"not_found","error":"Not found."}"#)
        let server = origin("acme")
        let method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        _ = try await connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                            access: .init(token: token(for: server + "/"), expiresAt: .distantFuture), name: "Acme")
        guard case .desktopSignIn(let link) = HappyScan.route(desktopLink, intent: .connect, context: context) else { return XCTFail() }
        navigation = DesktopSignInViewController.flow(link, context: context)
        window?.rootViewController = navigation
        let step = try await on(DesktopSignInViewController.self)
        await settle("the code is over") { step.stage == .failed(.expired) }
        XCTAssertEqual(step.titleLabel.string, "Code no longer valid")
        XCTAssertEqual(step.primary.title, Strings.DesktopSignIn.rescan)
        XCTAssertTrue(step.navigationItem.leftBarButtonItem === step.cancel)
        XCTAssertTrue(step.cancel.isEnabled)
        XCTAssertNil(step.details)
        let asked = await cloud.count("POST /v0/desktop-signin/preview")
        XCTAssertEqual(asked, 1)
        let approvals = await cloud.count("POST /v0/desktop-signin/approve")
        XCTAssertEqual(approvals, 0)
    }

    /// Scanned from Your servers with no server on the phone yet, the
    /// sign-in runs in the app's one flow; closed with nothing opened, the
    /// list under it has the flow again and still answers a tap.
    func testClosingASignInScannedFromYourServersLeavesTheListWorking() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        guard case .desktopSignIn(let link) = HappyScan.route(desktopLink, intent: .addAccount, context: context) else { return XCTFail() }
        let nested = DesktopSignInViewController.flow(link, context: context, over: list)
        XCTAssertNotNil(nested.desktopSignIn)
        let first = try XCTUnwrap(nested.topViewController)
        XCTAssertFalse(driver.shows(list), "the sign-in has the flow")
        let close = try XCTUnwrap(first.navigationItem.leftBarButtonItem)
        XCTAssertEqual(close.accessibilityIdentifier, "cloud-close")
        close.primaryAction?.performWithSender(nil, target: nil)
        XCTAssertNil(nested.desktopSignIn)

        await settle("the list has the flow again") { top.map(driver.shows) == true && navigation.transitionCoordinator == nil }
        let again = try await on(CloudServersViewController.self)
        XCTAssertFalse(again === list)
        try await row("acme", in: again).tapped()
        await settle("the server joined from the list") { connections.accounts.count == 1 }
    }

    func testPasteWithExistingTenantSkipsSignInAndCancelApprovesNothing() async throws {
        await offerDesktop()
        let server = origin("acme")
        let method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        _ = try await connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                            access: .init(token: token(for: server + "/"), expiresAt: .distantFuture), name: "Acme")
        // Unhosted UIKit tests have no presentation animator. Mount the
        // same flow directly. HostedCloudEntryTests covers presentation.
        guard case .desktopSignIn(let link) = HappyScan.route(desktopLink, intent: .connect, context: context) else { return XCTFail() }
        navigation = DesktopSignInViewController.flow(link, context: context)
        window?.rootViewController = navigation
        let step = try await on(DesktopSignInViewController.self)
        await settle("preview from stored session") { step.stage == .confirm }
        XCTAssertEqual(step.details?.account, "Alex Chen")
        XCTAssertEqual(step.primary.title, Strings.DesktopSignIn.approve)
        XCTAssertEqual(step.cancel.accessibilityIdentifier, "desktop-signin-cancel")
        step.cancel.primaryAction?.performWithSender(nil, target: nil)
        XCTAssertNil((navigation as? CloudNavigationController)?.desktopSignIn)
        let approvals = await cloud.count("POST /v0/desktop-signin/approve")
        XCTAssertEqual(approvals, 0)
    }

    /// No server, no waitlist: Create your server in the list's place;
    /// Create makes it, Connecting comes over Your servers, and it opens.
    func testAFirstServerIsMadeConnectedAndOpened() async throws {
        await lists([])
        await serves("happy", "active")
        open()
        let create = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Create"], "never an empty list")
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("the server open") { connections.activeID != nil }
        guard case .entered = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertEqual(connections.accounts.first?.server, origin("happy"))
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1)
    }

    /// No server, the waitlist on: Reserve server handle. "You're on the
    /// waitlist" comes only once the server is kept; it asks again as the
    /// app comes back, and opens the server by itself once let in.
    func testAFirstServerOnTheWaitlistIsReservedKeptAndLetIn() async throws {
        await lists([], waitlist: true)
        await serves("hello", "waitlisted")
        open()
        let form = try await on(CloudWaitlistViewController.self)
        form.field.text.text = "hello"
        form.primary.tapped()
        await settle("the handle reserved") { form.reserved != nil }
        let kept = try XCTUnwrap(form.connection, "said reserved before it was kept")
        XCTAssertTrue(connections.isWaitlisted(kept))
        XCTAssertTrue(CloudScreens.account === account, "the sign-in is kept")

        await says("hello", "active")
        try? await Task.sleep(for: .milliseconds(300))
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        await settle("the server open") { connections.activeID == kept }
        XCTAssertFalse(connections.isWaitlisted(kept))
    }

    /// + gives the form by the list's own answer: Create your server, or
    /// Reserve server handle while servers start on the waitlist.
    func testPlusOpensTheFormTheListsAnswerNames() async throws {
        for waitlist in [false, true] {
            await lists(["acme"], waitlist: waitlist)
            open()
            let list = try await on(CloudServersViewController.self)
            _ = try await row("acme", in: list)
            list.create.primaryAction?.performWithSender(nil, target: nil)
            await settle("the form") { (waitlist ? top is CloudWaitlistViewController : top is CloudCreateViewController) && navigation.transitionCoordinator == nil }
            XCTAssertEqual(stack, ["Start", "Servers", waitlist ? "Waitlist" : "Create"])
            navigation.popToRootViewController(animated: false)
            driver.offScreen()
        }
    }

    /// A tap on a row asks the server as this account and opens it.
    func testATapOnARowEntersTheServer() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        await settle("the server open") { connections.activeID != nil }
        XCTAssertEqual(connections.accounts.first?.server, origin("acme"))
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudProfileViewController }, "a named member is never asked")
    }

    /// Back on Connecting after a failure is the list; Back on the list signs out.
    func testBackFromAFailedConnectIsTheListAndBackFromTheListSignsOut() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.answer("GET \(origin("acme"))/v0/server/access", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        await settle("the failure said") { !connecting.primary.isHidden }
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        XCTAssertTrue(CloudScreens.account === account)
        await back()
        XCTAssertEqual(stack, ["Start"])
        XCTAssertNil(CloudScreens.account, "Back from Your servers kept the account")
    }

    /// Back while a server is being asked: the list at once, and the late
    /// answer opens and keeps nothing.
    func testBackWhileConnectingLeavesAndTheLateAnswerOpensNothing() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.hold("GET /v0/server/access")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        _ = try await on(CloudConnectingViewController.self)
        await settle("the server asked") { await cloud.count("GET /v0/server/access") == 1 }
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        await cloud.release("GET /v0/server/access")
        await quiet()
        XCTAssertTrue(top === list, "the late answer moved the screen: \(stack)")
        XCTAssertTrue(connections.accounts.isEmpty, "the late answer kept the server")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
    }

    /// The switcher's Waitlist row: the kept server's reservation, asked
    /// through its own connection with no account; let in, it opens.
    func testAKeptWaitlistedServerOpensFromTheSwitcherAndIsLetIn() async throws {
        await serves("hello", "waitlisted")
        let origin = origin("hello")
        let access = OAuthAccess(token: token(for: origin + "/"), expiresAt: Date().addingTimeInterval(3600))
        let method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "r-hello", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let signedIn = try await driver.makeFlow(origin).signedInWaitlisted(access: access, grant: grant)
        let kept = try await context.account.addServer(signedIn, open: false, waitlisted: true).id
        let waitlist = try XCTUnwrap(driver.beginKept(kept) as? CloudWaitlistViewController)
        window?.rootViewController = CloudAccessNavigationController(rootViewController: waitlist)
        await settle("the server asked") { await cloud.count("GET /v0/server/access") >= 1 }
        XCTAssertEqual(waitlist.reserved?.name, "hello")
        XCTAssertNil(connections.activeID)

        await says("hello", "active")
        try? await Task.sleep(for: .milliseconds(300))
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        await settle("the server open") { connections.activeID == kept }
        let asked = await cloud.asked
        XCTAssertFalse(asked.contains { $0.hasPrefix("POST /v1/servers") || $0 == "GET /v1/servers" }, "a kept server needs no account: \(asked)")
    }
}
#endif
