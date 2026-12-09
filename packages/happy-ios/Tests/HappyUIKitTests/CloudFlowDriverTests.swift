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
    /// Sessions the API has let go: a request under one is refused as it reaches it.
    private var ended: Set<String> = []

    func answer(_ request: String, _ status: Int, _ body: String) { answers[request] = (status, body) }
    func end(_ token: String) { ended.insert(token) }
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
        // A held request reaches the API as it is let go: a session ended meanwhile is refused then.
        if let bearer = request.headers["Authorization"], ended.contains(String(bearer.dropFirst("Bearer ".count))) {
            return HTTPResponse(status: 401, body: Data(#"{"code":"unauthorized","error":"Sign in."}"#.utf8))
        }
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
/// the taps a person makes, with the accounts API and the servers stood
/// in for. What the model promises is checked where a person and the API
/// would see it: the stack, the requests, what is kept and what is open.
///
/// The model itself is checked against its vectors on its own
/// (`CloudFlowVectorsTests`), and the runner's handling of tickets and
/// time limits without UIKit (`CloudFlowRunnerTests`).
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
    private var poll: Duration = .seconds(5)
    /// What the flow reported: each create (made or not), each join.
    private var reportedCreates: [Bool] = []
    private var reportedJoins: [String] = []
    /// An invite's sign-in reads who signed in (`GET /v1/me`) for its label: outside the flow.
    private var invitesReadMe = false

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
        reportedCreates = []
        reportedJoins = []
        driver.reportCreated = { [weak self] error, _ in self?.reportedCreates.append(error == nil) }
        driver.reportJoined = { [weak self] in self?.reportedJoins.append($0) }
        account = CloudAccount.preview(token: "account", http: cloud)
        start = UIViewController()
        navigation = UINavigationController(rootViewController: start)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        self.window = window
        poll = CloudWaitlistViewController.pollInterval
        // Every sign-in the server answers: a member it knows.
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
    }

    override func tearDown() async throws {
        // Nothing in the flow reads the account's own route: the flag and the email come with the list.
        let asked = await cloud.asked
        if !invitesReadMe { XCTAssertFalse(asked.contains("GET /v1/me"), "the flow read /v1/me: \(asked)") }
        CloudWaitlistViewController.pollInterval = poll
        driver.offScreen()
        CloudScreens.account = nil
        let connections = context.account.agentConnections
        for connection in connections.accounts {
            Session.forget(connection.id)
            try? await connections.remove(connection.id)
        }
        OnboardingFlow.created = []
        OnboardingFlow.serverPictures = [:]
        OnboardingFlow.joined = []
        OnboardingFlow.cameFrom = [:]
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
    private func lists(_ names: [String], waitlist: Bool? = nil, email: String? = "alex@example.com", on cloud: FlowCloud? = nil) async {
        var body = #"{"servers":[\#(names.map(server).joined(separator: ","))]"#
        if let waitlist { body += #","server_waitlist":\#(waitlist)"# }
        if let email { body += #","account":{"id":"a1","name":"Alex","email":"\#(email)"}"# }
        await (cloud ?? self.cloud).answer("GET /v1/servers", 200, body + "}")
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
        let asked = await cloud.asked.suffix(8)
        XCTFail("never settled: \(what); the flow is on \(driver.screen), the stack \(navigation.viewControllers.map { type(of: $0) }), last asked \(asked)")
    }

    /// Nothing more comes: what was to happen has.
    private func quiet() async {
        try? await Task.sleep(for: .milliseconds(250))
    }

    /// The reservation is at rest: asked, answered, and not asking again
    /// until its next turn.
    private func rested() async {
        await quiet()
        await settle("the reservation at rest") {
            if case .reserved(_, _, nil) = driver.screen { true } else { false }
        }
    }

    /// Every token the accounts API issued for `name` was one ask of the
    /// server: none was asked for to keep it, or to sign in to it.
    private func assertOneTokenPerAsk(_ name: String, _ message: String) async {
        var tokens = 0, asks = 0
        for _ in 0..<100 {
            tokens = await cloud.count("POST /v1/servers/\(name)/token")
            asks = await cloud.count("GET /v0/server/access")
            if tokens == asks { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("\(message): \(tokens) tokens for \(asks) asks")
    }

    private var top: UIViewController? { navigation.topViewController }
    private var stack: [String] { navigation.viewControllers.map { $0 === start ? "Start" : String(describing: type(of: $0)).replacingOccurrences(of: "ViewController", with: "").replacingOccurrences(of: "Cloud", with: "") } }
    private var still: Bool { navigation.transitionCoordinator == nil }
    private var connections: AgentConnections { context.account.agentConnections }

    /// Happy Cloud opened, signed in as the account: the flow's first screen, pushed over the first screen.
    private func open(signedIn: Bool = true) {
        CloudScreens.account = signedIn ? account : nil
        navigation.pushViewController(CloudScreens.first(context: context), animated: false)
    }

    private func on<T: UIViewController>(_ type: T.Type, _ what: String = "") async throws -> T {
        await settle("\(type) on top \(what)") { top is T && still }
        return try XCTUnwrap(top as? T, "\(stack)")
    }

    private static func find(_ id: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == id { return view }
        for child in view.subviews { if let found = find(id, in: child) { return found } }
        return nil
    }

    private func row(_ name: String, in list: CloudServersViewController) async throws -> CloudServerRow {
        await settle("the row of \(name)") { Self.find("cloud-server-\(name)", in: list.view) != nil || Self.find("cloud-open-\(name)", in: list.view) != nil }
        return try XCTUnwrap((Self.find("cloud-server-\(name)", in: list.view) ?? Self.find("cloud-open-\(name)", in: list.view)) as? CloudServerRow)
    }

    /// Back, as the bar's button or the edge swipe pops.
    private func back() async {
        navigation.popViewController(animated: false)
        await settle("the pop") { still }
        // The flow hears of it as the screen goes.
        try? await Task.sleep(for: .milliseconds(50))
    }

    /// The app comes back to the front.
    private func foreground() {
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    private func isList(_ screen: Model.Screen, reloading: Bool? = nil) -> Bool {
        guard case .list(_, let reload) = screen else { return false }
        return reloading.map { $0 == (reload != nil) } ?? true
    }

    // MARK: A first server

    /// An account with no server, on a cloud with no waitlist: Create your
    /// server in the list's place; Create makes it once, Connecting comes
    /// over Your servers (which now lists it), the server is asked once
    /// with one token, signed in to with that token, and opened.
    func testAFirstServerIsMadeConnectedAndOpened() async throws {
        await lists([])
        await serves("happy", "active")
        await cloud.hold("POST /v1/servers/happy/token")
        open()
        XCTAssertTrue(top is CloudServersViewController, "the list, loading, until it is read: \(stack)")
        let create = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Create"], "never an empty list")
        XCTAssertEqual(create.bodyLabel.string, Strings.CloudConnect.createFirstMessage)
        create.field.text.text = "happy"
        create.primary.tapped()
        XCTAssertTrue(create.busy, "Create doesn't spin")
        XCTAssertFalse(create.field.text.isEnabled)

        let connecting = try await on(CloudConnectingViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Connecting"], "Connecting over the list the server is now in")
        XCTAssertEqual(connecting.titleLabel.string, Strings.HappyCloud.connecting("@happy"))
        let list = try XCTUnwrap(navigation.viewControllers[1] as? CloudServersViewController)
        guard case .servers(let listed) = list.state else { return XCTFail("\(list.state)") }
        XCTAssertEqual(listed.map(\.server.name), ["happy"])
        XCTAssertNil(connections.activeID)
        XCTAssertTrue(OnboardingFlow.created.contains(origin("happy")), "made here: its onboarding is the creator's")

        await cloud.release("POST /v1/servers/happy/token")
        await settle("the server open") { connections.activeID != nil }
        guard case .entered = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertEqual(connections.accounts.count, 1)
        XCTAssertEqual(connections.accounts.first?.server, origin("happy"))
        XCTAssertTrue(connections.waitlisted.isEmpty)
        let made = await cloud.count("POST /v1/servers")
        let tokens = await cloud.count("POST /v1/servers/happy/token")
        let asks = await cloud.count("GET /v0/server/access")
        XCTAssertEqual([made, tokens, asks], [1, 1, 1], "made once, asked once, signed in with the token it was asked with")
        let body = await cloud.requests.first { $0.method == "POST" && $0.url.path == "/v1/servers" }?.body
        XCTAssertEqual(try body.flatMap { try JSONSerialization.jsonObject(with: $0) as? [String: String] }, ["name": "happy"])
    }

    /// The same name made twice answers 200 with the same server (the
    /// API's create is safe to repeat): taken as made, exactly as 201.
    func testAServerTheAccountAlreadyMadeIsTakenAsMade() async throws {
        await lists([])
        await serves("happy", "active")
        await cloud.answer("POST /v1/servers", 200, #"{"server":\#(server("happy"))}"#)
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("the server open") { connections.activeID != nil }
        XCTAssertEqual(connections.accounts.first?.server, origin("happy"))
    }

    /// An account with no server, while the list says servers start on the
    /// waitlist: Reserve server handle in the list's place, with the
    /// address the list came with. Reserved, the same screen says so; the
    /// server is kept on the phone once, waitlisted, with the token it
    /// answered to; Back is Your servers, which lists it, still signed in;
    /// its row opens the reservation again and keeps nothing twice; let
    /// in, it is signed in to and opened, and is no longer waitlisted.
    func testAFirstServerOnTheWaitlistIsReservedKeptAndLetIn() async throws {
        await lists([], waitlist: true)
        await serves("hello", "waitlisted")
        await cloud.hold("POST /v1/servers")
        open()
        let form = try await on(CloudWaitlistViewController.self)
        XCTAssertEqual(stack, ["Start", "Waitlist"])
        XCTAssertNil(form.reserved)
        XCTAssertEqual(form.titleLabel.string, Strings.CloudWaitlist.title)
        XCTAssertTrue(form.bodyLabel.string.contains("alex"), "the address the list came with: \(form.bodyLabel.string)")
        form.field.text.text = "hello"
        form.primary.tapped()
        XCTAssertTrue(form.busy)
        XCTAssertTrue(form.primary.isLoading, "Reserve doesn't spin")
        XCTAssertTrue(connections.accounts.isEmpty)
        await lists(["hello"], waitlist: true)
        await cloud.release("POST /v1/servers")

        await settle("the handle reserved") { form.reserved != nil }
        XCTAssertTrue(top === form, "the form itself turns into the reservation: \(stack)")
        XCTAssertEqual(stack, ["Start", "Servers", "Waitlist"], "over Your servers, which lists it")
        XCTAssertEqual(form.reserved?.name, "hello")
        XCTAssertEqual(form.titleLabel.string, Strings.CloudWaitlist.joinedTitle)
        XCTAssertFalse(form.primary.isLoading)
        await settle("the server kept") { form.connection != nil }
        let kept = try XCTUnwrap(form.connection)
        XCTAssertTrue(connections.isWaitlisted(kept))
        XCTAssertEqual(connections.accounts.count, 1)
        XCTAssertNil(connections.activeID, "a waitlisted server is never the one open")
        XCTAssertEqual(CloudScreens.waitlistEmails[origin("hello")], "alex@example.com")
        await assertOneTokenPerAsk("hello", "a token was asked for to keep it")

        // Back: Your servers, which lists it. The account stays.
        await back()
        let list = try await on(CloudServersViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers"])
        XCTAssertTrue(CloudScreens.account === account, "Back from a reservation signed out")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")

        // Its row: the reservation again. Kept already: no second one.
        try await row("hello", in: list).tapped()
        let reservation = try await on(CloudWaitlistViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Waitlist"])
        XCTAssertEqual(reservation.reserved?.name, "hello")
        await settle("its connection known") { reservation.connection == kept }
        XCTAssertEqual(connections.accounts.count, 1, "kept twice")
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServerAccessViewController }, "the bare waitlisted screen showed")

        // Let in: asked again as the app comes back, signed in to with the token of that answer, and opened.
        await rested()
        await says("hello", "active")
        foreground()
        await settle("the server open") { connections.activeID == kept }
        XCTAssertFalse(connections.isWaitlisted(kept), "let in, yet still waitlisted")
        XCTAssertEqual(connections.accounts.count, 1, "let in as the connection it was kept as")
        await quiet()
        XCTAssertTrue(connections.waitlisted.isEmpty, "something put it back on the waitlist")
        XCTAssertEqual(connections.activeID, kept)
        await assertOneTokenPerAsk("hello", "signed in with another token than the one that let it in")
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1)
    }

    // MARK: +

    /// + opens the form the list's own answer names, at once: Create your
    /// server while it says servers are made straight away, Reserve server
    /// handle once it says they start on the waitlist. Nothing is waited
    /// for and nothing else is read.
    func testPlusOpensTheFormTheListsAnswerNames() async throws {
        await lists(["acme"], waitlist: false)
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        XCTAssertTrue(list.create.isEnabled)
        list.create.primaryAction?.performWithSender(nil, target: nil)
        guard case .naming(let home, nil) = driver.screen else { return XCTFail("+ waited: \(driver.screen)") }
        XCTAssertFalse(home.waitlist)
        let create = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Create"])
        XCTAssertEqual(create.bodyLabel.string, Strings.CloudConnect.createMessage, "not the account's first")
        let before = await cloud.count("GET /v1/servers")

        // Back: the list, read again; it now says servers start on the waitlist.
        await lists(["acme"], waitlist: true)
        await back()
        XCTAssertTrue(top === list)
        await settle("the list read again") { await cloud.count("GET /v1/servers") == before + 1 && isList(driver.screen, reloading: false) }
        list.create.primaryAction?.performWithSender(nil, target: nil)
        guard case .naming(let now, nil) = driver.screen else { return XCTFail("+ waited: \(driver.screen)") }
        XCTAssertTrue(now.waitlist)
        let form = try await on(CloudWaitlistViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Waitlist"])
        XCTAssertNil(form.reserved)
        XCTAssertTrue(CloudScreens.account === account)
    }

    /// A setting the API doesn't send is no waitlist, and an account it
    /// doesn't send is an email unknown: Create your server, and "Signed
    /// in to Happy Cloud" without an address.
    func testAnAnswerWithoutTheSettingOrTheAccountIsPlainAndNameless() async throws {
        await lists(["acme"], waitlist: nil, email: nil)
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        XCTAssertEqual(list.signedInAs, Strings.CloudConnect.signedIn)
        list.create.primaryAction?.performWithSender(nil, target: nil)
        _ = try await on(CloudCreateViewController.self)
    }

    // MARK: Made plain, waitlisted after all

    /// A server made on Create your server that the server itself then
    /// says is waitlisted: its reservation, joined, in Create's place over
    /// the list; kept once; asked again on the waitlist's timer; let in,
    /// signed in to and opened, and never waitlisted again.
    func testAPlainCreateThatComesBackWaitlistedIsKeptPolledAndLetIn() async throws {
        CloudWaitlistViewController.pollInterval = .milliseconds(100)
        await lists(["acme"], waitlist: false)
        await serves("happy", "waitlisted")
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        list.create.primaryAction?.performWithSender(nil, target: nil)
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.primary.tapped()

        let reservation = try await on(CloudWaitlistViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Waitlist"], "in Create's place")
        XCTAssertEqual(reservation.reserved?.name, "happy")
        XCTAssertEqual(reservation.titleLabel.string, Strings.CloudWaitlist.joinedTitle)
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServerAccessViewController || $0 is CloudCreateViewController }, "\(stack)")
        await settle("the server kept") { reservation.connection != nil }
        let kept = try XCTUnwrap(reservation.connection)
        XCTAssertTrue(connections.isWaitlisted(kept))
        let first = await cloud.requests.first { $0.url.path == "/v0/server/access" }
        XCTAssertEqual(first?.url.absoluteString, origin("happy") + "/v0/server/access")
        XCTAssertEqual(first?.headers["Authorization"], "Bearer \(token(for: origin("happy") + "/"))")

        // Polled while it is in front, one ask at a time.
        let asked = await cloud.count("GET /v0/server/access")
        await settle("asked again") { await cloud.count("GET /v0/server/access") >= asked + 2 }
        XCTAssertTrue(top === reservation)
        XCTAssertEqual(connections.accounts.count, 1, "kept again with every ask")

        await says("happy", "active")
        await settle("the server open") { connections.activeID == kept }
        XCTAssertFalse(connections.isWaitlisted(kept))
        await quiet()
        XCTAssertTrue(connections.waitlisted.isEmpty, "a late keep put it back on the waitlist")
        XCTAssertEqual(connections.accounts.count, 1, "added twice")
        await assertOneTokenPerAsk("happy", "a token was asked for that no ask used")
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1)
    }

    // MARK: Made, but not connected

    /// A server made whose connect fails: Connecting says why over the
    /// list, with Try Again and Back to servers, never Create again. Try
    /// Again asks the server again and makes nothing; Back to servers is
    /// the list, read again, with the server there; its row then connects.
    func testAServerMadeThatCannotConnectSaysSoThenTryAgainAndBack() async throws {
        await lists([])
        await serves("happy", "active")
        await cloud.answer("POST /v1/servers/happy/token", 500, #"{"code":"internal","error":"Something broke."}"#)
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.primary.tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        await settle("the failure said") { !connecting.primary.isHidden }
        XCTAssertEqual(stack, ["Start", "Servers", "Connecting"])
        XCTAssertEqual(connecting.toast.message, "Something broke.")
        XCTAssertEqual(connecting.primary.title, Strings.HappyCloud.tryAgain)
        XCTAssertEqual(connecting.secondary?.isHidden, false, "no way back to the list")
        guard case .failed = driver.screen else { return XCTFail("\(driver.screen)") }

        // Try Again: asked again, not made again.
        connecting.primary.tapped()
        XCTAssertTrue(connecting.primary.isHidden, "Try Again didn't go back to connecting")
        await settle("asked again") { await cloud.count("POST /v1/servers/happy/token") == 2 }
        await settle("the failure said again") { !connecting.primary.isHidden }
        XCTAssertTrue(top === connecting)
        var made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1, "made twice")

        // Back to servers: the list, read again, the server in it.
        await lists(["happy"])
        let read = await cloud.count("GET /v1/servers")
        connecting.secondary?.tapped()
        let list = try await on(CloudServersViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers"])
        await settle("the list read again") { await cloud.count("GET /v1/servers") == read + 1 && isList(driver.screen, reloading: false) }
        let row = try await row("happy", in: list)
        XCTAssertTrue(CloudScreens.account === account)
        XCTAssertTrue(connections.accounts.isEmpty)

        // Its row, once the server answers: connected and opened.
        await serves("happy", "active")
        row.tapped()
        await settle("the server open") { connections.activeID != nil }
        made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1)
    }

    /// Back on Connecting's own bar, after a failure: the list again.
    func testBackFromAFailedConnectIsTheList() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.answer("GET \(origin("acme"))/v0/server/access", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        await settle("the failure said") { !connecting.primary.isHidden }
        XCTAssertEqual(connecting.toast.message, "Try again in a moment.")
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        XCTAssertTrue(CloudScreens.account === account)
    }

    // MARK: Late answers

    /// The list read again while the name form is open: what it answers,
    /// a different setting and a different list, changes nothing under
    /// the form the person is typing in. Back reads it again.
    func testALateListAnswerWhileTheFormIsOpenChangesNothing() async throws {
        await lists(["acme"], waitlist: false)
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        // The app comes back: the list is read again, and that read is slow.
        await lists([], waitlist: true)
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("the list being read again") { await cloud.count("GET /v1/servers") == 2 }
        list.create.primaryAction?.performWithSender(nil, target: nil)
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "hap"

        await cloud.release("GET /v1/servers")
        await quiet()
        XCTAssertTrue(top === create, "the late list moved the form: \(stack)")
        XCTAssertEqual(stack, ["Start", "Servers", "Create"])
        XCTAssertEqual(create.field.text.text, "hap")
        guard case .naming(let home, _) = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertFalse(home.waitlist, "the form's setting changed under it")
        XCTAssertEqual(home.servers.map(\.server.name), ["acme"])
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudWaitlistViewController })

        // Back: the list as it now is. With none, the form the list now names is in its place.
        await back()
        _ = try await on(CloudWaitlistViewController.self, "an empty list gives way to the form its answer names")
        XCTAssertEqual(stack, ["Start", "Waitlist"])
    }

    /// Use another account while the list is being read again, then a
    /// sign-in as someone else: the old account's answer, arriving late,
    /// changes nothing. The list, the email in ⋯ and the kept label are
    /// the new account's.
    func testSigningOutAndInAgainIgnoresTheOldAccountsLateAnswer() async throws {
        let label = UserDefaults.standard.data(forKey: CloudLastSignIn.key)
        addTeardownBlock { UserDefaults.standard.set(label, forKey: CloudLastSignIn.key) }
        await lists(["acme"], email: "old@example.com")
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        XCTAssertEqual(list.signedInAs, Strings.CloudConnect.signedInAs("old@example.com"))
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("the list being read again") { await cloud.count("GET /v1/servers") == 2 }

        // Use another account.
        let another = try XCTUnwrap((list.moreItems().first as? UIMenu)?.children.first as? UIAction)
        another.performWithSender(nil, target: nil)
        XCTAssertNil(CloudScreens.account)
        let welcome = try await on(CloudWelcomeViewController.self)
        XCTAssertEqual(stack, ["Start", "Welcome"])

        // Someone else signs in there.
        let other = FlowCloud()
        await lists(["globex"], email: "new@example.com", on: other)
        let next = CloudAccount.preview(token: "next", http: other)
        await CloudScreens.signedIn(next, method: .email, context: context, from: welcome)
        let theirs = try await on(CloudServersViewController.self)
        XCTAssertNotIdentical(theirs, list)
        _ = try await row("globex", in: theirs)
        XCTAssertEqual(theirs.signedInAs, Strings.CloudConnect.signedInAs("new@example.com"))
        XCTAssertEqual(CloudLastSignIn.load()?.email, "new@example.com")

        // The old account's answer, at last.
        await cloud.release("GET /v1/servers")
        await quiet()
        XCTAssertTrue(top === theirs)
        XCTAssertEqual(theirs.signedInAs, Strings.CloudConnect.signedInAs("new@example.com"), "the old account's answer named the new one")
        guard case .servers(let listed) = theirs.state else { return XCTFail("\(theirs.state)") }
        XCTAssertEqual(listed.map(\.server.name), ["globex"])
        XCTAssertEqual(CloudLastSignIn.load()?.email, "new@example.com", "the old account's email was kept as the last sign-in's")
        XCTAssertTrue(CloudScreens.account === next)
        let theirsAsked = await other.asked
        XCTAssertFalse(theirsAsked.contains("GET /v1/me"), "\(theirsAsked)")
    }

    /// Back while a server is being asked: the list at once. What the
    /// server then answers opens nothing and keeps nothing. The same for a
    /// name on its way: Back leaves the form, and the server made late
    /// connects to nothing.
    func testBackWhileConnectingLeavesAndTheLateAnswerOpensNothing() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.hold("GET /v0/server/access")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        XCTAssertFalse(connecting.navigationItem.hidesBackButton, "Back is held while connecting")
        await settle("the server asked") { await cloud.count("GET /v0/server/access") == 1 }
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")

        await cloud.release("GET /v0/server/access")
        await quiet()
        XCTAssertTrue(top === list, "the late answer moved the screen: \(stack)")
        XCTAssertTrue(connections.accounts.isEmpty, "the late answer kept the server")
        XCTAssertNil(connections.activeID, "the late answer opened the server")
        var asked = await cloud.asked
        XCTAssertFalse(asked.contains("GET /v0/authentication"), "the late answer signed in")
        XCTAssertTrue(CloudScreens.account === account)

        // A name on its way: one Back leaves the form.
        await serves("happy", "active")
        await cloud.hold("POST /v1/servers")
        await settle("the list at rest") { isList(driver.screen, reloading: false) }
        list.create.primaryAction?.performWithSender(nil, target: nil)
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("the name sent") { await cloud.count("POST /v1/servers") == 1 }
        XCTAssertFalse(create.navigationItem.hidesBackButton, "Back is held while creating")
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        await cloud.release("POST /v1/servers")
        await quiet()
        XCTAssertTrue(top === list, "the server made late moved the screen: \(stack)")
        asked = await cloud.asked
        XCTAssertFalse(asked.contains("POST /v1/servers/happy/token"), "the server made late was connected to: \(asked)")
        XCTAssertTrue(connections.accounts.isEmpty)
    }

    // MARK: The session

    /// The account's session ending, found by any of the flow's requests:
    /// signed out, and the sign-in again, which says so.
    func testASessionThatEndsGoesBackToTheSignInAndSaysSo() async throws {
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await cloud.answer("GET /v1/servers", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        foreground()
        let welcome = try await on(CloudWelcomeViewController.self)
        XCTAssertEqual(stack, ["Start", "Welcome"])
        XCTAssertNil(CloudScreens.account, "the ended session is still held")
        await settle("the welcome says so") { welcome.toast.message != nil }
        XCTAssertEqual(welcome.toast.message, Strings.CloudConnect.expired)
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }

        // Back from the sign-in: where Happy Cloud was opened from, the flow off screen.
        await back()
        XCTAssertEqual(stack, ["Start"])
        guard case .closed = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    /// The same while a server is being asked: the token's 401 ends it.
    func testASessionThatEndsWhileConnectingGoesBackToTheSignIn() async throws {
        await lists(["acme"])
        await cloud.answer("POST /v1/servers/acme/token", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        _ = try await on(CloudWelcomeViewController.self)
        XCTAssertEqual(stack, ["Start", "Welcome"])
        XCTAssertNil(CloudScreens.account)
        XCTAssertTrue(connections.accounts.isEmpty)
    }

    /// Back from Your servers signs out and returns to where Happy Cloud
    /// was opened; Happy Cloud opened again asks to sign in.
    func testBackFromTheListSignsOut() async throws {
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await back()
        XCTAssertEqual(stack, ["Start"])
        XCTAssertNil(CloudScreens.account, "Back from Your servers kept the account")
        guard case .closed = driver.screen else { return XCTFail("\(driver.screen)") }
        open(signedIn: false)
        _ = try await on(CloudWelcomeViewController.self)
    }

    /// A list that can't be read says so over Try Again, and keeps the
    /// account; Try Again reads it.
    func testAListThatCannotBeReadOffersTryAgain() async throws {
        await cloud.answer("GET /v1/servers", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        open()
        let list = try await on(CloudServersViewController.self)
        await settle("Try Again offered") { list.state == .failed && !list.primary.isHidden }
        XCTAssertEqual(list.state, .failed)
        XCTAssertEqual(list.toast.message, "Try again in a moment.")
        XCTAssertFalse(list.create.isEnabled, "+ before the list says how a server is made")
        XCTAssertTrue(CloudScreens.account === account)
        await lists(["acme"])
        list.primary.tapped()
        _ = try await row("acme", in: list)
        XCTAssertTrue(list.primary.isHidden)
        XCTAssertTrue(list.create.isEnabled)
    }

    /// A list that is showing and can't be read again stays as it was and
    /// says why; the next read that answers ends what was said.
    func testAListThatCannotBeReadAgainStaysAndSaysSoUntilItCan() async throws {
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await cloud.answer("GET /v1/servers", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        foreground()
        await settle("the failed read said") { list.toast.message == "Try again in a moment." && isList(driver.screen, reloading: false) }
        _ = try await row("acme", in: list)
        guard case .servers(let kept) = list.state, kept.count == 1 else { return XCTFail("\(list.state)") }
        XCTAssertTrue(list.primary.isHidden, "Try Again over a list that still shows")
        await lists(["acme", "globex"])
        foreground()
        _ = try await row("globex", in: list)
        await settle("what was said gone") { !list.toast.isShowing }
        XCTAssertEqual(stack, ["Start", "Servers"])
    }

    // MARK: A kept waitlisted server, from the switcher

    /// The kept server's own screen, with no account signed in.
    private func keep(_ name: String) async throws -> String {
        await serves(name, "waitlisted")
        let origin = origin(name)
        let access = OAuthAccess(token: token(for: origin + "/"), expiresAt: Date().addingTimeInterval(3600))
        let method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "r-\(name)", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let signedIn = try driver.makeFlow(origin).keptWaitlisted(access: access, grant: grant)
        let id = try await context.account.addServer(signedIn, open: false, waitlisted: true).id
        XCTAssertTrue(connections.isWaitlisted(id))
        return id
    }

    /// The kept server's own screen, as the switcher's row presents it
    /// (`CloudScreens.presentWaitlist`): in a navigation of its own, in
    /// front. (This bundle has no app under it, so a modal presentation
    /// never runs here: the navigation is the window's root instead.)
    private func openKept(_ id: String) async throws -> (CloudWaitlistViewController, UINavigationController) {
        let screen = try XCTUnwrap(driver.beginKept(id) as? CloudWaitlistViewController)
        let own = CloudAccessNavigationController(rootViewController: screen)
        window?.rootViewController = own
        await settle("its screen in front") { screen.viewIfLoaded?.window != nil && own.transitionCoordinator == nil }
        return (screen, own)
    }

    /// The switcher's Waitlist row: the reservation, joined, full screen
    /// with Close, asked through the connection the phone kept, with no
    /// account and no token from the accounts API. Still waitlisted, it
    /// stays; let in, the flow is over and the server opens.
    func testAKeptWaitlistedServerOpensFromTheSwitcherAndIsLetIn() async throws {
        let kept = try await keep("hello")
        CloudScreens.waitlistEmails[origin("hello")] = "alex@example.com"
        CloudScreens.account = nil
        let (waitlist, own) = try await openKept(kept)
        XCTAssertEqual(own.viewControllers.count, 1)
        XCTAssertEqual(waitlist.reserved?.name, "hello")
        XCTAssertEqual(waitlist.connection, kept)
        XCTAssertEqual(waitlist.titleLabel.string, Strings.CloudWaitlist.joinedTitle)
        XCTAssertTrue(waitlist.bodyLabel.string.contains("alex"), "\(waitlist.bodyLabel.string)")
        XCTAssertEqual(waitlist.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-waitlist-close")
        await settle("the server asked") { await cloud.count("GET /v0/server/access") >= 1 }
        let ask = await cloud.requests.first { $0.url.path == "/v0/server/access" }
        XCTAssertEqual(ask?.headers["Authorization"], "Bearer \(token(for: origin("hello") + "/"))", "asked through the kept connection")
        await rested()
        guard case .reserved(nil, _, nil) = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertTrue(own.topViewController === waitlist, "still waitlisted, yet it moved")
        XCTAssertTrue(connections.isWaitlisted(kept))
        XCTAssertNil(connections.activeID)

        // Let in.
        await says("hello", "active")
        foreground()
        await settle("the server open") { connections.activeID == kept }
        XCTAssertFalse(connections.isWaitlisted(kept))
        guard case .entered = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertEqual(own.viewControllers, [waitlist], "a kept server let in showed another screen on its way in")
        XCTAssertEqual(connections.accounts.count, 1)
        let asked = await cloud.asked
        XCTAssertFalse(asked.contains { $0.hasPrefix("POST /v1/servers") || $0 == "GET /v1/servers" }, "a kept server needs no account: \(asked)")
    }

    /// Close on the kept server's screen: the flow is off screen, and
    /// nothing else changes. What the server answers after that opens
    /// nothing.
    func testClosingTheKeptServersScreenChangesNothing() async throws {
        let kept = try await keep("hello")
        let (waitlist, _) = try await openKept(kept)
        await rested()
        await cloud.hold("GET /v0/server/access")
        await says("hello", "active")
        foreground()
        await settle("the server asked again") { await cloud.count("GET /v0/server/access") == 2 }
        let close = try XCTUnwrap(waitlist.navigationItem.leftBarButtonItem)
        close.primaryAction?.performWithSender(nil, target: nil)
        guard case .closed = driver.screen else { return XCTFail("\(driver.screen)") }
        await cloud.release("GET /v0/server/access")
        await quiet()
        guard case .closed = driver.screen else { return XCTFail("the late answer brought the flow back: \(driver.screen)") }
        XCTAssertNil(connections.activeID, "the late answer opened the server")
        XCTAssertEqual(connections.accounts.count, 1)
    }

    /// The switcher's row presents that screen full screen, in a
    /// navigation of its own; a connection that isn't a kept waitlisted
    /// server presents nothing.
    func testTheSwitchersRowPresentsTheKeptServersScreen() async throws {
        let kept = try await keep("hello")
        CloudScreens.presentWaitlist(for: "not-one", context: context, over: navigation)
        XCTAssertNil(navigation.presentedViewController)
        guard case .closed = driver.screen else { return XCTFail("\(driver.screen)") }
        CloudScreens.presentWaitlist(for: kept, context: context, over: navigation)
        let presented = try XCTUnwrap(navigation.presentedViewController as? CloudAccessNavigationController)
        XCTAssertEqual(presented.modalPresentationStyle, .fullScreen)
        let waitlist = try XCTUnwrap(presented.topViewController as? CloudWaitlistViewController)
        XCTAssertEqual(waitlist.reserved?.name, "hello")
        XCTAssertEqual(waitlist.connection, kept)
        guard case .reserved(nil, let server, _) = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertEqual(server.kept, kept)
    }

    // MARK: Banned

    /// A server that says the account is banned: its screen over the
    /// list, which asks nothing more and keeps nothing; Back to servers
    /// is the list.
    func testABannedServerSaysSoAndGoesBackToTheList() async throws {
        await lists(["acme"])
        await serves("acme", "banned")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let banned = try await on(CloudServerAccessViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "ServerAccess"])
        XCTAssertEqual(banned.access, .banned)
        XCTAssertEqual(banned.titleLabel.string, "This server is unavailable")
        XCTAssertEqual(banned.primary.title, Strings.CloudConnect.backToServers)
        guard case .banned = driver.screen else { return XCTFail("\(driver.screen)") }
        let asks = await cloud.count("GET /v0/server/access")
        foreground()
        await quiet()
        let after = await cloud.count("GET /v0/server/access")
        XCTAssertEqual(after, asks, "a banned server is asked again")
        XCTAssertTrue(connections.accounts.isEmpty, "a banned server was kept")

        banned.primary.tapped()
        await settle("the list again") { top === list && still }
        XCTAssertEqual(stack, ["Start", "Servers"])
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        XCTAssertTrue(CloudScreens.account === account)
    }

    // MARK: Around the flow

    /// The sign-in on the flow's own welcome: the list is read while the
    /// welcome is still there, then takes its place; the way and the
    /// email the list came with are kept as the last sign-in's.
    func testASignInOnTheWelcomeReadsTheListThenShowsIt() async throws {
        let label = UserDefaults.standard.data(forKey: CloudLastSignIn.key)
        addTeardownBlock { UserDefaults.standard.set(label, forKey: CloudLastSignIn.key) }
        await lists(["acme"], email: "alex@example.com")
        await cloud.hold("GET /v1/servers")
        open(signedIn: false)
        let welcome = try await on(CloudWelcomeViewController.self)
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
        let signIn = Task { await CloudScreens.signedIn(account, method: .github, context: context, from: welcome) }
        await settle("the list being read") { await cloud.count("GET /v1/servers") == 1 }
        XCTAssertTrue(top === welcome, "the welcome left before the list was read: \(stack)")
        guard case .loading = driver.screen else { return XCTFail("\(driver.screen)") }
        await cloud.release("GET /v1/servers")
        await signIn.value
        let list = try await on(CloudServersViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers"], "in the welcome's place")
        _ = try await row("acme", in: list)
        XCTAssertEqual(CloudLastSignIn.load()?.email, "alex@example.com")
        XCTAssertEqual(CloudLastSignIn.load()?.method, .github)
        await quiet()
        let read = await cloud.count("GET /v1/servers")
        XCTAssertEqual(read, 1, "the list sign-in read was read again as it showed")
    }

    /// An invite over the list is not the flow's: the list read again
    /// under it moves nothing over it, and + is not there to push a form
    /// over it. Back from it reads the list again.
    func testWhatLiesOverTheListIsLeftAlone() async throws {
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        let over = UIViewController()
        navigation.pushViewController(over, animated: false)
        await settle("the push") { still }
        // The app comes back with the invite in front: the list isn't on top, so nothing is asked.
        let read = await cloud.count("GET /v1/servers")
        foreground()
        await quiet()
        let after = await cloud.count("GET /v1/servers")
        XCTAssertEqual(after, read, "a covered list was read again")
        XCTAssertTrue(top === over)
        await back()
        XCTAssertTrue(top === list)
        await settle("the list read again, back in front") { await cloud.count("GET /v1/servers") == read + 1 }
        XCTAssertTrue(isList(driver.screen), "leaving what lay over the list was taken for Back on the list: \(driver.screen)")
        XCTAssertTrue(CloudScreens.account === account)
    }

    // MARK: The review's findings

    private static let invite = CloudInvite(url: URL(string: "https://happybases.com/join#q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR")!)!

    /// Finding 1. An invite scanned over Your servers is for another
    /// email; Sign in with another email signs the account out. The flow
    /// starts again in the same place: its welcome takes the old list's
    /// place under the invite at once, and no screen of the old account's
    /// is ever left on the stack. Backing out of the invite's welcome and
    /// the invite comes to the flow's own welcome, whose Back is the
    /// flow's.
    func testChangingAccountsFromAScannedInviteLeavesNoOldList() async throws {
        await lists(["acme"])
        await cloud.answer("POST /v1/invites/preview", 200, #"{"server":{"name":"acme","displayName":null,"image":null},"inviter":{"name":null,"image":null},"roleName":"Member","expiresAt":null}"#)
        await cloud.answer("POST /v1/invites/accept", 403, #"{"code":"email_mismatch","error":"This invitation is for another email address.","emailHint":"s…@…"}"#)
        CloudScreens.inviteHTTP = cloud
        addTeardownBlock { @MainActor in
            CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
            CloudScreens.pendingJoin = nil
        }
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)

        // Scanned: the invite over the list, offered, then refused for another email.
        list.openInvite(.invite(Self.invite))
        let invite = try await on(CloudInviteViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Invite"])
        await settle("Join offered") { if case .offered = invite.phase { true } else { false } }
        invite.primary.tapped()
        await settle("the other email said") { if case .refused = invite.phase { true } else { false } }
        invite.primary.tapped()
        let theirs = try await on(CloudWelcomeViewController.self)
        XCTAssertNil(CloudScreens.account)
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServersViewController }, "the old account's list was left on the stack: \(stack)")
        XCTAssertEqual(stack, ["Start", "Welcome", "Invite", "Welcome"], "the flow's welcome in the list's place, under the invite")
        XCTAssertFalse(driver.shows(theirs), "the invite's welcome is its own")

        // Back out of the invite's welcome, then the invite: the flow's welcome, the flow's own.
        await back()
        XCTAssertTrue(top === invite, "\(stack)")
        await back()
        let welcome = try await on(CloudWelcomeViewController.self)
        XCTAssertTrue(driver.shows(welcome), "a welcome the flow doesn't know: \(stack)")
        XCTAssertEqual(stack, ["Start", "Welcome"])
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
        await back()
        XCTAssertEqual(stack, ["Start"])
        guard case .closed = driver.screen else { return XCTFail("its Back isn't the flow's: \(driver.screen)") }
    }

    /// Finding 2. The name check finding the session ended, on either name
    /// form: the flow's sign-in, which says so, and the account let go;
    /// never a form whose button can't be enabled.
    func testTheNameCheckFindingTheSessionEndedGoesToTheSignIn() async throws {
        for waitlist in [false, true] {
            navigation.setViewControllers([start], animated: false)
            await lists([], waitlist: waitlist)
            await cloud.answer("GET /v1/servers/availability", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
            open()
            let form: CloudStageViewController
            if waitlist {
                let reserve = try await on(CloudWaitlistViewController.self)
                reserve.field.text.text = "hello"
                reserve.edited()
                form = reserve
            } else {
                let create = try await on(CloudCreateViewController.self)
                create.field.text.text = "hello"
                create.edited()
                form = create
            }
            await settle("the name checked") { await cloud.count("GET /v1/servers/availability") == 1 }
            let welcome = try await on(CloudWelcomeViewController.self, "after the name check (waitlist \(waitlist))")
            XCTAssertFalse(navigation.viewControllers.contains { $0 === form }, "\(stack)")
            XCTAssertEqual(stack, ["Start", "Welcome"])
            XCTAssertNil(CloudScreens.account, "the ended session is still held")
            await settle("the welcome says so") { welcome.toast.message != nil }
            XCTAssertEqual(welcome.toast.message, Strings.CloudConnect.expired)
            guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
            // The next form, as another account.
            account = CloudAccount.preview(token: "account", http: cloud)
        }
    }

    /// Finding 2. Use another account is there while the list is read and
    /// when it couldn't be: signed out, the sign-in, and the list read for
    /// the signed-out account shows nothing.
    func testUseAnotherAccountWhileTheListLoadsOrCouldntBeRead() async throws {
        await lists(["acme"])
        await cloud.hold("GET /v1/servers")
        open()
        let list = try await on(CloudServersViewController.self)
        // On screen, as a person sees it before they tap.
        await settle("the list in its window") { list.viewIfLoaded?.window != nil }
        await quiet()
        guard case .loading = driver.screen else { return XCTFail("\(driver.screen)") }
        let another = try XCTUnwrap((list.moreItems().first as? UIMenu)?.children.first as? UIAction)
        another.performWithSender(nil, target: nil)
        _ = try await on(CloudWelcomeViewController.self)
        XCTAssertNil(CloudScreens.account)
        XCTAssertEqual(stack, ["Start", "Welcome"])
        await cloud.release("GET /v1/servers")
        await quiet()
        XCTAssertEqual(stack, ["Start", "Welcome"], "the signed-out account's list showed")

        navigation.setViewControllers([start], animated: false)
        account = CloudAccount.preview(token: "account", http: cloud)
        await cloud.answer("GET /v1/servers", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        open()
        let failed = try await on(CloudServersViewController.self)
        await settle("Try Again offered") { failed.state == .failed }
        let again = try XCTUnwrap((failed.moreItems().first as? UIMenu)?.children.first as? UIAction)
        again.performWithSender(nil, target: nil)
        _ = try await on(CloudWelcomeViewController.self)
        XCTAssertNil(CloudScreens.account)
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    /// Finding 3. A waitlisted server whose sign-in couldn't be stored on
    /// the phone is Try Again on Connecting: the reservation never says
    /// Secured for a server a restart wouldn't find. Try Again asks again
    /// and keeps it; only then is it You're on the waitlist, with the
    /// connection kept.
    func testAWaitlistedServerNotStoredIsTryAgainNeverSecured() async throws {
        await lists([], waitlist: true)
        await serves("hello", "waitlisted")
        final class Flows { var made = 0 }
        let flows = Flows()
        let cloud = cloud, daemon = daemon
        driver.makeFlow = { origin in
            flows.made += 1
            if flows.made == 1 { throw URLError(.cannotCreateFile) }
            return try ServerSignInFlow.cloud(origin, http: cloud, makeTransport: { _ in daemon })
        }
        open()
        let form = try await on(CloudWaitlistViewController.self)
        form.field.text.text = "hello"
        form.primary.tapped()
        await lists(["hello"], waitlist: true)
        let connecting = try await on(CloudConnectingViewController.self, "the keep failed")
        await settle("the failure said") { !connecting.primary.isHidden }
        guard case .failed = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertNil(form.reserved, "the form said reserved for a server not stored")
        XCTAssertEqual(form.titleLabel.string, Strings.CloudWaitlist.title)
        XCTAssertFalse(navigation.viewControllers.contains { ($0 as? CloudWaitlistViewController)?.reserved != nil }, "\(stack)")
        XCTAssertTrue(connections.accounts.isEmpty)
        XCTAssertEqual(stack, ["Start", "Servers", "Connecting"])

        connecting.primary.tapped()
        let reservation = try await on(CloudWaitlistViewController.self)
        XCTAssertEqual(reservation.reserved?.name, "hello")
        let kept = try XCTUnwrap(reservation.connection, "Secured, with no connection kept")
        XCTAssertTrue(connections.isWaitlisted(kept))
        XCTAssertEqual(flows.made, 2)
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1, "Try Again made it again")
    }

    /// Finding 4. Set up Happy on my machine over the waitlist while the
    /// server is being asked: its answer, the account let in, waits under
    /// it. Nothing signs in, nothing is pushed over it, nothing opens,
    /// until the reservation is on top again; then it goes on.
    func testAnAnswerWaitsUnderSetUpHappyUntilTheWaitlistIsOnTop() async throws {
        driver.connected = { false }
        await lists(["hello"], waitlist: true)
        await serves("hello", "waitlisted")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("hello", in: list).tapped()
        let reservation = try await on(CloudWaitlistViewController.self)
        await rested()
        await cloud.hold("GET /v0/server/access")
        await says("hello", "active")
        foreground()
        await settle("asked again") { if case .reserved(_, _, _?) = driver.screen { true } else { false } }

        // Set up Happy on my machine, over it.
        XCTAssertFalse(reservation.primary.isHidden)
        reservation.primary.tapped()
        let setUp = try await on(InstallDesktopViewController.self)
        await cloud.release("GET /v0/server/access")
        await quiet()
        await quiet()
        XCTAssertTrue(top === setUp, "the answer moved the screen under Set up Happy: \(stack)")
        guard case .reserved(_, _, _?) = driver.screen else { return XCTFail("the answer was taken under Set up Happy: \(driver.screen)") }
        let signedIn = await cloud.asked
        XCTAssertFalse(signedIn.contains("GET /v0/authentication"), "it signed in under Set up Happy")
        XCTAssertNil(connections.activeID)

        // Back on the reservation: the answer is taken, and the server opens.
        await back()
        await settle("the server open") { connections.activeID != nil }
        guard case .entered = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    /// Finding 4. An invite pushed over the list while it is read again:
    /// the answer waits; the list doesn't change under the invite, and
    /// takes it once it is in front.
    func testTheListsAnswerWaitsUnderAnInvite() async throws {
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await lists(["acme", "globex"])
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("read again") { isList(driver.screen, reloading: true) }
        let over = CloudInviteViewController(context: context, link: .invalid)
        navigation.pushViewController(over, animated: false)
        await cloud.release("GET /v1/servers")
        await quiet()
        XCTAssertTrue(isList(driver.screen, reloading: true), "the answer was taken under the invite: \(driver.screen)")
        guard case .servers(let before) = list.state else { return XCTFail("\(list.state)") }
        XCTAssertEqual(before.map(\.server.name), ["acme"])
        await back()
        _ = try await row("globex", in: list)
        XCTAssertTrue(isList(driver.screen, reloading: false))
    }

    // MARK: What the reviews of the clients asked of the driver

    /// The name check found the session ended while an invite lay over
    /// the form: held like any answer, the form stays and the account
    /// with it; back on the form, the flow's sign-in, which says so.
    func testTheNameChecksEndedSessionWaitsWhileCovered() async throws {
        await lists([])
        await cloud.answer("GET /v1/servers/availability", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        await cloud.hold("GET /v1/servers/availability")
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "hello"
        create.edited()
        await settle("the name being checked") { await cloud.count("GET /v1/servers/availability") == 1 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await cloud.release("GET /v1/servers/availability")
        await settle("held") { driver.runner.holding }
        await quiet()
        guard case .naming = driver.screen else { return XCTFail("taken under the invite: \(driver.screen)") }
        XCTAssertTrue(CloudScreens.account === account)
        XCTAssertEqual(stack, ["Start", "Create", "Invite"])
        await back()
        let welcome = try await on(CloudWelcomeViewController.self)
        XCTAssertNil(CloudScreens.account)
        await settle("the welcome says so") { welcome.toast.message != nil }
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    /// A name check speaks only for the sign-in it was started under:
    /// another sign-in began while it was asked, and its finding the old
    /// session ended signs nobody out.
    func testANameCheckSpeaksOnlyForTheSignInItBeganUnder() async throws {
        await lists([])
        await cloud.answer("GET /v1/servers/availability", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        await cloud.hold("GET /v1/servers/availability")
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "hello"
        create.edited()
        await settle("the name being checked") { await cloud.count("GET /v1/servers/availability") == 1 }

        // Signed in as someone else meanwhile: the flow starts again for them.
        let other = CloudAccount.preview(token: "other", http: cloud)
        CloudScreens.account = other
        let theirs = try await on(CloudCreateViewController.self, "the new account's form")
        XCTAssertFalse(theirs === create)
        await cloud.release("GET /v1/servers/availability")
        await quiet()
        XCTAssertTrue(CloudScreens.account === other, "the old sign-in's name check signed the new one out")
        guard case .naming = driver.screen else { return XCTFail("\(driver.screen)") }
        withExtendedLifetime(create) {}
    }

    /// What was held belongs to the account it was asked for: the list
    /// read again under an invite found the session ended, and before it
    /// was taken the invite signed someone else in. The held `expired`
    /// is dropped and the list is read for the new account, which stays
    /// signed in.
    func testAHeldExpiredDoesNotSignOutTheNextAccount() async throws {
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        // The session ended, as the next read finds: the fake answers what it
        // was told when it is asked, so this is said before the read begins.
        await cloud.answer("GET /v1/servers", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        await cloud.hold("GET /v1/servers")
        let read = await cloud.count("GET /v1/servers")
        foreground()
        await settle("read again") { isList(driver.screen, reloading: true) }
        await settle("the read with the ended session asked") { await cloud.count("GET /v1/servers") == read + 1 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await cloud.release("GET /v1/servers")
        await settle("the ended session held") { driver.runner.holding }
        guard case .list = driver.screen else { return XCTFail("taken under the invite: \(driver.screen)") }

        await lists(["globex"])
        let other = CloudAccount.preview(token: "other", http: cloud)
        CloudScreens.account = other
        XCTAssertFalse(driver.runner.holding, "the old account's answer is still held")
        await back()
        let theirs = try await on(CloudServersViewController.self)
        _ = try await row("globex", in: theirs)
        XCTAssertTrue(CloudScreens.account === other, "the old account's expired signed the new one out")
        XCTAssertTrue(isList(driver.screen, reloading: false), "\(driver.screen)")
    }

    /// A server's screen over the list is restarted too when the account
    /// changes: account A's server let A in while an invite lay over its
    /// Connecting, and before that was taken the invite signed B in. The
    /// held answer is dropped; nothing signs in or opens, and the flow
    /// reads B's list.
    func testAHeldLetInForTheOldAccountOpensNothingAfterAnotherSignsIn() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        open()
        let list = try await on(CloudServersViewController.self)
        await cloud.hold("GET /v0/server/access")
        try await row("acme", in: list).tapped()
        _ = try await on(CloudConnectingViewController.self)
        await settle("asked") { await cloud.count("GET /v0/server/access") == 1 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await cloud.release("GET /v0/server/access")
        await settle("the let-in held") { driver.runner.holding }

        await lists(["globex"])
        let other = CloudAccount.preview(token: "other", http: cloud)
        CloudScreens.account = other
        XCTAssertFalse(driver.runner.holding, "account A's answer is still held")
        await back()
        let theirs = try await on(CloudServersViewController.self)
        _ = try await row("globex", in: theirs)
        await quiet()
        XCTAssertTrue(isList(driver.screen, reloading: false), "\(driver.screen)")
        XCTAssertNil(connections.activeID, "account A's server opened for B")
        XCTAssertTrue(connections.accounts.isEmpty)
        let signedIn = await cloud.asked
        XCTAssertFalse(signedIn.contains("GET /v0/authentication"), "it signed in to A's server")
    }

    /// A write made for an answer is the last thing before it: the keep
    /// found its screen covered as it was about to store the server, and
    /// waited, longer than its limit. That time was the person's (one
    /// limit for one ticket): nothing is stored while covered, and once
    /// the cover goes the server is stored and the waitlist shows. Put
    /// away while covered instead, the answer is nobody's, and nothing is
    /// ever stored for it.
    func testAKeepWritesNothingOnceItsAnswerIsNoLongerAwaited() async throws {
        await lists([], waitlist: true)
        await serves("hello", "waitlisted")
        let cloud = cloud, daemon = daemon, navigation = navigation!, context = context!
        driver.makeFlow = { origin in
            MainActor.assumeIsolated {
                if !(navigation.topViewController is CloudInviteViewController) {
                    navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
                }
            }
            return try ServerSignInFlow.cloud(origin, http: cloud, makeTransport: { _ in daemon })
        }
        driver.runner.limits.keep = .milliseconds(300)
        open()
        let form = try await on(CloudWaitlistViewController.self)
        form.field.text.text = "hello"
        form.primary.tapped()
        await lists(["hello"], waitlist: true)
        await settle("covered as it was to be stored") { navigation.topViewController is CloudInviteViewController }
        try? await Task.sleep(for: .milliseconds(800))
        guard case .keeping = driver.screen else { return XCTFail("taken under the invite: \(driver.screen)") }
        XCTAssertTrue(connections.accounts.isEmpty, "stored under the invite")

        // The cover goes: the work goes on, inside its limit still.
        await back()
        await settle("kept") { if case .reserved = driver.screen { true } else { false } }
        XCTAssertEqual(connections.waitlisted.count, 1, "not stored once the cover went")

        // Again, and this time the flow is put away while covered.
        driver.offScreen()
        navigation.popToRootViewController(animated: false)
        let id = try XCTUnwrap(connections.waitlisted.first?.id)
        Session.forget(id)
        try await connections.remove(id)
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("hello", in: list).tapped()
        await settle("covered again") { navigation.topViewController is CloudInviteViewController }
        guard case .keeping = driver.screen else { return XCTFail("\(driver.screen)") }
        driver.offScreen()
        try? await Task.sleep(for: .milliseconds(800))
        await back()
        await quiet()
        XCTAssertTrue(connections.accounts.isEmpty, "stored for an answer nobody waits for")
    }

    /// A kept row's waitlist names the account that kept it, and no
    /// other: kept again by an account whose list names no email, the
    /// email the row had is gone, not left for another member's.
    func testAKeptRowNamesOnlyTheAccountThatKeptIt() async throws {
        CloudScreens.waitlistEmails = [origin("hello"): "sam@example.com"]
        await lists([], waitlist: true, email: nil)
        await serves("hello", "waitlisted")
        open()
        let form = try await on(CloudWaitlistViewController.self)
        form.field.text.text = "hello"
        form.primary.tapped()
        await lists(["hello"], waitlist: true, email: nil)
        let reservation = try await on(CloudWaitlistViewController.self)
        await settle("kept") { reservation.connection != nil }
        let kept = try XCTUnwrap(reservation.connection)
        XCTAssertEqual(connections.server(for: kept), origin("hello"))
        XCTAssertNil(CloudScreens.waitlistEmails[origin("hello")], "another member's email left on the row")
    }

    /// A server that wants the member's profile: Create your profile over
    /// Connecting. The token is the server's; the name is asked.
    private func profiled() async throws -> CloudProfileViewController {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let profile = try await on(CloudProfileViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Connecting", "Profile"])
        profile.nameField.text.text = "Alex"
        profile.edited()
        return profile
    }

    /// Finding 5. Create your profile put away while its name is saved (a
    /// link swapping the stack whole): the sign-in is answered once, and
    /// the save finishing after says nothing more (it once resumed a
    /// continuation twice and stopped the app). Nothing is kept or opened.
    func testCreateYourProfilePutAwayWhileSavingAnswersOnce() async throws {
        let profile = try await profiled()
        await daemon.hold("PATCH /v0/profile")
        profile.primary.tapped()
        await settle("the name on its way") { await daemon.requests.contains("PATCH /v0/profile") }
        navigation.setViewControllers([start], animated: false)
        await settle("the flow off screen") { if case .closed = driver.screen { true } else { false } }
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        await daemon.release("PATCH /v0/profile")
        await quiet()
        await quiet()
        XCTAssertTrue(connections.accounts.isEmpty, "kept after its screen was put away")
        XCTAssertNil(connections.activeID)
        XCTAssertEqual(stack, ["Start"], "something came back over the new stack")
    }

    /// Finding 5. `enter` has a limit, which stands still while Create your
    /// profile waits for the person, and runs once Continue saves: a save
    /// that never answers ends as Connecting's Try Again, the profile
    /// taken off, never a spinner holding Back for good.
    func testEntersLimitWaitsForThePersonButNotForAHangingSave() async throws {
        driver.runner.limits.enter = .milliseconds(500)
        let profile = try await profiled()
        try await Task.sleep(for: .milliseconds(900))
        XCTAssertTrue(top === profile, "the limit ran while the person typed: \(stack)")
        guard case .entering = driver.screen else { return XCTFail("\(driver.screen)") }

        await daemon.hold("PATCH /v0/profile")
        profile.primary.tapped()
        await settle("the name on its way") { await daemon.requests.contains("PATCH /v0/profile") }
        let connecting = try await on(CloudConnectingViewController.self, "the save past the limit")
        guard case .failed = driver.screen else { return XCTFail("\(driver.screen)") }
        await settle("Try Again offered") { !connecting.primary.isHidden }
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudProfileViewController }, "\(stack)")
        XCTAssertEqual(stack, ["Start", "Servers", "Connecting"])
        await daemon.release("PATCH /v0/profile")
        await quiet()
        XCTAssertTrue(top === connecting)
        XCTAssertNil(connections.activeID)
    }

    /// Finding 6. A code checked on the email steps signs in, and the
    /// first list read says the session has ended: the welcome, which says
    /// so, with the address and the used code taken off over it.
    func testAnEndedFirstReadTakesTheUsedCodeOff() async throws {
        open(signedIn: false)
        let welcome = try await on(CloudWelcomeViewController.self)
        let email = CloudEmailViewController(context: context, http: cloud)
        let code = CloudEmailCodeViewController(context: context, email: "alex@example.com", http: cloud, sentAt: Date())
        navigation.pushViewController(email, animated: false)
        navigation.pushViewController(code, animated: false)
        XCTAssertEqual(stack, ["Start", "Welcome", "Email", "EmailCode"])
        await cloud.answer("GET /v1/servers", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        await CloudScreens.signedIn(account, method: .email, context: context, from: code)
        await settle("the welcome on top") { top === welcome && still }
        XCTAssertEqual(stack, ["Start", "Welcome"], "a used code left on screen")
        XCTAssertNil(CloudScreens.account)
        await settle("the welcome says so") { welcome.toast.message != nil }
        XCTAssertEqual(welcome.toast.message, Strings.CloudConnect.expired)
        guard case .signedOut = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    private static func picture(_ color: UIColor) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).image { context in
            color.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
        }
    }

    /// Finding 7. A create left behind (Back while its name was on its way),
    /// answering while another form is open with another picture, writes
    /// nothing: no picture, no "made here", no report. The create that is
    /// taken keeps the picture its own form had as it was sent.
    func testALateCreateTakesNoPictureAndTheTakenOneItsOwn() async throws {
        await lists(["acme"])
        await serves("happy", "active")
        await cloud.hold("POST /v1/servers")
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        list.create.primaryAction?.performWithSender(nil, target: nil)
        let first = try await on(CloudCreateViewController.self)
        first.picture.choose(Self.picture(.red))
        first.field.text.text = "happy"
        first.primary.tapped()
        await settle("the name sent") { await cloud.count("POST /v1/servers") == 1 }
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        await settle("the list at rest") { isList(driver.screen, reloading: false) }

        // Another form, another picture; the first create answers only now.
        list.create.primaryAction?.performWithSender(nil, target: nil)
        let second = try await on(CloudCreateViewController.self)
        XCTAssertNotIdentical(second, first)
        second.picture.choose(Self.picture(.blue))
        let blue = await second.picture.jpeg()
        await cloud.release("POST /v1/servers")
        await quiet()
        XCTAssertTrue(top === second)
        XCTAssertFalse(OnboardingFlow.created.contains(origin("happy")), "a create nobody waited for was kept as made here")
        XCTAssertTrue(OnboardingFlow.serverPictures.isEmpty, "a create nobody waited for took a picture")
        XCTAssertEqual(reportedCreates, [], "a create nobody waited for was reported")

        // This form's own: taken, with its own picture.
        await serves("other", "active")
        await cloud.answer("POST /v1/servers", 201, #"{"server":\#(server("other"))}"#)
        second.field.text.text = "other"
        second.primary.tapped()
        await settle("the picture kept") { OnboardingFlow.serverPictures[origin("other")] != nil }
        XCTAssertEqual(OnboardingFlow.serverPictures[origin("other")], blue)
        XCTAssertNil(OnboardingFlow.serverPictures[origin("happy")])
        XCTAssertTrue(OnboardingFlow.created.contains(origin("other")))
        XCTAssertEqual(reportedCreates, [true])
    }

    /// Finding 8. Back on Connecting as an animated pop: the model is told
    /// as the pop begins, so the server's answer arriving while it still
    /// animates is nobody's: nothing signs in, nothing opens over the list.
    func testBackIsToldAsTheAnimatedPopBegins() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.hold("GET /v0/server/access")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        _ = try await on(CloudConnectingViewController.self)
        await settle("the server asked") { await cloud.count("GET /v0/server/access") == 1 }

        navigation.popViewController(animated: true)
        XCTAssertNotNil(navigation.transitionCoordinator, "the pop isn't animated")
        await settle("Back told") { isList(driver.screen) }
        XCTAssertNotNil(navigation.transitionCoordinator, "Back was told only once the pop had ended")
        await cloud.release("GET /v0/server/access")
        await settle("the pop") { still }
        await quiet()
        XCTAssertTrue(top === list, "\(stack)")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        let asked = await cloud.asked
        XCTAssertFalse(asked.contains("GET /v0/authentication"), "the answer during the pop signed in")
        XCTAssertTrue(connections.accounts.isEmpty)
        XCTAssertNil(connections.activeID)
    }

    /// Finding 8. The edge swipe, driven as a finger does
    /// (`InteractivePop`): while the finger is down, the server's answer
    /// waits. Let go halfway and it comes back: no Back, and the answer is
    /// taken once the stack is still (here, a failure Connecting says).
    /// Swiped all the way: Back as the finger lets go, and the answer
    /// coming during the rest of the pop is nobody's.
    func testAnEdgeSwipeIsBackOnlyWhenItGoesOn() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.answer("GET \(origin("acme"))/v0/server/access", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        await cloud.hold("GET /v0/server/access")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        await settle("the server asked") { await cloud.count("GET /v0/server/access") == 1 }
        var swipe = InteractivePop()
        navigation.delegate = swipe
        defer { navigation.delegate = nil }

        // A finger halfway, the answer meanwhile, then let go: it comes back.
        navigation.popViewController(animated: true)
        await settle("the swipe begun") { navigation.transitionCoordinator?.isInteractive == true }
        swipe.interaction.update(0.4)
        await cloud.release("GET /v0/server/access")
        await quiet()
        guard case .connecting = driver.screen else { return XCTFail("taken while the finger was down: \(driver.screen)") }
        swipe.interaction.cancel()
        await settle("the swipe back") { still && top === connecting }
        await settle("the answer taken once still") { if case .failed = driver.screen { true } else { false } }
        XCTAssertTrue(top === connecting, "\(stack)")
        await settle("the failure said") { !connecting.primary.isHidden }
        XCTAssertTrue(CloudScreens.account === account)

        // Try Again, then all the way: Back as the finger lets go.
        await cloud.answer("GET \(origin("acme"))/v0/server/access", 200, #"{"access":"active"}"#)
        await cloud.hold("GET /v0/server/access")
        connecting.primary.tapped()
        await settle("asked again") { await cloud.count("GET /v0/server/access") == 2 }
        swipe = InteractivePop()
        navigation.delegate = swipe
        navigation.popViewController(animated: true)
        await settle("the swipe begun") { navigation.transitionCoordinator?.isInteractive == true }
        swipe.interaction.update(0.6)
        await quiet()
        guard case .connecting = driver.screen else { return XCTFail("Back before the finger let go: \(driver.screen)") }
        swipe.interaction.finish()
        await settle("Back told") { isList(driver.screen) }
        await cloud.release("GET /v0/server/access")
        await settle("the pop") { still }
        await quiet()
        XCTAssertTrue(top === list, "\(stack)")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        XCTAssertNil(connections.activeID, "the answer during the pop opened the server")
    }

    /// Finding 10. A server made here and opened is created, not joined; a
    /// listed server new to the phone is joined.
    func testAServerMadeHereIsCreatedNotJoined() async throws {
        await lists([])
        await serves("happy", "active")
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("the server open") { connections.activeID != nil }
        XCTAssertEqual(reportedCreates, [true])
        XCTAssertEqual(reportedJoins, [], "a create was reported as a join")

        navigation.setViewControllers([start], animated: false)
        await lists(["happy", "acme"])
        await serves("acme", "active")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        await settle("acme open") { connections.active.map { connections.server(for: $0.id) == origin("acme") } == true }
        await settle("the join reported") { reportedJoins.count == 1 }
        XCTAssertEqual(reportedJoins, [connections.activeID].compactMap { $0 })
        XCTAssertEqual(reportedCreates, [true])
    }

    // MARK: The second review's findings

    /// A JWT for `audience`, unsigned, as the accounts service's sign-ins hand them over.
    private func jwt(_ audience: String) -> String { token(for: audience) }

    private func typeCode(_ text: String, into field: CloudField) {
        field.text.text = text
        (field.text.delegate as? CloudEmailStepViewController)?.edited()
    }

    /// Finding 1. From account A's servers an invite for B is scanned; it
    /// is for another email, and the person signs in as B with their
    /// email and its code. B's sign-in is the invite's own: the steps it
    /// took over the flow's welcome go when the invite takes their place,
    /// which is no Back, so B stays signed in, joins and enters the
    /// server.
    func testAnotherEmailSignedInFromAScannedInviteEntersTheServer() async throws {
        invitesReadMe = true
        await lists(["globex"])
        await serves("acme", "active")
        await cloud.answer("POST /v1/invites/preview", 200, #"{"server":{"name":"acme","displayName":null,"image":null},"inviter":{"name":null,"image":null},"roleName":"Member","expiresAt":null}"#)
        await cloud.answer("POST /v1/invites/accept", 403, #"{"code":"email_mismatch","error":"This invitation is for another email address.","emailHint":"s…@…"}"#)
        await cloud.answer("POST /v2/auth/email/start", 202, "{}")
        await cloud.answer("POST /v2/auth/email/verify", 200, #"{"id_token":"\#(jwt("happy"))","expires_in":300}"#)
        await cloud.answer("POST /v1/session", 200, #"{"access_token":"\#(jwt(HappyCloud.api + "/"))","refresh_token":"ar1","expires_in":3600}"#)
        await cloud.answer("GET /v1/me", 200, #"{"id":"b1","name":"Sam","email":"sam@example.com"}"#)
        let cloud = cloud, daemon = daemon
        CloudScreens.inviteHTTP = cloud
        CloudScreens.inviteFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        addTeardownBlock { @MainActor in
            CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
            CloudScreens.inviteFlow = { try ServerSignInFlow.cloud($0) }
            CloudScreens.pendingJoin = nil
        }
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("globex", in: list)

        // Scanned: refused for another email; Sign in with another email.
        list.openInvite(.invite(Self.invite))
        let invite = try await on(CloudInviteViewController.self)
        await settle("Join offered") { if case .offered = invite.phase { true } else { false } }
        invite.primary.tapped()
        await settle("the other email said") { if case .refused = invite.phase { true } else { false } }
        invite.primary.tapped()
        let theirs = try await on(CloudWelcomeViewController.self)
        XCTAssertNil(CloudScreens.account)
        XCTAssertEqual(stack, ["Start", "Welcome", "Invite", "Welcome"])

        // B's email, then its code: B is let in to the invite's server.
        await cloud.answer("POST /v1/invites/accept", 200, #"{"server":\#(server("acme"))}"#)
        theirs.email.tapped()
        let address = try await on(CloudEmailViewController.self)
        typeCode("sam@example.com", into: address.field)
        address.primary.tapped()
        let code = try await on(CloudEmailCodeViewController.self)
        XCTAssertEqual(stack, ["Start", "Welcome", "Invite", "Welcome", "Email", "EmailCode"])
        typeCode("123456", into: code.field)
        await settle("B signed in") { CloudScreens.account != nil }
        let signedIn = try XCTUnwrap(CloudScreens.account)

        // The invite takes the sign-in's place and joins; Connecting enters the server.
        await settle("acme entered and open") { connections.activeID != nil }
        XCTAssertTrue(CloudScreens.account === signedIn, "B was signed out by a Back nobody pressed")
        let opened = try XCTUnwrap(connections.active)
        XCTAssertEqual(connections.server(for: opened.id), origin("acme"))
        let accepted = await cloud.count("POST /v1/invites/accept")
        XCTAssertEqual(accepted, 2, "the refusal, then B's join")
    }

    /// Finding 2. A new member's `enter` runs out of time while the
    /// server is asked the name it suggests: Try Again shows on
    /// Connecting. The name then comes back: no Create your profile is
    /// put up over Try Again, and nothing is written to the server.
    func testAnEnterThatRanOutWhileTheNameWasReadPutsUpNoProfile() async throws {
        driver.runner.limits.enter = .milliseconds(400)
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        await daemon.hold("GET /v0/profile")
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        await settle("the name being read") { await daemon.requests.contains("GET /v0/profile") }
        await settle("Try Again, the enter out of time") { if case .failed = driver.screen { true } else { false } }
        await daemon.release("GET /v0/profile")
        // Past the keyboard's wait a profile's push makes (`KeyboardPush`).
        try await Task.sleep(for: .milliseconds(1500))
        XCTAssertTrue(top === connecting, "a profile over Try Again: \(stack)")
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudProfileViewController }, "\(stack)")
        let asked = await daemon.requests
        XCTAssertFalse(asked.contains("PATCH /v0/profile"), "a name written for an enter nobody waits for")
        XCTAssertTrue(connections.accounts.isEmpty)
    }

    /// Finding 5. A waitlisted server stored, and something covers the
    /// flow before its answer is taken; the flow is then put away. The
    /// row stays (nothing undoes a store another attempt may take up),
    /// but what a restart shows of it, its name and the email of its
    /// waitlist, is written only when the model takes the answer: here,
    /// never.
    func testAKeptServersNameAndEmailAreWrittenOnlyWhenItsAnswerIsTaken() async throws {
        let name = "kept\(Int.random(in: 100_000...999_999))"
        await lists([], waitlist: true)
        await serves(name, "waitlisted")
        open()
        let form = try await on(CloudWaitlistViewController.self)
        // The moment it is stored, something covers the flow.
        var cover: CloudCover?
        let connections = connections
        let watching = context.account.observeAccounts { _ in
            if cover == nil, !connections.waitlisted.isEmpty { cover = CloudScreens.cover() }
        }
        form.field.text.text = name
        form.primary.tapped()
        await lists([name], waitlist: true)
        await settle("stored, then covered") { cover != nil }
        await settle("its answer held") { driver.runner.holding }
        guard case .keeping = driver.screen else { return XCTFail("taken under the cover: \(driver.screen)") }
        driver.offScreen()
        cover?.release()
        watching.cancel()
        await quiet()
        XCTAssertEqual(connections.waitlisted.count, 1, "the store was undone")
        XCTAssertNil(OnboardingCache.title(origin(name)), "its name written for an answer nobody took")
        XCTAssertNil(CloudScreens.waitlistEmails[origin(name)], "its email written for an answer nobody took")
    }

    /// Finding 7. A creates a server here and opens it; without a restart
    /// B signs in and opens the same server as a member new to the phone:
    /// that is B's join, and it is reported.
    func testAnotherMemberOpeningAServerMadeHereIsAJoin() async throws {
        await lists([])
        await serves("happy", "active")
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("A's server open") { connections.activeID != nil }
        XCTAssertEqual(reportedCreates, [true])
        XCTAssertEqual(reportedJoins, [])

        navigation.setViewControllers([start], animated: false)
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u2","methods":[]}"#)
        await lists(["happy"], email: "sam@example.com")
        account = CloudAccount.preview(token: "other", http: cloud)
        open()
        let list = try await on(CloudServersViewController.self)
        try await row("happy", in: list).tapped()
        await settle("B's sign-in kept beside A's") { connections.accounts.count == 2 }
        await settle("B's join reported") { reportedJoins.count == 1 }
        XCTAssertEqual(reportedCreates, [true])
    }

    // MARK: The same account signing in again

    /// A session of the account `sub`, as the API issues one: its token names the account.
    private func session(_ sub: String, _ n: Int) -> (CloudAccount, String) {
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        let token = encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.api + "/", "sub": sub, "n": n]) + ".c2ln"
        return (CloudAccount.preview(token: token, http: cloud), token)
    }

    private func bearers(_ request: String) async -> [String?] {
        await cloud.requests.filter { "\($0.method) \($0.url.path)" == request }.map { $0.headers["Authorization"] }
    }

    /// A list read again answered under an invite, and before it was
    /// taken the same account signed in again (its session's own `sub`).
    /// The screens stay, what was held stays and is taken once the
    /// invite goes, and nothing is read again for it.
    func testTheSameAccountSigningInAgainKeepsItsScreensAndWhatWasHeld() async throws {
        let (first, _) = session("alex", 1)
        account = first
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await lists(["acme", "globex"])
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("read again") { await cloud.count("GET /v1/servers") == 2 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await cloud.release("GET /v1/servers")
        await settle("the list held") { driver.runner.holding }

        let (again, _) = session("alex", 2)
        CloudScreens.account = again
        XCTAssertTrue(driver.runner.holding, "what was held for the account was dropped")
        XCTAssertTrue(navigation.viewControllers.contains(list), "the account's screens were replaced: \(stack)")
        await quiet()
        let reads = await cloud.count("GET /v1/servers")
        XCTAssertEqual(reads, 2, "read again for the same account")
        // The invite put away: what was held is taken. (The list read again as it shows is held.)
        await cloud.hold("GET /v1/servers")
        await back()
        _ = try await row("globex", in: list)
        XCTAssertTrue(top === list)
        XCTAssertTrue(CloudScreens.account === again)
        await cloud.release("GET /v1/servers")
    }

    /// A create sent under the old session reaches the API after the
    /// same account signed in again, and is refused for its session: it
    /// is asked again under the new one, in the same effect, and the
    /// server is made, connected and opened. Never `expired`, never
    /// signed out.
    func testACallTheOldSessionWasRefusedIsAskedAgainUnderTheNewOne() async throws {
        let (first, old) = session("alex", 1)
        account = first
        await lists([])
        await serves("happy", "active")
        open()
        let create = try await on(CloudCreateViewController.self)
        await cloud.hold("POST /v1/servers")
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("sent") { await cloud.count("POST /v1/servers") == 1 }

        let (again, new) = session("alex", 2)
        CloudScreens.account = again
        await cloud.end(old)
        await lists(["happy"])
        await cloud.release("POST /v1/servers")
        await settle("the server open") { connections.activeID != nil }
        let sent = await bearers("POST /v1/servers")
        XCTAssertEqual(sent, ["Bearer \(old)", "Bearer \(new)"], "asked again under the new session, once")
        XCTAssertTrue(CloudScreens.account === again, "signed out")
        XCTAssertEqual(reportedCreates, [true])
    }

    /// The old session's `expired`, held under an invite from before the
    /// same account signed in again, is not given: the read is asked
    /// again under the new session, and the account stays signed in.
    func testAnExpiredHeldFromBeforeTheSameAccountsSignInIsAskedAgain() async throws {
        let (first, old) = session("alex", 1)
        account = first
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await cloud.end(old)
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("read again") { await cloud.count("GET /v1/servers") == 2 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await lists(["acme", "globex"])
        await cloud.release("GET /v1/servers")
        await settle("the old session's expired held") { driver.runner.holding }

        let (again, new) = session("alex", 2)
        CloudScreens.account = again
        await settle("asked again") { await cloud.count("GET /v1/servers") == 3 }
        let sent = await bearers("GET /v1/servers")
        XCTAssertEqual(sent.last, "Bearer \(new)")
        // The list read again as it shows waits: what shows is the read asked again.
        await cloud.hold("GET /v1/servers")
        await back()
        _ = try await row("globex", in: list)
        XCTAssertTrue(CloudScreens.account === again, "the old session's expired signed the account out")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        await cloud.release("GET /v1/servers")
    }

    /// An `expired` held from before the same account signed in again,
    /// whose limit has passed meanwhile, can't be asked again within it:
    /// it is `failed`, never `expired`. The list stays as it was, signed in.
    func testAHeldExpiredThatCannotBeAskedAgainIsFailedNeverExpired() async throws {
        driver.runner.limits.load = .milliseconds(300)
        let (first, old) = session("alex", 1)
        account = first
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await cloud.end(old)
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("read again") { await cloud.count("GET /v1/servers") == 2 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await cloud.release("GET /v1/servers")
        await settle("the old session's expired held") { driver.runner.holding }
        try? await Task.sleep(for: .milliseconds(500))

        let (again, _) = session("alex", 2)
        CloudScreens.account = again
        await quiet()
        let reads = await cloud.count("GET /v1/servers")
        XCTAssertEqual(reads, 2, "asked again past its limit")
        await back()
        await quiet()
        XCTAssertTrue(CloudScreens.account === again, "signed out by the old session's expired")
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        XCTAssertTrue(top === list)
    }

    /// Desktop's bug: a create outstanding for A was sent again after B
    /// signed in. Another account's sign-in (another `sub`) is another
    /// account: A's create, refused, is never asked again; the flow
    /// starts again for B, and nothing is made for B.
    func testAnotherAccountsSignInNeverAsksTheOldAccountsCallAgain() async throws {
        let (first, old) = session("alex", 1)
        account = first
        await lists([])
        await serves("happy", "active")
        open()
        let create = try await on(CloudCreateViewController.self)
        await cloud.hold("POST /v1/servers")
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("sent") { await cloud.count("POST /v1/servers") == 1 }

        await lists(["globex"])
        let (sam, _) = session("sam", 1)
        CloudScreens.account = sam
        await cloud.end(old)
        await cloud.release("POST /v1/servers")
        let theirs = try await on(CloudServersViewController.self)
        _ = try await row("globex", in: theirs)
        await quiet()
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1, "A's create was sent again as B")
        XCTAssertTrue(CloudScreens.account === sam)
        XCTAssertNil(connections.activeID)
        XCTAssertEqual(reportedCreates, [], "A's create was reported")
    }

    /// Back from the list after the same account signed in again signs
    /// out the session the flow now acts as: the new one.
    func testBackAfterTheSameAccountSignedInAgainSignsItOut() async throws {
        let (first, _) = session("alex", 1)
        account = first
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        let (again, _) = session("alex", 2)
        CloudScreens.account = again
        account = nil
        await back()
        XCTAssertNil(CloudScreens.account, "Back left the account signed in")
        guard case .closed = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    /// An invite's Connecting asked a token under the old session, which
    /// the API refused once the same account had signed in again: asked
    /// again under the new session, the server is entered, and nobody is
    /// signed out.
    func testAnInvitesConnectingAsksAgainUnderTheSameAccountsNewSession() async throws {
        let (first, old) = session("alex", 1)
        account = first
        await lists(["globex"])
        await serves("acme", "active")
        await cloud.answer("POST /v1/invites/preview", 200, #"{"server":{"name":"acme","displayName":null,"image":null},"inviter":{"name":null,"image":null},"roleName":"Member","expiresAt":null}"#)
        await cloud.answer("POST /v1/invites/accept", 200, #"{"server":\#(server("acme"))}"#)
        let cloud = cloud, daemon = daemon
        CloudScreens.inviteHTTP = cloud
        CloudScreens.inviteFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        addTeardownBlock { @MainActor in
            CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
            CloudScreens.inviteFlow = { try ServerSignInFlow.cloud($0) }
        }
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("globex", in: list)
        list.openInvite(.invite(Self.invite))
        let invite = try await on(CloudInviteViewController.self)
        await settle("Join offered") { if case .offered = invite.phase { true } else { false } }
        await cloud.hold("POST /v1/servers/acme/token")
        invite.primary.tapped()
        await settle("the token asked") { await cloud.count("POST /v1/servers/acme/token") == 1 }

        let (again, new) = session("alex", 2)
        CloudScreens.account = again
        await cloud.end(old)
        await cloud.release("POST /v1/servers/acme/token")
        await settle("acme open") { connections.activeID != nil }
        let sent = await bearers("POST /v1/servers/acme/token")
        XCTAssertEqual(sent, ["Bearer \(old)", "Bearer \(new)"])
        XCTAssertTrue(CloudScreens.account === again, "the old session's end signed the new one out")
    }

    /// Once the same account has signed in again, the name the person
    /// typed is still there, on the same form, and the account stays.
    func testTheNameTypedStaysWhenTheSameAccountSignsInAgain() async throws {
        let (first, _) = session("alex", 1)
        account = first
        await lists([])
        open()
        let create = try await on(CloudCreateViewController.self)
        create.field.text.text = "happy"
        create.edited()
        let (again, _) = session("alex", 2)
        CloudScreens.account = again
        await quiet()
        XCTAssertTrue(top === create, "the form was replaced: \(stack)")
        XCTAssertEqual(create.field.text.text, "happy")
        guard case .naming = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    // MARK: Desktop's review, on this phone

    /// Desktop's bug: a load answered in time while covered came back as
    /// a timeout once the cover outlasted its limit. An answer that came
    /// in time has answered: the list is the one read.
    func testAnAnswerThatCameInTimeIsTakenThoughItsCoverOutlastedTheLimit() async throws {
        driver.runner.limits.load = .milliseconds(300)
        await lists(["acme"])
        open()
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        await lists(["acme", "globex"])
        await cloud.hold("GET /v1/servers")
        foreground()
        await settle("read again") { await cloud.count("GET /v1/servers") == 2 }
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        await cloud.release("GET /v1/servers")
        await settle("the read held") { driver.runner.holding }
        try? await Task.sleep(for: .milliseconds(900))
        // The list read again as it shows waits: what shows is the answer held.
        await cloud.hold("GET /v1/servers")
        await back()
        _ = try await row("globex", in: list)
        XCTAssertTrue(isList(driver.screen), "\(driver.screen)")
        await cloud.release("GET /v1/servers")
    }

    /// Desktop's bug: following a server's link dismissed a failed flow,
    /// and the dismissal's clean-up removed the server's saved sign-in.
    /// Here the flow put away over a failed connect, and the server
    /// switched to in the same call stack, leaves its sign-in as it was:
    /// it opens.
    func testFollowingAServersLinkOverAFailedFlowKeepsItsSignIn() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        open()
        var list = try await on(CloudServersViewController.self)
        try await row("acme", in: list).tapped()
        await settle("acme open") { connections.activeID != nil }
        let id = try XCTUnwrap(connections.activeID)
        let credential = connections.credential(for: id)
        XCTAssertNotNil(credential)

        // Again, and this time the server can't be asked: Try Again.
        navigation.popToRootViewController(animated: false)
        open()
        list = try await on(CloudServersViewController.self)
        await cloud.answer("GET \(origin("acme"))/v0/server/access", 500, "{}")
        try await row("acme", in: list).tapped()
        await settle("failed") { if case .failed = driver.screen { true } else { false } }

        // The server's link: the flow put away and the server opened, at once.
        driver.leaving(navigation)
        navigation.popToRootViewController(animated: false)
        try await context.account.switchAccount(to: id)
        await quiet()
        XCTAssertEqual(connections.activeID, id)
        XCTAssertEqual(connections.credential(for: id), credential, "the dismissal changed the server's sign-in")
        XCTAssertTrue(connections.accounts.contains { $0.id == id })
    }

    /// Desktop's bug: a sign-in that failed, then succeeded from
    /// elsewhere, stayed shown as failed. The flow's welcome said its
    /// sign-in failed; a welcome over an invite over it signs the
    /// account in: once they are put away the flow shows the list it read,
    /// never the failed welcome.
    func testASignInThatFailedThenSucceededElsewhereShowsTheList() async throws {
        await lists(["acme"])
        open(signedIn: false)
        let welcome = try await on(CloudWelcomeViewController.self)
        welcome.warn(Strings.HappyCloud.failure(CloudAccountError.invalidResponse))
        navigation.pushViewController(CloudInviteViewController(context: context, link: .invalid), animated: false)
        let over = CloudWelcomeViewController(context: context)
        navigation.pushViewController(over, animated: false)
        let signIn = Task { await CloudScreens.signedIn(account, method: .email, context: context, from: over) }
        await settle("read") { await cloud.count("GET /v1/servers") == 1 }
        navigation.popToViewController(navigation.viewControllers.first { driver.shows($0) } ?? start, animated: false)
        await signIn.value
        let list = try await on(CloudServersViewController.self)
        _ = try await row("acme", in: list)
        XCTAssertFalse(navigation.viewControllers.contains(welcome), "the failed welcome stayed: \(stack)")
    }
}

/// The edge swipe's interactive pop, driven by the test as a finger would:
/// `interaction.update`, then `cancel` (let go halfway) or `finish`.
@MainActor
private final class InteractivePop: NSObject, UINavigationControllerDelegate, UIViewControllerAnimatedTransitioning {
    let interaction = UIPercentDrivenInteractiveTransition()

    func navigationController(_ navigationController: UINavigationController, animationControllerFor operation: UINavigationController.Operation,
                              from fromVC: UIViewController, to toVC: UIViewController) -> (any UIViewControllerAnimatedTransitioning)? {
        operation == .pop ? self : nil
    }

    func navigationController(_ navigationController: UINavigationController,
                              interactionControllerFor animationController: any UIViewControllerAnimatedTransitioning) -> (any UIViewControllerInteractiveTransitioning)? {
        interaction
    }

    nonisolated func transitionDuration(using transitionContext: (any UIViewControllerContextTransitioning)?) -> TimeInterval { 0.3 }

    nonisolated func animateTransition(using transitionContext: any UIViewControllerContextTransitioning) {
        MainActor.assumeIsolated {
            guard let from = transitionContext.view(forKey: .from), let to = transitionContext.view(forKey: .to),
                  let toController = transitionContext.viewController(forKey: .to) else { return transitionContext.completeTransition(false) }
            transitionContext.containerView.insertSubview(to, belowSubview: from)
            to.frame = transitionContext.finalFrame(for: toController)
            let width = transitionContext.containerView.bounds.width
            UIView.animate(withDuration: 0.3, delay: 0, options: .curveLinear, animations: { from.frame.origin.x = width }) { _ in
                transitionContext.completeTransition(!transitionContext.transitionWasCancelled)
            }
        }
    }
}
#endif
