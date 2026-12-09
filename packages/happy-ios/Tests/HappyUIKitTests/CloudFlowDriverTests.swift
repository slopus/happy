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

/// A cloud server's daemon: ready, and nothing more.
private actor FlowDaemon: AgentTransport {
    private(set) var requests: [String] = []
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        requests.append("\(method) \(path)")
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
        poll = CloudWaitlistViewController.pollInterval
        // Every sign-in the server answers: a member it knows.
        await cloud.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
    }

    override func tearDown() async throws {
        // Nothing in the flow reads the account's own route: the flag and the email come with the list.
        let asked = await cloud.asked
        XCTAssertFalse(asked.contains("GET /v1/me"), "the flow read /v1/me: \(asked)")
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
}
#endif
