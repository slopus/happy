#if canImport(UIKit)
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// Happy Cloud's accounts API and its servers, as the servers flow calls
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

/// The servers flow on the phone (`CloudFlowDriver`), end to end against a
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
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: .inMemory(),
            agentTransport: { _ in daemon }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        accounts.agentConnections.tokens = OAuthTokenClient(http: cloud)
        context = AppContext(account: accounts, variant: .preview, version: "test")
        driver = CloudScreens.driver(for: context)
        driver.makeFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        account = CloudAccount.savable(http: cloud)
        start = UIViewController()
        navigation = UINavigationController(rootViewController: start)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        self.window = window
        await cloud.answer("GET /v1/me", 200, #"{"account":{"id":"a1","email":"alex@example.com"}}"#)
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

    /// Your servers over the first screen, signed in, its list read.
    @discardableResult
    private func open() async throws -> ServersViewController {
        let directory = try XCTUnwrap(context.account.cloudDirectory)
        if directory.entry(for: account) == nil { try await directory.keep(account) }
        let servers = ServersViewController(context: context)
        navigation.pushViewController(servers, animated: false)
        await settle("the list read") { servers.sections.first?.home != nil && navigation.transitionCoordinator == nil }
        return servers
    }

    private func on<T: UIViewController>(_ type: T.Type) async throws -> T {
        await settle("\(type) on top") { top is T && navigation.transitionCoordinator == nil }
        return try XCTUnwrap(top as? T, "\(stack)")
    }

    private func row(_ name: String, in servers: ServersViewController) throws -> CloudServerRow {
        try XCTUnwrap(servers.sections.lazy.compactMap { $0.rows[name] }.first, name)
    }

    /// Back, as the bar's button or the edge swipe pops.
    private func back() async {
        navigation.popViewController(animated: false)
        await settle("the pop") { navigation.transitionCoordinator == nil }
        try? await Task.sleep(for: .milliseconds(50))
    }

    // MARK: The paths

    /// No server, no waitlist: Create a server asks its name over Your servers,
    /// makes it, and it opens.
    func testAFirstServerIsMadeConnectedAndOpened() async throws {
        await lists([])
        await serves("happy", "active")
        let servers = try await open()
        XCTAssertTrue(servers.isEmpty)
        XCTAssertEqual(stack, ["Start", "Servers"], "nothing opens by itself")
        servers.secondary.tapped()
        let create = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Create"])
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle("the server open") { connections.activeID != nil }
        guard case .entered = driver.screen else { return XCTFail("\(driver.screen)") }
        XCTAssertEqual(connections.accounts.first?.server, origin("happy"))
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 1)
    }

    /// Back from the form is Your servers as it was, and its flow is over: the
    /// form doesn't come again by itself.
    func testBackFromTheFirstServersFormIsYourServers() async throws {
        await lists([])
        let servers = try await open()
        servers.secondary.tapped()
        _ = try await on(CloudCreateViewController.self)
        await back()
        XCTAssertTrue(top === servers, "\(stack)")
        XCTAssertTrue(servers.isEmpty)
        XCTAssertEqual(driver.screen, .closed)
        await quiet()
        XCTAssertTrue(top === servers, "\(stack)")
        XCTAssertNotNil(context.account.cloudDirectory?.entry(for: account), "Back signed out")
    }

    /// No server, the waitlist on: Reserve server handle. "You're on the
    /// waitlist" comes only once the server is kept; it asks again as the
    /// app comes back, and opens the server by itself once let in.
    func testAFirstServerOnTheWaitlistIsReservedKeptAndLetIn() async throws {
        await lists([], waitlist: true)
        await serves("hello", "waitlisted")
        try await open().secondary.tapped()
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

    /// With servers, Create a server gives the form by the list's own
    /// answer: Create your server, or Reserve server handle while servers
    /// start on the waitlist.
    func testCreateOpensTheFormTheListsAnswerNames() async throws {
        for waitlist in [false, true] {
            await lists(["acme"], waitlist: waitlist)
            let servers = try await open()
            XCTAssertFalse(servers.isEmpty)
            servers.secondary.tapped()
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
        let list = try await open()
        try row("acme", in: list).tapped()
        await settle("the server open") { connections.activeID != nil }
        XCTAssertEqual(connections.accounts.first?.server, origin("acme"))
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudProfileViewController }, "a named member is never asked")
    }

    /// Back on Connecting after a failure is Your servers; Back from there
    /// keeps the account.
    func testBackFromAFailedConnectAndFromYourServersKeepsTheAccount() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.answer("GET \(origin("acme"))/v0/server/access", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        let list = try await open()
        try row("acme", in: list).tapped()
        let connecting = try await on(CloudConnectingViewController.self)
        await settle("the failure said") { !connecting.primary.isHidden }
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        await back()
        XCTAssertEqual(stack, ["Start"])
        XCTAssertNotNil(context.account.cloudDirectory?.entry(for: account), "Back signed out")
    }

    /// Back while a server is being asked: Your servers at once, and the late
    /// answer opens and keeps nothing.
    func testBackWhileConnectingLeavesAndTheLateAnswerOpensNothing() async throws {
        await lists(["acme"])
        await serves("acme", "active")
        await cloud.hold("GET /v0/server/access")
        let list = try await open()
        try row("acme", in: list).tapped()
        _ = try await on(CloudConnectingViewController.self)
        await settle("the server asked") { await cloud.count("GET /v0/server/access") == 1 }
        await back()
        XCTAssertTrue(top === list, "\(stack)")
        await cloud.release("GET /v0/server/access")
        await quiet()
        XCTAssertTrue(top === list, "the late answer moved the screen: \(stack)")
        XCTAssertTrue(connections.accounts.isEmpty, "the late answer kept the server")
        XCTAssertEqual(driver.screen, .closed)
    }

    /// No server, the chat on: Create a server opens the chat, never the form.
    func testAFirstServerIsMadeInTheChatWhereItIsOn() async throws {
        driver.chats = OnboardingChatFake(scene: .options)
        driver.chatPending = .memory()
        defer { (driver.chats, driver.chatPending) = (nil, .standard) }
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[],"onboarding_chat":true,"account":{"id":"a1"}}"#)
        let servers = try await open()
        XCTAssertTrue(servers.isEmpty)
        servers.secondary.tapped()
        let chat = try await on(CloudOnboardingChatViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "OnboardingChat"])
        await settle("the chat made") { chat.server != nil }
    }

    /// Back from the account's first chat: Your servers, still signed in,
    /// with the unfinished server in it at once, first; its row is the same
    /// chat again. Nothing is made without a tap, before or after.
    func testBackFromTheFirstChatListsItsServerAndResumesIt() async throws {
        let fake = OnboardingChatFake(scene: .options)
        driver.chats = fake
        driver.chatPending = .memory()
        defer { (driver.chats, driver.chatPending) = (nil, .standard) }
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[],"onboarding_chat":true,"account":{"id":"a1"}}"#)
        let servers = try await open()
        await quiet()
        XCTAssertEqual(stack, ["Start", "Servers"], "signing in made a server nobody asked for")
        servers.secondary.tapped()
        var chat = try await on(CloudOnboardingChatViewController.self)
        await settle("the chat made") { chat.server != nil }
        XCTAssertFalse(chat.navigationItem.hidesBackButton, "no Back from the account's only server")
        let made = #"{"id":"\#(fake.temporary.id)","name":"\#(fake.temporary.name)","url":"\#(origin("tmp"))/","role":"owner","onboarding_chat_open":true}"#
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[\#(server("acme")),\#(made)],"onboarding_chat":true,"account":{"id":"a1"}}"#)
        await cloud.hold("GET /v1/servers")
        await back()
        XCTAssertTrue(top === servers, "\(stack)")
        XCTAssertNotNil(context.account.cloudDirectory?.entry(for: account), "Back signed out")
        XCTAssertTrue(CloudScreens.account === account, "Back let the account go")
        XCTAssertEqual(driver.screen, .closed)
        XCTAssertEqual(servers.sections.first?.rows.count, 1, "the unfinished server is listed before the list is read again")
        await cloud.release("GET /v1/servers")
        await settle("the list read again") { servers.sections.first?.rows.count == 2 }
        servers.view.layoutIfNeeded()
        XCTAssertLessThan(try row(fake.temporary.id, in: servers).frame.minY, try row("acme", in: servers).frame.minY, "the unfinished one first")
        try row(fake.temporary.id, in: servers).tapped()
        chat = try await on(CloudOnboardingChatViewController.self)
        XCTAssertEqual(chat.server?.id, fake.temporary.id)
        XCTAssertEqual(stack, ["Start", "Servers", "OnboardingChat"])
    }

    /// An account that has servers gets the chat too, over them.
    func testCreateBesideAServerOpensTheChat() async throws {
        driver.chatPending = .memory()
        driver.chats = OnboardingChatFake(scene: .options)
        defer { (driver.chats, driver.chatPending) = (nil, .standard) }
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[\#(server("acme"))],"onboarding_chat":true,"account":{"id":"a1"}}"#)
        let servers = try await open()
        servers.secondary.tapped()
        _ = try await on(CloudOnboardingChatViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "OnboardingChat"])
        await settle("the chat made") { (top as? CloudOnboardingChatViewController)?.server != nil }
        await back()
        XCTAssertTrue(top === servers)
    }

    /// The computer's screen, signed in with no server.
    private func computer(known: Set<String> = [], over servers: ServersViewController? = nil) async throws -> ConnectViewController {
        let directory = try XCTUnwrap(context.account.cloudDirectory)
        if directory.entry(for: account) == nil { try await directory.keep(account) }
        let connect = ConnectViewController(context: context, known: known)
        navigation.pushViewController(connect, animated: false)
        await settle("the computer") { connect.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
        return connect
    }

    /// Continue on mobile with no server: the chat over the computer's
    /// screen. Once its server is made, Back is Your servers with it, in
    /// one move; signed in still.
    func testContinueOnMobileIsTheChatAndBackIsYourServers() async throws {
        let fake = OnboardingChatFake(scene: .options)
        (driver.chats, driver.chatPending) = (fake, .memory())
        defer { (driver.chats, driver.chatPending) = (nil, .standard) }
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[],"onboarding_chat":true,"account":{"id":"a1"}}"#)
        let connect = try await computer()
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.continueOnMobile)
        connect.secondary.tapped()
        XCTAssertTrue(connect.secondary.isLoading)
        let chat = try await on(CloudOnboardingChatViewController.self)
        await settle("the chat made") { chat.server != nil && stack == ["Start", "Servers", "OnboardingChat"] }
        XCTAssertEqual(stack, ["Start", "Servers", "OnboardingChat"])
        await cloud.hold("GET /v1/servers")
        await back()
        let servers = try XCTUnwrap(top as? ServersViewController, "\(stack)")
        XCTAssertNotNil(try row(fake.temporary.id, in: servers), "the unfinished server is there before the list is read again")
        XCTAssertNotNil(context.account.cloudDirectory?.entry(for: account), "Back signed out")
        await cloud.release("GET /v1/servers")
    }

    /// The name form in its place has made nothing yet: Back is the
    /// computer's screen as it was, ready for another tap.
    func testBackFromContinueOnMobilesFormIsTheComputer() async throws {
        await lists([])
        let connect = try await computer()
        connect.secondary.tapped()
        _ = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Connect", "Create"])
        await back()
        XCTAssertTrue(top === connect, "\(stack)")
        XCTAssertEqual(driver.screen, .closed)
        await settle("the button back") { !connect.secondary.isLoading }
        XCTAssertTrue(connect.secondary.isEnabled)
    }

    /// A server has appeared since the screen opened (Happy Desktop made
    /// it): Continue on mobile makes no other, and Your servers has it. One
    /// that was there as Create server on Desktop was tapped is not new.
    func testContinueOnMobileMakesNothingWhereAServerHasAppeared() async throws {
        await lists(["acme"])
        let connect = try await computer()
        connect.secondary.tapped()
        let servers = try await on(ServersViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers"], "in the computer's place")
        XCTAssertNotNil(try row("acme", in: servers))
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 0)
        servers.primary.tapped()
        let over = try await on(ConnectViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Connect"])
        over.secondary.tapped()
        _ = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Connect", "Create"])
    }

    /// The list can't be read: the reason, on the same screen, and nothing made.
    func testContinueOnMobileOfflineStaysAndSaysSo() async throws {
        await cloud.answer("GET /v1/servers", 503, "{}")
        let connect = try await computer()
        connect.secondary.tapped()
        await settle("the reason") { connect.toast.message != nil && !connect.secondary.isLoading }
        XCTAssertNotNil(connect.toast.message)
        XCTAssertTrue(top === connect)
        let made = await cloud.count("POST /v1/servers")
        XCTAssertEqual(made, 0)
    }

    /// The chat refused (turned off since the list was read): the name form in its place.
    func testAChatThatCantBeMadeIsTheNameForm() async throws {
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[],"onboarding_chat":true,"account":{"id":"a1"}}"#)
        await cloud.answer("POST /v1/servers", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        try await open().secondary.tapped()
        _ = try await on(CloudCreateViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "Create"])
    }

    /// The account's only server, its chat's Complete failing: Try again is
    /// offered and Back is there, which is Your servers. Opened again it is the
    /// same chat, and its Complete connects.
    func testBackFromAChatWhoseCompleteFailedKeepsTheAccount() async throws {
        let chats = FailingChat()
        driver.chats = chats
        driver.chatPending = .memory()
        defer { (driver.chats, driver.chatPending) = (nil, .standard) }
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[{"id":"tmp","name":"tmp","url":"\#(origin("tmp"))/","role":"owner","onboarding_chat_open":true}],"onboarding_chat":true,"account":{"id":"a1","email":"alex@example.com"}}"#)
        let servers = try await open()
        XCTAssertEqual(stack, ["Start", "Servers"], "an open chat waits for its tap")
        try row("tmp", in: servers).tapped()
        var chat = try await on(CloudOnboardingChatViewController.self)
        XCTAssertEqual(stack, ["Start", "Servers", "OnboardingChat"])
        await settle("Complete offered") { chat.state.completable }
        XCTAssertFalse(chat.navigationItem.hidesBackButton)
        try button("cloud-chat-complete", in: chat).onTap?()
        await settle("the failure said") { chat.state.problem != nil }
        XCTAssertFalse(chat.navigationItem.hidesBackButton)
        let retry = try button("cloud-chat-retry", in: chat)
        XCTAssertFalse(retry.isHidden)
        retry.onTap?()
        await settle("completed again") { await chats.completes == 2 && chat.state.problem != nil }
        await back()
        XCTAssertTrue(top === servers, "\(stack)")
        XCTAssertNotNil(context.account.cloudDirectory?.entry(for: account), "Back signed out")
        XCTAssertEqual(driver.screen, .closed)

        try row("tmp", in: servers).tapped()
        chat = try await on(CloudOnboardingChatViewController.self)
        await settle("the same chat") { chat.state.completable }
        XCTAssertEqual(chat.server?.id, "tmp")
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
