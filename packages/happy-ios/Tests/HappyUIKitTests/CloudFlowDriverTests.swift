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

/// A chat at its Complete, refused until it recovers.
private actor FailingChat: OnboardingChatAPI {
    private var fails = true
    private(set) var completes = 0
    private let server = CloudServer(id: "tmp", name: "tmp", url: HappyCloud.server(named: "tmp") + "/", role: .owner)
    func recover() { fails = false }

    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if wait > 0 { try await Task.sleep(for: .seconds(30)) }
        return .init(status: .completable, items: [.init(id: "a", role: .agent, text: "Done.")], input: .none, awaiting: nil, server: self.server, cursor: "1")
    }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        completes += 1
        if fails { throw CloudAccountError.invalidResponse }
        return self.server
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead { throw CloudAccountError.invalidResponse }
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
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

    /// The account's only server, its chat's Complete failing: Try again is
    /// offered and Back is there, which leaves the flow signed in. Opened
    /// again it is the same chat, and its Complete connects.
    func testBackFromAChatWhoseCompleteFailedKeepsTheAccount() async throws {
        let chats = FailingChat()
        driver.chats = chats
        driver.chatPending = .memory()
        defer { (driver.chats, driver.chatPending) = (nil, .standard) }
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[{"id":"tmp","name":"tmp","url":"\#(origin("tmp"))/","role":"owner","onboarding_chat_open":true}],"onboarding_chat":true,"account":{"id":"a1","email":"alex@example.com"}}"#)
        open()
        var chat = try await on(CloudOnboardingChatViewController.self)
        XCTAssertEqual(stack, ["Start", "OnboardingChat"])
        await settle("Complete offered") { chat.state.completable }
        XCTAssertTrue(chat.navigationItem.hidesBackButton)
        try button("cloud-chat-complete", in: chat).onTap?()
        await settle("the failure said") { chat.state.problem != nil }
        XCTAssertFalse(chat.navigationItem.hidesBackButton)
        let retry = try button("cloud-chat-retry", in: chat)
        XCTAssertFalse(retry.isHidden)
        retry.onTap?()
        await settle("completed again") { await chats.completes == 2 && chat.state.problem != nil }
        await back()
        XCTAssertEqual(stack, ["Start"])
        XCTAssertTrue(CloudScreens.account === account, "Back signed out")
        XCTAssertEqual(driver.screen, .closed)

        open()
        chat = try await on(CloudOnboardingChatViewController.self)
        await settle("the same chat") { chat.state.completable }
        XCTAssertEqual(chat.server?.id, "tmp")
        XCTAssertTrue(chat.navigationItem.hidesBackButton)
        await chats.recover()
        try button("cloud-chat-complete", in: chat).onTap?()
        await settle("the server asked for") { await cloud.count("POST /v1/servers/tmp/token") == 1 }
    }

    private func button(_ identifier: String, in controller: UIViewController) throws -> RoundButton {
        func find(_ view: UIView) -> RoundButton? {
            if let button = view as? RoundButton, button.accessibilityIdentifier == identifier { return button }
            return view.subviews.lazy.compactMap(find).first
        }
        return try XCTUnwrap(find(controller.view), identifier)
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
