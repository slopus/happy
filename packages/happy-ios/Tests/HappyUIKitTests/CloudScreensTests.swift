#if canImport(UIKit)
import AuthenticationServices
@testable import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// The accounts service as Happy Cloud's screens call it: each request
/// kept, each answer given by path.
private actor CloudHTTP: HTTPTransport {
    var requests: [HTTPRequest] = []
    var answers: [String: (Int, String)] = [:]
    /// Paths whose answers wait for `release`, and the requests waiting.
    private var held: Set<String> = []
    private var waiting: [String: [CheckedContinuation<Void, Never>]] = [:]

    func answer(_ path: String, _ status: Int, _ body: String) { answers[path] = (status, body) }

    /// Requests to `path` get no answer until `release(path)`.
    func hold(_ path: String) { held.insert(path) }

    func release(_ path: String) {
        held.remove(path)
        waiting.removeValue(forKey: path)?.forEach { $0.resume() }
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let path = "\(request.method) \(request.url.path)"
        if held.contains(path) { await withCheckedContinuation { waiting[path, default: []].append($0) } }
        let (status, body) = answers[path] ?? (404, #"{"code":"not_found","error":"Not found."}"#)
        return HTTPResponse(status: status, body: Data(body.utf8))
    }
}

/// How often the waitlist asked.
private actor AsksCounter {
    var count = 0
    func add() { count += 1 }
}

/// A cloud server's daemon: each request kept, each answer by path.
private actor CloudDaemon: AgentTransport {
    var requests: [(method: String, path: String, body: Data?)] = []
    var answers: [String: String] = [:]
    /// Refusals by `METHOD path`, with words of the server's own.
    var refusals: [String: Int] = [:]
    func answer(_ path: String, _ body: String) { answers[path] = body }
    func refuse(_ request: String, _ status: Int?) { refusals[request] = status }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        requests.append((method, path, body))
        if let status = refusals["\(method) \(path)"] { return HTTP1Response(status: status, body: Data(#"{"code":"internal","error":"Internal boom"}"#.utf8)) }
        return HTTP1Response(status: 200, body: Data((answers[path] ?? "{}").utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() async {}
}

/// An access token for `audience`, as the accounts service issues one: unsigned.
private func token(for audience: String) -> String {
    func encode(_ object: [String: Any]) -> String {
        try! JSONSerialization.data(withJSONObject: object).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": audience, "sub": "steve"]) + ".c2ln"
}

/// Happy Cloud's Create and Join buttons do what they say, and say why
/// when they can't: a tap once returned at once, without a request or a
/// word, because the screen checked the loading state `RoundButton` had
/// just set for it. A tap here is the button's own `tapped`, as a touch
/// runs it.
@MainActor
final class CloudScreensTests: XCTestCase {
    private func context(_ variant: AppVariant = .preview) -> AppContext {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        return AppContext(account: account, variant: variant, version: "test")
    }

    /// On screen, as a tap needs it.
    private var window: UIWindow?
    private func show(_ screen: UIViewController) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = screen
        window.makeKeyAndVisible()
        self.window = window
        screen.view.layoutIfNeeded()
    }

    override func tearDown() {
        window?.isHidden = true
        window = nil
        CloudScreens.account = nil
        super.tearDown()
    }

    /// The connect flow as Happy Cloud opens it, signed in as `account`:
    /// its first screen (Your servers, being read) in a navigation on
    /// screen, over `under` where there is one. `load` stands in for the
    /// list `GET /v1/servers` answers, with `waitlist` and `email` as the
    /// same answer's setting and account; without it the list is read
    /// through the account. `http` and `daemon` are where its servers'
    /// sign-ins go.
    private func flow(_ account: CloudAccount, context: AppContext? = nil, under: UIViewController? = nil, waitlist: Bool = false, email: String? = nil,
                      http: CloudHTTP? = nil, daemon: CloudDaemon? = nil,
                      load: (@MainActor () throws -> [CloudServer])? = nil) -> (driver: CloudFlowDriver, navigation: UINavigationController) {
        let context = context ?? self.context()
        CloudScreens.account = account
        let driver = CloudScreens.driver(for: context)
        if let http {
            let daemon = daemon ?? CloudDaemon()
            driver.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
        }
        if let load {
            driver.loads = {
                do {
                    let home = CloudFlowDriver.Model.Home(waitlist: waitlist, servers: try load().map { CloudFlowServer($0) }, account: email.map { CloudMe(id: "a1", email: $0) })
                    return CloudFlowAnswer(.home(home))
                } catch {
                    return CloudFlowAnswer(.failed, why: error)
                }
            }
        }
        let first = CloudScreens.first(context: context)
        let navigation = UINavigationController(rootViewController: under ?? first)
        if under != nil { navigation.pushViewController(first, animated: false) }
        show(navigation)
        return (driver, navigation)
    }

    /// Your servers in `flow`'s navigation, once it is there.
    private func list(in navigation: UINavigationController) async throws -> CloudServersViewController {
        await settle { navigation.topViewController is CloudServersViewController && navigation.transitionCoordinator == nil }
        return try XCTUnwrap(navigation.topViewController as? CloudServersViewController, "\(navigation.viewControllers)")
    }

    private func settle(until done: () async -> Bool) async {
        for _ in 0..<200 {
            if await done() { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    func testTappingCreateCreatesTheServerAndATakenNameSaysSo() async throws {
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[]}"#)
        await http.answer("POST /v1/servers", 409, #"{"code":"taken","error":"That name is taken."}"#)
        let (_, navigation) = flow(CloudAccount.preview(token: "account", http: http), http: http)
        // No server yet: Create your server in the list's place.
        await settle { navigation.topViewController is CloudCreateViewController && navigation.transitionCoordinator == nil }
        let screen = try XCTUnwrap(navigation.topViewController as? CloudCreateViewController, "\(navigation.viewControllers)")
        screen.field.text.text = "happy"
        screen.primary.tapped()
        await settle { screen.toast.message == "That name is taken." }
        XCTAssertEqual(screen.toast.message, "That name is taken.")
        await settle { !screen.primary.isLoading }
        XCTAssertTrue(screen.field.text.isEnabled, "the name is the person's again")

        // The keyboard's return goes through the same button, once it's on.
        screen.primary.isEnabled = true
        await http.answer("POST /v1/servers", 500, #"{"code":"internal","error":"Something broke."}"#)
        _ = screen.textFieldShouldReturn(screen.field.text)
        await settle { screen.toast.message == "Something broke." }
        XCTAssertEqual(screen.toast.message, "Something broke.")
        await settle { !screen.primary.isLoading }
        XCTAssertTrue(navigation.topViewController === screen, "a name not taken on stays on its form")

        await http.answer("POST /v1/servers", 201, #"{"server":{"id":"s1","name":"happy","url":"https://happy.happy-clusters.com/","role":"owner","createdAt":"2026-11-06T10:00:00Z"}}"#)
        screen.primary.tapped()
        await settle { await http.requests.contains { $0.url.path == "/v1/servers/s1/token" } }
        let created = await http.requests.last { $0.method == "POST" && $0.url.path == "/v1/servers" }
        XCTAssertEqual(created?.url.absoluteString, HappyCloud.api + "/v1/servers")
        XCTAssertEqual(created?.headers["Authorization"], "Bearer account")
        XCTAssertEqual(try created.flatMap { try JSONSerialization.jsonObject(with: $0.body ?? Data()) as? [String: String] }, ["name": "happy"])
        // Made: marked as created here, then asked and signed in to as any server.
        XCTAssertTrue(OnboardingFlow.created.contains("https://happy.happy-clusters.com"))
        OnboardingFlow.created = []
        OnboardingFlow.serverPictures = [:]
    }

    /// An account's first server, made, whose sign-in then fails (offline,
    /// Back on Create your profile): Connecting says why over Your
    /// servers, which now lists it, with Try Again and Back to servers.
    /// Create, with no list under it, once stayed, and trying again asked
    /// for the same name, now taken. (It used to land on a new list; the
    /// flow's model keeps the failure on Connecting, whose Back to servers
    /// is that list.)
    func testAFirstServerWhoseSignInFailsSaysSoOverTheList() async throws {
        let origin = HappyCloud.server(named: "happy")
        let http = CloudHTTP()
        await http.answer("POST /v1/servers", 201, #"{"server":{"id":"s1","name":"happy","url":"\#(origin)/","role":"owner"}}"#)
        await http.answer("POST /v1/servers/s1/token", 500, #"{"code":"internal","error":"Something broke."}"#)
        await http.answer("GET /v1/servers", 200, #"{"servers":[]}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let start = UIViewController()
        let (_, navigation) = flow(account, under: start, http: http)
        await settle { navigation.topViewController is CloudCreateViewController && navigation.transitionCoordinator == nil }
        let create = try XCTUnwrap(navigation.topViewController as? CloudCreateViewController, "\(navigation.viewControllers)")
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"happy","url":"\#(origin)/","role":"owner"}]}"#)
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle { navigation.topViewController is CloudConnectingViewController && navigation.transitionCoordinator == nil }
        let connecting = try XCTUnwrap(navigation.topViewController as? CloudConnectingViewController, "\(navigation.viewControllers)")
        XCTAssertEqual(navigation.viewControllers.count, 3, "Connecting over the list, in Create's place: \(navigation.viewControllers)")
        XCTAssertTrue(navigation.viewControllers.first === start)
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudCreateViewController }, "never Create again")
        await settle { connecting.toast.message != nil }
        XCTAssertEqual(connecting.toast.message, "Something broke.")
        XCTAssertFalse(connecting.primary.isHidden, "no Try Again")
        connecting.secondary?.tapped()
        let list = try await list(in: navigation)
        XCTAssertEqual(navigation.viewControllers.count, 2)
        await settle { Self.find("cloud-server-happy", in: list.view) != nil }
        XCTAssertNotNil(Self.find("cloud-server-happy", in: list.view), "the server made is there to join")
        let made = await http.requests.filter { $0.method == "POST" && $0.url.path == "/v1/servers" }.count
        XCTAssertEqual(made, 1, "made once")
        XCTAssertTrue(CloudScreens.account === account)
        OnboardingFlow.created = []
        OnboardingFlow.serverPictures = [:]
    }

    /// Happy Cloud's waitlist after all: a server made on Create your
    /// server (the list said servers are made straight away), then asked
    /// with its token (`GET /v0/server/access`), says waitlisted. Its
    /// reservation, joined, takes Create's place, the server kept signed
    /// in, never the bare waitlisted screen that lets the sign-in go. Once
    /// the server says active Connecting takes its place by itself and
    /// signs in with the token of that answer. A server that says banned
    /// shows the banned screen.
    func testAWaitlistedServerShowsItsScreenUntilItIsLetIn() async throws {
        let origin = HappyCloud.server(named: "happy")
        let serverToken = token(for: origin + "/")
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[]}"#)
        await http.answer("POST /v1/servers", 201, #"{"server":{"id":"s1","name":"happy","url":"\#(origin)/","role":"owner"}}"#)
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(serverToken)","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/server/access", 200, #"{"access":"waitlisted"}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let context = context()
        let (_, navigation) = flow(account, context: context, under: UIViewController(), http: http)
        await settle { navigation.topViewController is CloudCreateViewController && navigation.transitionCoordinator == nil }
        let create = try XCTUnwrap(navigation.topViewController as? CloudCreateViewController, "\(navigation.viewControllers)")
        create.field.text.text = "happy"
        create.primary.tapped()
        await settle { navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil }
        let reservation = try XCTUnwrap(navigation.topViewController as? CloudWaitlistViewController, "\(navigation.viewControllers)")
        XCTAssertEqual(reservation.reserved?.name, "happy")
        XCTAssertEqual(reservation.titleLabel.string, Strings.CloudWaitlist.joinedTitle)
        XCTAssertTrue(navigation.viewControllers.dropLast().last is CloudServersViewController, "over Your servers, which lists it: \(navigation.viewControllers)")
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServerAccessViewController || $0 is CloudCreateViewController },
                       "\(navigation.viewControllers)")
        let asked = await http.requests.first { $0.url.path == "/v0/server/access" }
        XCTAssertEqual(asked?.url.absoluteString, origin + "/v0/server/access")
        XCTAssertEqual(asked?.headers["Authorization"], "Bearer \(serverToken)")
        // Kept on the phone, waitlisted, with the token the server answered.
        await settle { reservation.connection != nil }
        let kept = try XCTUnwrap(reservation.connection, "the server made isn't kept")
        XCTAssertTrue(context.account.agentConnections.isWaitlisted(kept))
        await settle {
            let tokens = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }.count
            let asks = await http.requests.filter { $0.url.path == "/v0/server/access" }.count
            return tokens == asks
        }
        let tokens = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }.count
        let asks = await http.requests.filter { $0.url.path == "/v0/server/access" }.count
        XCTAssertEqual(tokens, asks, "kept with the token it had, not another")
        OnboardingFlow.created = []
        OnboardingFlow.serverPictures = [:]

        // Let in: Connecting, by itself, as the app comes back.
        try await Task.sleep(for: .milliseconds(300))
        await http.answer("GET /v0/server/access", 200, #"{"access":"active"}"#)
        await http.hold("GET /v0/authentication")
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        await settle { navigation.topViewController is CloudConnectingViewController }
        XCTAssertTrue(navigation.topViewController is CloudConnectingViewController, "let in, yet no Connecting")
        await http.release("GET /v0/authentication")

        // Another account's server, banned: its screen, over the list.
        let other = CloudHTTP()
        let banned = HappyCloud.server(named: "acme")
        await other.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s2","name":"acme","url":"\#(banned)/","role":"member"}]}"#)
        await other.answer("POST /v1/servers/s2/token", 200, #"{"access_token":"\#(token(for: banned + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await other.answer("GET /v0/server/access", 200, #"{"access":"banned"}"#)
        window?.isHidden = true
        let (_, next) = flow(CloudAccount.preview(token: "other", http: other), context: self.context(), under: UIViewController(), http: other)
        let list = try await list(in: next)
        await settle { Self.find("cloud-server-acme", in: list.view) != nil }
        (Self.find("cloud-server-acme", in: list.view) as? CloudServerRow)?.tapped()
        await settle { (next.topViewController as? CloudServerAccessViewController)?.access == .banned && next.transitionCoordinator == nil }
        let screen = try XCTUnwrap(next.topViewController as? CloudServerAccessViewController, "\(next.viewControllers)")
        XCTAssertEqual(screen.access, .banned)
        XCTAssertEqual(screen.titleLabel.string, "This server is unavailable")
        XCTAssertEqual(screen.bodyLabel.string, "This Happy Cloud server has been suspended. Contact support if you think this is a mistake.")
        XCTAssertEqual(screen.primary.title, Strings.CloudConnect.backToServers)
        XCTAssertNil(screen.secondary)
    }

    /// A waitlisted server is kept by the flow's `keep`, once for each
    /// time the server says waitlisted to a fresh ask (the model's rule),
    /// with the token of that answer and no request of its own, and it is
    /// You're on the waitlist only once the phone has stored it. One whose
    /// keeping failed is Connecting's Try Again, never the reservation;
    /// Try Again asks the server again and keeps it.
    func testAWaitlistedServerWhoseKeepFailedIsTryAgain() async throws {
        let origin = HappyCloud.server(named: "happy")
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"happy","url":"\#(origin)/","role":"owner"}]}"#)
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/server/access", 200, #"{"access":"waitlisted"}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let context = context()
        let (driver, navigation) = flow(account, context: context, under: UIViewController(), http: http)
        // The first keep fails (its sign-in can't be made); the next works.
        final class Flows { var made = 0 }
        let flows = Flows()
        driver.makeFlow = { origin in
            flows.made += 1
            if flows.made == 1 { throw URLError(.notConnectedToInternet) }
            return try ServerSignInFlow.cloud(origin, http: http, makeTransport: { _ in CloudDaemon() })
        }
        let list = try await list(in: navigation)
        await settle { Self.find("cloud-server-happy", in: list.view) != nil }
        (Self.find("cloud-server-happy", in: list.view) as? CloudServerRow)?.tapped()
        await settle { (navigation.topViewController as? CloudConnectingViewController)?.primary.isHidden == false && navigation.transitionCoordinator == nil }
        let connecting = try XCTUnwrap(navigation.topViewController as? CloudConnectingViewController, "\(navigation.viewControllers)")
        XCTAssertFalse(connecting.primary.isHidden, "no Try Again for a keep that failed")
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudWaitlistViewController }, "the waitlist showed for a server not kept: \(navigation.viewControllers)")
        XCTAssertEqual(flows.made, 1, "a keep that failed was tried again behind the screen")

        // Try Again: asked again, kept, and only then the reservation.
        connecting.primary.tapped()
        await settle { navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil }
        let reservation = try XCTUnwrap(navigation.topViewController as? CloudWaitlistViewController, "\(navigation.viewControllers)")
        let kept = try XCTUnwrap(reservation.connection, "the reservation showed before its server was kept")
        XCTAssertTrue(context.account.agentConnections.isWaitlisted(kept))
        XCTAssertEqual(context.account.agentConnections.accounts.count, 1)
        let tokens = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }.count
        XCTAssertEqual(tokens, 2, "one token for each ask, none for the keep")
    }

    /// The waitlist asks at once when the app comes back, not at its next
    /// turn, and every 15 seconds otherwise; the banned screen never asks.
    func testTheWaitlistAsksAtOnceWhenTheAppComesBack() async throws {
        XCTAssertEqual(CloudServerAccessViewController.pollInterval, .seconds(15))
        let asks = AsksCounter()
        let screen = CloudServerAccessViewController(context: context(), access: .waitlisted, check: {
            await asks.add()
            return .waitlisted
        }, answered: { _, _ in XCTFail("the same answer went on") }, back: { _ in })
        let navigation = UINavigationController(rootViewController: screen)
        show(navigation)
        await settle { navigation.transitionCoordinator == nil && screen.view.window != nil }
        var count = await asks.count
        XCTAssertEqual(count, 0, "asked before its first turn")
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        await settle { await asks.count == 1 }
        count = await asks.count
        XCTAssertEqual(count, 1, "not asked when the app came back")
        XCTAssertTrue(navigation.topViewController === screen)

        let banned = CloudServerAccessViewController(context: context(), access: .banned, check: {
            await asks.add()
            return .banned
        }, answered: { _, _ in }, back: { _ in })
        navigation.setViewControllers([banned], animated: false)
        await settle { banned.view.window != nil }
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try? await Task.sleep(for: .milliseconds(100))
        count = await asks.count
        XCTAssertEqual(count, 1, "the banned screen asked")
        XCTAssertNil(banned.secondary)
        XCTAssertEqual(banned.primary.title, Strings.CloudConnect.backToServers)
    }

    /// A member a cloud server has no profile for (`userId` null) gets
    /// Create your profile, offered Apple's name from this sign-in, else
    /// the server's suggestion; what they give is saved as their name,
    /// never one made up, then their picture. Back saves nothing, and the
    /// screen says the server needs a name.
    func testANamelessMemberIsAskedTheirNameOnConnect() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = CloudHTTP()
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        let daemon = CloudDaemon()
        await daemon.answer("/v0/health", #"{"ready":true}"#)
        await daemon.answer("/v0/profile", #"{"profile":{"name":"Steve K","email":"s@example.com","updatedAt":0,"version":"v0"}}"#)
        func connect(apple: String?) async throws -> (CloudConnectingViewController, CloudProfileViewController, UINavigationController) {
            CloudScreens.appleName = apple
            let screen = CloudConnectingViewController(context: context(), account: CloudAccount.preview(token: "account", http: http),
                                                       server: CloudServer(id: "s1", name: "acme", url: origin + "/", role: .member))
            screen.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
            let navigation = UINavigationController(rootViewController: screen)
            show(navigation)
            await settle { navigation.topViewController is CloudProfileViewController && navigation.transitionCoordinator == nil }
            let profile = try XCTUnwrap(navigation.topViewController as? CloudProfileViewController, "no profile step")
            profile.view.layoutIfNeeded()
            return (screen, profile, navigation)
        }

        // The server's suggestion, then Back: nothing saved, and why.
        var (screen, profile, navigation) = try await connect(apple: nil)
        XCTAssertEqual(profile.titleLabel.string, "Create your profile")
        XCTAssertEqual(profile.bodyLabel.string, "How your team sees you on acme. You can always change this later.")
        XCTAssertEqual(profile.nameField.text.text, "Steve K")
        XCTAssertEqual(profile.picture.button.title(for: .normal), "Add photo")
        XCTAssertEqual(profile.picture.seed, "acme", "the server's identity picks the placeholder, never a name")
        XCTAssertTrue(profile.primary.isEnabled)
        navigation.popViewController(animated: false)
        await settle { screen.toast.message == Strings.ServerSignIn.nameNeeded }
        XCTAssertEqual(screen.toast.message, Strings.ServerSignIn.nameNeeded)
        let none = await daemon.requests.contains { $0.method != "GET" }
        XCTAssertFalse(none, "no name made up")
        window?.isHidden = true

        // Apple's name over the suggestion. An empty name can't continue;
        // a refused one says so in the same words whatever the server said.
        (screen, profile, navigation) = try await connect(apple: "Steve Korshakov")
        XCTAssertEqual(profile.nameField.text.text, "Steve Korshakov")
        XCTAssertEqual(profile.picture.seed, "acme")
        profile.nameField.text.text = "  "
        profile.edited()
        XCTAssertFalse(profile.primary.isEnabled, "no name, no Continue")
        profile.nameField.text.text = "Steve"
        profile.edited()
        XCTAssertEqual(profile.picture.seed, "acme", "the placeholder doesn't follow the typing")
        profile.choose(CloudProfileViewController.previewPhoto())
        XCTAssertEqual(profile.picture.button.title(for: .normal), "Change photo")
        await daemon.refuse("PATCH /v0/profile", 500)
        profile.primary.tapped()
        await settle { profile.toast.isShowing }
        XCTAssertEqual(profile.toast.message, "Couldn’t save your name. Check your connection and try again.")
        await settle { !profile.primary.isLoading }
        let unsentPhoto = await daemon.requests.contains { $0.method == "PUT" }
        XCTAssertFalse(unsentPhoto, "no picture before a name")

        // Continue saves the name, with the suggested email, then the picture.
        await daemon.refuse("PATCH /v0/profile", nil)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        profile.primary.tapped()
        await settle { await daemon.requests.contains { $0.method == "PUT" } }
        let writes = await daemon.requests.filter { $0.method != "GET" }
        XCTAssertEqual(writes.map(\.method), ["PATCH", "PATCH", "PUT"])
        XCTAssertEqual(writes.last?.path, "/v0/profile/photo")
        XCTAssertEqual(writes.last?.body?.prefix(2), Data([0xFF, 0xD8]), "a JPEG")
        let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(writes[1].body)) as? [String: Any]
        XCTAssertEqual(body?["name"] as? String, "Steve")
        XCTAssertEqual(body?["email"] as? String, "s@example.com")
        await settle { !profile.primary.isLoading }
        XCTAssertTrue(navigation.topViewController === profile && navigation.viewControllers.count == 2,
                      "the server opens from the profile: nothing pops back to Connecting")
        XCTAssertEqual(screen.bodyLabel.string, Strings.HappyCloud.connectingBody, "and nothing failed")
        XCTAssertEqual(screen.context.account.agentConnections.accounts.count, 1, "the server is kept")
        XCTAssertNil(CloudScreens.appleName)
        XCTAssertNil(CloudScreens.takePhotoNote(), "the picture went")
        window?.isHidden = true
    }

    /// A picture that doesn't upload never holds the person up: the server
    /// is kept, and it is said once they have landed.
    func testAPictureThatDoesntUploadIsSaidAfterLanding() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = CloudHTTP()
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        let daemon = CloudDaemon()
        await daemon.answer("/v0/health", #"{"ready":true}"#)
        await daemon.answer("/v0/profile", #"{"profile":{"name":null,"updatedAt":0,"version":"v0"}}"#)
        await daemon.refuse("PUT /v0/profile/photo", 500)
        CloudScreens.appleName = nil
        let screen = CloudConnectingViewController(context: context(), account: CloudAccount.preview(token: "account", http: http),
                                                   server: CloudServer(id: "s1", name: "acme", url: origin + "/", role: .member))
        screen.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
        let navigation = UINavigationController(rootViewController: screen)
        show(navigation)
        await settle { navigation.topViewController is CloudProfileViewController && navigation.transitionCoordinator == nil }
        let profile = try XCTUnwrap(navigation.topViewController as? CloudProfileViewController)
        XCTAssertEqual(profile.nameField.text.text ?? "", "", "no suggestion, an empty field")
        XCTAssertEqual(profile.picture.seed, "acme")
        XCTAssertFalse(profile.primary.isEnabled)
        profile.nameField.text.text = "Steve"
        profile.edited()
        profile.choose(CloudProfileViewController.previewPhoto())
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        profile.primary.tapped()
        await settle { !profile.primary.isLoading }
        XCTAssertTrue(navigation.topViewController === profile, "opened from the profile")
        XCTAssertNil(profile.toast.message, "the name went")
        let patches = await daemon.requests.filter { $0.method == "PATCH" }
        let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(patches.first?.body)) as? [String: Any]
        XCTAssertNil(body?["email"], "no suggested email, none sent")
        XCTAssertEqual(CloudScreens.takePhotoNote(), "Your photo didn’t upload. You can add it later in Settings › Profile.")
        XCTAssertNil(CloudScreens.takePhotoNote(), "said once")
    }

    /// A member the server already has a name for is never asked again.
    func testANamedMemberIsNotAsked() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = CloudHTTP()
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        let daemon = CloudDaemon()
        await daemon.answer("/v0/health", #"{"ready":true}"#)
        let screen = CloudConnectingViewController(context: context(), account: CloudAccount.preview(token: "account", http: http),
                                                   server: CloudServer(id: "s1", name: "acme", url: origin + "/", role: .member))
        screen.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
        let navigation = UINavigationController(rootViewController: screen)
        show(navigation)
        await settle { await daemon.requests.contains { $0.path == "/v0/health" } }
        try? await Task.sleep(for: .milliseconds(300))
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudProfileViewController })
        let asked = await daemon.requests.contains { $0.path.hasPrefix("/v0/profile") }
        XCTAssertFalse(asked)
    }

    // MARK: The welcome and sign-in

    /// Desktop's five Cloud slides and the sign-in under them: Apple's
    /// where Start is, Google's under it, GitHub's and email's under that,
    /// one set of pills, 12 apart, all as wide; ⋯ in the bar.
    func testTheWelcomeShowsTheCloudSlidesOverTheSignIn() {
        let welcome = CloudWelcomeViewController(context: context())
        show(UINavigationController(rootViewController: welcome))
        XCTAssertEqual(CloudWelcomeViewController.slides.map(\.title), Strings.CloudConnect.slides.map(\.title))
        XCTAssertEqual(CloudWelcomeViewController.slides.map(\.body), Strings.CloudConnect.slides.map(\.body))
        XCTAssertEqual(CloudWelcomeViewController.slides.map(\.art), [.cloud, .scene(.robot), .scene(.closedLock), .scene(.sparkles), .scene(.openHands)])
        XCTAssertEqual(welcome.gallery.dots.numberOfPages, 5)
        XCTAssertEqual(welcome.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "cloud-welcome-more")
        let buttons = [welcome.appleButton, welcome.google, welcome.github, welcome.email]
        XCTAssertEqual(buttons.map(\.provider), [.apple, .google, .github, .email])
        XCTAssertEqual(buttons.map(\.accessibilityIdentifier), ["cloud-apple", "cloud-google", "cloud-github", "cloud-email"])
        XCTAssertEqual(buttons.map(\.accessibilityLabel), ["Sign in with Apple", "Continue with Google", "Sign in with GitHub", "Continue with email"])
        XCTAssertEqual(buttons.map(\.label.string), buttons.map(\.accessibilityLabel))
        XCTAssertEqual(Set(buttons.map(\.frame.width)), [welcome.github.frame.width])
        XCTAssertEqual(Set(buttons.map(\.frame.minX)), [welcome.github.frame.minX])
        XCTAssertEqual(Set(buttons.map(\.frame.height)), [50])
        for (upper, lower) in zip(buttons, buttons.dropFirst()) {
            XCTAssertEqual(upper.frame.maxY + 12, lower.frame.minY, lower.label.string)
        }
        XCTAssertGreaterThan(welcome.appleButton.frame.minY, welcome.gallery.frame.maxY)
        XCTAssertFalse(welcome.toast.isShowing)
        XCTAssertNil(Self.find("cloud-continue", in: welcome.view), "no Continue: the sign-in is here")
        XCTAssertNil(Self.find("cloud-connect", in: welcome.view), "no Other Ways to Sign In")
    }

    /// The pills are the first screen's two styles, in light and dark: no
    /// border, round ends, the words 17 semibold as Start's, the marks in
    /// one column 12 before words that start together, a little left of
    /// the middle. Apple's is Start's fill and keeps to Apple's rules in the
    /// same column: black with white ink and the White logo file on the
    /// light sky, white with black ink and the Black file on the dark, the
    /// file as tall as the button, centred on the column. The other three
    /// are Scan QR code's regular glass with the gradient's ink.
    func testTheSignInButtonsAreOneSetWithTheirMarksInAColumn() throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let welcome = CloudWelcomeViewController(context: context())
            let navigation = UINavigationController(rootViewController: welcome)
            navigation.overrideUserInterfaceStyle = style
            show(navigation)
            welcome.view.layoutIfNeeded()
            let traits = welcome.traitCollection
            for button in [welcome.appleButton, welcome.google, welcome.github, welcome.email] {
                let name = "\(button.label.string), \(style == .dark ? "dark" : "light")"
                XCTAssertEqual(button.layer.borderWidth, 0, name)
                XCTAssertEqual(button.layer.cornerRadius, 25, name)
                XCTAssertEqual(button.label.renderedStyle.face, TextStyles.roundButton(.large, display: .filled).face, "\(name): Start's words")
                let column = CGRect(x: button.bounds.width / 2 - 102, y: 15, width: 20, height: 20)
                if button.provider != .apple { XCTAssertEqual(button.mark.frame, column, name) }
                XCTAssertEqual(button.spinner.frame, column, name)
                XCTAssertEqual(button.label.frame.minX, column.maxX + 12, name)
                let style = button.label.renderedStyle
                XCTAssertEqual([style.size, style.lineHeightValue], [17, 22], name)
                XCTAssertEqual(style.face, .semiBold, name)
            }
            let apple = welcome.appleButton
            func rgb(_ color: UIColor?) -> [CGFloat] {
                var red: CGFloat = -1, green: CGFloat = -1, blue: CGFloat = -1, alpha: CGFloat = -1
                color?.resolvedColor(with: traits).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
                return [red, green, blue, alpha]
            }
            let dark = style == .dark
            let fill: [CGFloat] = dark ? [1, 1, 1, 1] : [0, 0, 0, 1]
            let ink: [CGFloat] = dark ? [0, 0, 0, 1] : [1, 1, 1, 1]
            XCTAssertEqual(rgb(apple.backgroundColor), fill)
            XCTAssertEqual(rgb(UIColor(apple.label.color)), ink)
            XCTAssertEqual(rgb(apple.spinner.color), ink)
            apple.isHighlighted = true
            XCTAssertEqual(apple.transform, CGAffineTransform(scaleX: 0.99, y: 0.99))
            apple.isHighlighted = false
            let logo = try XCTUnwrap((apple.mark as? UIImageView)?.image, "Apple's logo file")
            XCTAssertFalse(logo.isSymbolImage)
            let file = dark ? "SignInWithAppleLogo" : "SignInWithAppleLogoWhite"
            XCTAssertEqual(logo.pngData(), UIImage.happy(file)?.pngData(), file)
            XCTAssertEqual(logo.size, CloudProviderButtonLayout.Metrics.appleLogoFile, "Logo - SIWA - Left-aligned - Medium, 31 by 44")
            XCTAssertEqual(apple.mark.frame.height, 50)
            XCTAssertEqual(apple.mark.frame.minY, 0)
            XCTAssertEqual(apple.mark.frame.width / 50, 31 / 44, accuracy: 0.01, "uncropped, in its own proportions")
            XCTAssertEqual(apple.mark.frame.midX, apple.spinner.frame.midX, accuracy: 0.5, "on the marks' column")
            XCTAssertTrue(apple.clipsToBounds, "the file's padding inside the round ends")
            XCTAssertGreaterThanOrEqual(apple.bounds.width - apple.label.frame.maxX, apple.bounds.width * 0.08, "Apple's 8% after its words")
            for button in [welcome.google, welcome.github, welcome.email] {
                let name = "\(button.label.string), \(style == .dark ? "dark" : "light")"
                XCTAssertEqual(button.backgroundColor, .clear, name)
                let glass = try XCTUnwrap(button.subviews.compactMap { $0 as? UIVisualEffectView }.first, "\(name): Scan QR code's glass")
                XCTAssertTrue(glass.effect is UIGlassEffect, name)
                XCTAssertEqual(glass.frame, button.bounds, name)
                XCTAssertEqual(button.label.color, Palette.startText, name)
                XCTAssertEqual(button.spinner.color, UIColor(Palette.startText).resolvedColor(with: traits), name)
            }
        }
    }

    /// At the largest text size the slides' words grow, but the four
    /// sign-in buttons keep one height and their words their designed
    /// size: none is cut short.
    func testTheSignInButtonsKeepTheirSizeAtTheLargestText() {
        let welcome = CloudWelcomeViewController(context: context())
        let navigation = UINavigationController(rootViewController: welcome)
        navigation.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
        show(navigation)
        welcome.view.layoutIfNeeded()
        for button in [welcome.appleButton, welcome.google, welcome.github, welcome.email] {
            XCTAssertEqual(button.label.renderedStyle.size, TextStyles.cloudProviderButton.size, button.label.string)
            XCTAssertEqual(button.frame.height, 50, button.label.string)
            let words = button.label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)).width
            XCTAssertLessThanOrEqual(words, button.label.frame.width + 0.5, "\(button.label.string) is cut short")
        }
        func labels(_ view: UIView) -> [StyledLabel] { [view as? StyledLabel].compactMap { $0 } + view.subviews.flatMap(labels) }
        let slide = labels(welcome.gallery).first { $0.string == CloudWelcomeViewController.slides.first?.body }
        XCTAssertGreaterThan(slide?.renderedStyle.size ?? 0, TextStyles.startSlideBody.size, "the slides' words still grow")
    }

    /// A sign-in held open: what it answers once `finish` is given.
    @MainActor private final class HeldSignIn {
        var finish: CheckedContinuation<CloudAccount, any Error>?
        func attempt() async throws -> CloudAccount { try await withCheckedThrowingContinuation { finish = $0 } }
    }

    /// From a tap on Apple's, Google's or GitHub's until its sign-in ends,
    /// that pill spins where its mark was and nothing moves; all four are
    /// off, so another sign-in, or email, starts nothing. Cancelled (the
    /// sheet closed) or failed (no network, said over the buttons), all
    /// four are back as they were.
    func testASignInSpinsItsPillAndHoldsAllFourUntilItEnds() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        let navigation = UINavigationController(rootViewController: welcome)
        show(navigation)
        let buttons = [welcome.appleButton, welcome.google, welcome.github, welcome.email]
        let frames = buttons.map { [$0.frame, $0.label.frame] }
        let offline = URLError(.notConnectedToInternet)
        for provider in [CloudSignInProvider.apple, .google, .github] {
            for ending in [OAuthError.cancelled, offline] as [any Error] {
                let name = "\(provider), \(ending)"
                let held = HeldSignIn()
                let attempt = Task { await welcome.signIn(with: provider, held.attempt) }
                await settle { held.finish != nil }
                XCTAssertEqual(welcome.signingIn, provider, name)
                for button in buttons {
                    let tapped = button.provider == provider
                    XCTAssertFalse(button.isEnabled, name)
                    XCTAssertEqual(button.isBusy, tapped, name)
                    XCTAssertEqual(button.spinner.isAnimating, tapped, name)
                    XCTAssertEqual(button.mark.isHidden, tapped, name)
                    XCTAssertEqual([button.mark.alpha, button.label.alpha], tapped ? [1, 1] : [0.5, 0.5], name)
                    XCTAssertEqual(button.alpha, 1, "the pill itself keeps its fill: \(name)")
                    XCTAssertTrue(button.accessibilityTraits.contains(.notEnabled), name)
                }
                welcome.view.layoutIfNeeded()
                XCTAssertEqual(buttons.map { [$0.frame, $0.label.frame] }, frames, "nothing moves: \(name)")
                var second = false
                await welcome.signIn(with: .google) { second = true; throw OAuthError.cancelled }
                XCTAssertFalse(second, "no second sign-in: \(name)")
                XCTAssertEqual(welcome.signingIn, provider, name)
                welcome.email.tapped()
                XCTAssertTrue(navigation.topViewController === welcome, "email waits too: \(name)")
                held.finish?.resume(throwing: ending)
                await attempt.value
                XCTAssertNil(welcome.signingIn, name)
                for button in buttons {
                    XCTAssertTrue(button.isEnabled, name)
                    XCTAssertFalse(button.isBusy, name)
                    XCTAssertFalse(button.spinner.isAnimating, name)
                    XCTAssertFalse(button.mark.isHidden, name)
                    XCTAssertEqual([button.mark.alpha, button.label.alpha], [1, 1], name)
                    XCTAssertEqual(button.accessibilityTraits, .button, name)
                }
                XCTAssertEqual(welcome.toast.message, ending is OAuthError ? nil : Strings.HappyCloud.failure(offline), name)
            }
        }
    }

    /// Signed in, the pill spins until the servers have taken the
    /// welcome's place; the welcome after a sign-out is a new one, nothing
    /// spinning. Should a signed-in welcome come back, it is reset.
    func testASignInThatSucceedsSpinsUntilTheWelcomeGoesAndNeverAfter() async throws {
        defer { CloudScreens.account = nil }
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s9","name":"other","displayName":"Other","url":"https://other.happy-clusters.com/","image":null}]}"#)
        let welcome = CloudWelcomeViewController(context: context())
        let navigation = UINavigationController(rootViewController: welcome)
        show(navigation)
        let held = HeldSignIn()
        let attempt = Task { await welcome.signIn(with: .github, held.attempt) }
        await settle { held.finish != nil }
        held.finish?.resume(returning: CloudAccount.preview(token: "account", http: http))
        await attempt.value
        XCTAssertEqual(welcome.signingIn, .github, "still spinning as the next screen comes")
        XCTAssertTrue(welcome.github.spinner.isAnimating)
        XCTAssertFalse(welcome.email.isEnabled)
        await settle { navigation.topViewController is CloudServersViewController && navigation.transitionCoordinator == nil }
        let servers = try XCTUnwrap(navigation.topViewController as? CloudServersViewController)
        XCTAssertFalse(navigation.viewControllers.contains(welcome))
        CloudScreens.signedOut(context: context(), from: servers, under: try XCTUnwrap(CloudScreens.account))
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let again = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertNotIdentical(again, welcome)
        for button in [again.appleButton, again.google, again.github, again.email] {
            XCTAssertTrue(button.isEnabled)
            XCTAssertFalse(button.spinner.isAnimating)
        }
        navigation.setViewControllers([welcome], animated: false)
        await settle { welcome.signingIn == nil }
        XCTAssertNil(welcome.signingIn, "the signed-in welcome back on screen is reset")
        XCTAssertTrue(welcome.github.isEnabled)
        XCTAssertFalse(welcome.github.spinner.isAnimating)
    }

    /// The pass ended: the welcome says so over the buttons.
    func testAnEndedPassSaysSoAtTheTop() {
        let welcome = CloudWelcomeViewController(context: context(), expired: true)
        show(UINavigationController(rootViewController: welcome))
        welcome.viewDidAppear(false)
        XCTAssertEqual(welcome.toast.message, "Your Happy Cloud sign-in has ended. Sign in again.")
        XCTAssertEqual(welcome.toast.cardFrame.minY, welcome.view.safeAreaInsets.top + 8, accuracy: 0.5)
    }

    func testNativeAppleFailureIsFriendlyAndDoesNotReflow() async {
        let welcome = CloudWelcomeViewController(context: context())
        show(UINavigationController(rootViewController: welcome))
        let before = [welcome.gallery.frame, welcome.appleButton.frame, welcome.email.frame]
        await welcome.signIn(with: .apple) {
            throw NSError(domain: ASAuthorizationError.errorDomain, code: ASAuthorizationError.Code.unknown.rawValue)
        }
        XCTAssertEqual(welcome.toast.message, Strings.CloudConnect.appleFailed)
        XCTAssertEqual([welcome.gallery.frame, welcome.appleButton.frame, welcome.email.frame], before)
        XCTAssertEqual(welcome.toast.cardFrame.minY, welcome.view.safeAreaInsets.top + 8, accuracy: 0.5)
        let buttonPoint = welcome.appleButton.convert(CGPoint(x: welcome.appleButton.bounds.midX, y: welcome.appleButton.bounds.midY), to: welcome.toast)
        XCTAssertFalse(welcome.toast.point(inside: buttonPoint, with: nil), "a toast doesn't block touches outside its card")
        await welcome.signIn(with: .apple) { throw OAuthError.cancelled }
        XCTAssertFalse(welcome.toast.isShowing)
    }

    // MARK: Connect

    /// While the pass lasts the flow opens on Join a server; after, on the
    /// welcome.
    func testALivePassOpensOnTheServers() {
        CloudScreens.account = CloudAccount.preview(token: "account", http: CloudHTTP())
        XCTAssertTrue(CloudScreens.first(context: context()) is CloudServersViewController)
        CloudScreens.account = CloudAccount.preview(token: "account", expiresAt: Date(timeIntervalSinceNow: -60), http: CloudHTTP())
        XCTAssertTrue(CloudScreens.first(context: context()) is CloudWelcomeViewController)
        XCTAssertNil(CloudScreens.account)
    }

    /// The first slide's art is the cloud in liquid metal, 1.3 times the
    /// art's square; it moves while its screen shows and holds still when
    /// the screen goes.
    func testTheFirstSlideIsTheLiquidMetalCloudMovingOnlyWhileItShows() {
        let welcome = CloudWelcomeViewController(context: context())
        show(UINavigationController(rootViewController: welcome))
        welcome.gallery.isRunning = true
        let cloud = Self.find("cloud-liquid-metal", in: welcome.view) as? LiquidMetalView
        XCTAssertNotNil(cloud)
        XCTAssertEqual(cloud?.frame.width ?? 0, 124.8, accuracy: 0.5, "1.3 times the 96 art square, on whole pixels")
        XCTAssertEqual(cloud?.frame.height ?? 0, 124.8, accuracy: 0.5)
        XCTAssertEqual(cloud?.isPaused, false)
        welcome.gallery.isRunning = false
        XCTAssertEqual(cloud?.isPaused, true, "the screen went")
    }

    private static func tap(_ screen: CloudWelcomeViewController, _ times: Int, every seconds: TimeInterval, from start: Date) {
        for index in 0..<times { screen.logoTapped(at: start.addingTimeInterval(Double(index) * seconds)) }
    }

    func testTenTapsOnTheLogoWithinFourSecondsOpenTheTestSignInAndNothingFewer() async {
        let start = Date(timeIntervalSince1970: 1_000)
        let slow = CloudWelcomeViewController(context: context())
        let slowNavigation = UINavigationController(rootViewController: slow)
        show(slowNavigation)
        XCTAssertNotNil(slow.gallery.onArtTap, "the logo hears taps")
        Self.tap(slow, 9, every: 0.3, from: start)
        XCTAssertEqual(slowNavigation.viewControllers.count, 1, "nine taps")
        Self.tap(slow, 1, every: 0, from: start.addingTimeInterval(4.2))
        XCTAssertEqual(slowNavigation.viewControllers.count, 1, "the tenth came after four seconds")

        let quick = CloudWelcomeViewController(context: context())
        let navigation = UINavigationController(rootViewController: quick)
        show(navigation)
        Self.tap(quick, 10, every: 0.3, from: start)
        await settle { navigation.topViewController is CloudTestSignInViewController }
        let signIn = navigation.topViewController as? CloudTestSignInViewController
        signIn?.loadViewIfNeeded()
        let form = signIn?.testSignIn
        XCTAssertTrue(form?.password.text.isSecureTextEntry == true)
        XCTAssertNotNil(signIn.flatMap { Self.find("cloud-test-sign-in", in: $0.view) })
    }

    func testATestAccountSignsInWithItsPasswordAndSaysWhyNot() async throws {
        let http = CloudHTTP()
        let welcome = CloudWelcomeViewController(context: context())
        welcome.http = http
        let navigation = UINavigationController(rootViewController: welcome)
        show(navigation)
        Self.tap(welcome, 10, every: 0.1, from: Date())
        await settle { navigation.topViewController is CloudTestSignInViewController }
        let screen = try XCTUnwrap(navigation.topViewController as? CloudTestSignInViewController)
        screen.loadViewIfNeeded()
        let form = try XCTUnwrap(screen.testSignIn)

        form.button.tapped()
        await settle { !form.button.isLoading }
        XCTAssertEqual(screen.toast.message, "Enter the test account’s login and password.")
        let none = await http.requests
        XCTAssertEqual(none.count, 0)

        await http.answer("POST /v2/auth/password", 401, #"{"code":"invalid_credentials"}"#)
        form.login.text.text = " QA-iOS "
        form.password.text.text = "not-it"
        form.button.tapped()
        await settle { screen.toast.isShowing && !form.button.isLoading }
        XCTAssertEqual(screen.toast.message, "That login or password is wrong.")
        let tried = await http.requests.last
        XCTAssertEqual(tried?.url.absoluteString, HappyCloud.accounts + "/v2/auth/password")
        XCTAssertNil(tried?.headers["Authorization"])
        XCTAssertEqual(try tried.flatMap { try JSONSerialization.jsonObject(with: $0.body ?? Data()) as? [String: String] }, ["login": "qa-ios", "password": "not-it"])

        await http.answer("POST /v2/auth/password", 429, #"{"code":"locked","retryAfter":600}"#)
        form.button.tapped()
        await settle { screen.toast.message == "Too many tries. Try again in 10 min." }
        XCTAssertEqual(screen.toast.message, "Too many tries. Try again in 10 min.")
        await settle { !form.button.isLoading }

        let pass = Self.jwt(audience: HappyCloud.api + "/")
        await http.answer("POST /v2/auth/password", 200, #"{"id_token":"\#(Self.jwt(audience: "happy"))","expires_in":300}"#)
        await http.answer("POST /v1/session", 200, #"{"access_token":"\#(pass)","refresh_token":"ar1","expires_in":3600}"#)
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}]}"#)
        form.password.text.text = "right"
        form.button.tapped()
        // The stack holds the step going out until the push is over.
        await settle { navigation.topViewController is CloudServersViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is CloudServersViewController, "signed in, as after Apple")
        XCTAssertEqual(navigation.viewControllers.count, 1, "the servers in the place of every sign-in step: Back never returns to one")
        XCTAssertNil(screen.toast.message)
        XCTAssertEqual(form.password.text.text ?? "", "", "the password is gone from the field")
        await settle { await http.requests.contains { $0.url.path == "/v1/servers" } }
        let listed = await http.requests.last { $0.url.path == "/v1/servers" }
        XCTAssertEqual(listed?.headers["Authorization"], "Bearer \(pass)")
        CloudScreens.account = nil
    }

    // MARK: Your servers

    /// More servers than the phone has room for: only the list scrolls,
    /// under the title, which sits where a short list has it, while Scan QR
    /// code stays pinned inside the safe area, full width; scrolled to its
    /// end, the list stops over it.
    func testALongListScrollsUnderScan() async throws {
        let account = CloudAccount.preview(token: "account", http: CloudHTTP())
        func shown(_ count: Int) async throws -> CloudServersViewController {
            let servers = (1...count).map { CloudServer(id: "s\($0)", name: "server-\($0)", url: "", role: .member) }
            let context = context()
            let (_, navigation) = flow(account, context: context, under: CloudWelcomeViewController(context: context), load: { servers })
            let screen = try await list(in: navigation)
            await settle { Self.find("cloud-server-server-\(count)", in: screen.view) != nil }
            screen.view.layoutIfNeeded()
            return screen
        }
        let short = try await shown(1)
        let title = short.titleLabel.frame
        let screen = try await shown(7)
        let view = try XCTUnwrap(screen.view)
        XCTAssertTrue(screen.scan.superview === view, "Scan QR code stays put while the list scrolls")
        XCTAssertTrue(screen.titleLabel.superview === view, "so does the title")
        XCTAssertNil(screen.art, "the compact list doesn't reserve space for a hero")
        XCTAssertEqual(screen.titleLabel.frame.minY, view.safeAreaInsets.top + 8, accuracy: 0.5)
        XCTAssertEqual(screen.titleLabel.frame, title)
        XCTAssertTrue(screen.primary.isHidden, "no Try Again while the list loaded")
        XCTAssertEqual(screen.scan.frame.maxY, view.bounds.height - max(view.safeAreaInsets.bottom, 16) - 16, "where every step's action rests")
        XCTAssertEqual(screen.scan.frame.width, screen.titleLabel.frame.width, accuracy: 0.5, "the content's width")
        let first = try XCTUnwrap(Self.find("cloud-server-server-1", in: screen.view))
        XCTAssertLessThan(first.convert(first.bounds, to: view).minY, view.bounds.height / 3, "the list starts right under the title's line")
        XCTAssertGreaterThan(screen.scroll.contentSize.height, view.bounds.height, "it scrolls")
        screen.scroll.contentOffset.y = screen.scroll.contentSize.height - view.bounds.height
        let last = try XCTUnwrap(Self.find("cloud-server-server-7", in: screen.view))
        XCTAssertLessThanOrEqual(last.convert(last.bounds, to: view).maxY, screen.scan.frame.minY - CloudStageLayout.Metrics.actionsGap,
                                 "scrolled to its end, the list is clear of Scan QR code")
        XCTAssertEqual(screen.titleLabel.frame, title)
    }

    /// One tap: every server is a row with a chevron, joined or not, and a
    /// single tap on it does it all. The tap is the flow's: Connecting
    /// comes over the list, the server is asked once, as this account,
    /// whether the account may use it (`GET /v0/server/access`; a server
    /// from before the waitlist answers 404, active), signed in to with
    /// the token of that answer, and opened. With Connecting over the
    /// list no second tap can land; one that does sends nothing more.
    /// (The row used to spin in place with the others off; the flow's
    /// model has Connecting for it, and Back works there.)
    func testOneTapConnectsAsksAndOpens() async throws {
        let origin = HappyCloud.server(named: "acme")
        let path = "POST /v1/servers/acme/token"
        let http = CloudHTTP()
        await http.answer(path, 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.hold(path)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let servers = (1...10).map { CloudServer(id: "s\($0)", name: "server-\($0)", url: "", role: .member) }
        let target = CloudServer(id: "acme", name: "acme", url: "", role: .member)
        let context = context()
        let (_, navigation) = flow(account, context: context, http: http, load: { Array(servers.prefix(5)) + [target] + Array(servers.dropFirst(5)) })
        let screen = try await list(in: navigation)
        await settle { Self.find("cloud-server-acme", in: screen.view) != nil }
        let row = try XCTUnwrap(Self.find("cloud-server-acme", in: screen.view) as? CloudServerRow)
        let other = try XCTUnwrap(Self.find("cloud-server-server-1", in: screen.view) as? CloudServerRow)
        for id in ["cloud-server-acme", "cloud-server-server-1", "cloud-server-server-10"] {
            let shown = try XCTUnwrap(Self.find(id, in: screen.view) as? CloudServerRow, id)
            XCTAssertEqual(shown.state, .opens, id)
            XCTAssertTrue(shown.join.isHidden, "\(id) has a button of its own")
            XCTAssertTrue(shown.accessibilityTraits.contains(.button), id)
        }
        let connections = context.account.agentConnections
        row.tapped()
        row.tapped()
        other.tapped()
        await settle { navigation.topViewController is CloudConnectingViewController && navigation.transitionCoordinator == nil }
        let connecting = try XCTUnwrap(navigation.topViewController as? CloudConnectingViewController, "\(navigation.viewControllers)")
        XCTAssertEqual(connecting.titleLabel.string, Strings.HappyCloud.connecting("@acme"))
        XCTAssertTrue(navigation.viewControllers.first === screen, "Connecting over the list")
        XCTAssertTrue(connecting.primary.isHidden, "Try Again while it connects")
        await settle { await http.requests.contains { $0.url.path == "/v1/servers/acme/token" } }
        XCTAssertNil(connections.activeID)
        await http.release(path)
        await settle { connections.activeID != nil }
        XCTAssertNotNil(connections.activeID, "one tap didn't open the server")
        let asked = await http.requests.filter { $0.url.path == "/v0/server/access" }.count
        XCTAssertEqual(asked, 1, "the server wasn't asked whether the account may use it")
        let calls = await http.requests.filter { $0.url.path == "/v1/servers/acme/token" }.count
        XCTAssertEqual(calls, 1, "a repeated tap while pending sent a second request")
        let others = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }.count
        XCTAssertEqual(others, 0, "another row opened while one was opening")
    }

    /// A tap on a server that wants a profile asks it, then opens the
    /// server, all from the one tap.
    func testOpenThatNeedsAProfileAsksItThenOpens() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = CloudHTTP()
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        let daemon = CloudDaemon()
        await daemon.answer("/v0/profile", #"{"profile":{"name":"Alex","email":"alex@example.com","updatedAt":0,"version":"v0"}}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let server = CloudServer(id: "s1", name: "acme", url: "", role: .member)
        let other = (2...10).map { CloudServer(id: "s\($0)", name: "server-\($0)", url: "", role: .member) }
        let context = context()
        let (_, navigation) = flow(account, context: context, http: http, daemon: daemon, load: { Array(other.prefix(4)) + [server] + Array(other.dropFirst(4)) })
        let screen = try await list(in: navigation)
        await settle { Self.find("cloud-server-acme", in: screen.view) != nil }
        let row = try XCTUnwrap(Self.find("cloud-server-acme", in: screen.view) as? CloudServerRow)
        row.tapped()
        await settle { navigation.topViewController is CloudProfileViewController && navigation.transitionCoordinator == nil }
        let profile = try XCTUnwrap(navigation.topViewController as? CloudProfileViewController)
        XCTAssertTrue(navigation.viewControllers.dropLast().last is CloudConnectingViewController, "the profile over Connecting: \(navigation.viewControllers)")
        profile.nameField.text.text = "Alex"
        profile.edited()
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        profile.primary.tapped()
        XCTAssertTrue(profile.primary.isLoading)
        // Continue spins on until the server is open.
        await settle { !profile.primary.isLoading }
        XCTAssertNotNil(context.account.agentConnections.activeID, "Continue stopped spinning before the server was open")
        await settle { context.account.agentConnections.activeID != nil }
        XCTAssertNotNil(context.account.agentConnections.activeID, "the profile saved, yet the server didn't open")
        let tokens = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }.count
        XCTAssertEqual(tokens, 1, "signed in with the token it was asked with")
    }

    /// The header is the title and its line alone: no section names, no
    /// one-of-a-kind button in the list. The bar holds + (Create your
    /// server) and ⋯, which says who is signed in, by the email the list
    /// came with (never `GET /v1/me`), over Use another account and Get
    /// help; Use another account signs the account out.
    func testTheHeaderIsTheTitleAndTheBarHoldsCreateAndMore() async throws {
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"acme","url":"","role":"owner"},{"id":"s2","name":"globex","url":"","role":"member"}],"account":{"id":"a1","email":"alex@example.com"}}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let context = context()
        let (_, navigation) = flow(account, context: context, under: CloudWelcomeViewController(context: context))
        let screen = try await list(in: navigation)
        await settle { Self.find("cloud-server-globex", in: screen.view) != nil }
        let words = Self.texts(in: screen.view)
        for gone in ["You can join", "In this app", "Signed in to Happy Cloud", "Use another account", "Create your own", "Open", "Join"] {
            XCTAssertFalse(words.contains(gone), "the screen still says \(gone)")
        }
        XCTAssertNil(Self.find("cloud-create", in: screen.view), "Create your own is still in the list")
        XCTAssertEqual(screen.navigationItem.rightBarButtonItems?.map(\.accessibilityIdentifier), ["cloud-servers-more", "cloud-create"], "⋯ at the edge, + inside it")
        XCTAssertEqual(screen.create.accessibilityLabel, "Create server")

        XCTAssertEqual(screen.signedInAs, "Signed in as alex@example.com")
        let more = screen.moreItems()
        let who = try XCTUnwrap(more.first as? UIMenu)
        XCTAssertEqual(who.title, "Signed in as alex@example.com")
        let another = try XCTUnwrap(who.children.first as? UIAction)
        XCTAssertEqual(another.title, "Use another account")
        XCTAssertEqual((more.last as? UIMenu)?.children.compactMap { ($0 as? UIAction)?.title }, [Strings.Onboarding.getHelp])

        another.performWithSender(nil, target: nil)
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        XCTAssertNil(CloudScreens.account, "Use another account kept the account")
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServersViewController }, "the welcome in the list's place")
        let asked = await http.requests.map(\.url.path)
        XCTAssertFalse(asked.contains("/v1/me"), "the email comes with the list: \(asked)")
    }

    /// Signed in with no server, while the list's answer says servers
    /// start on the waitlist (`server_waitlist`, in `GET /v1/servers`
    /// itself): no empty list. The servers are read while the sign-in
    /// still spins on the welcome, and the waitlist, to reserve the first
    /// one's handle, takes the welcome's place, naming the email the same
    /// answer came with; its Back goes back to where Happy Cloud was
    /// opened from (the first screen) and signs out, as the list's does.
    func testSignedInWithNoServerGoesStraightToTheWaitlist() async throws {
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[],"server_waitlist":true,"account":{"id":"a1","email":"alex@example.com"}}"#)
        await http.hold("GET /v1/servers")
        let start = UIViewController()
        let navigation = UINavigationController(rootViewController: start)
        let context = context()
        CloudScreens.account = nil
        let welcome = try XCTUnwrap(CloudScreens.first(context: context) as? CloudWelcomeViewController)
        navigation.pushViewController(welcome, animated: false)
        show(navigation)
        let account = CloudAccount.preview(token: "account", http: http)
        let signIn = Task { await CloudScreens.signedIn(account, method: nil, context: context, from: welcome) }
        await settle { await http.requests.contains { $0.url.path == "/v1/servers" } }
        XCTAssertTrue(navigation.topViewController === welcome, "the welcome stays while the list is read")
        await http.release("GET /v1/servers")
        await signIn.value
        await settle { navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil }
        let waitlist = try XCTUnwrap(navigation.topViewController as? CloudWaitlistViewController, "\(navigation.viewControllers)")
        XCTAssertEqual(navigation.viewControllers.count, 2, "in the welcome's place, over where it was opened")
        XCTAssertTrue(navigation.viewControllers.first === start)
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServersViewController }, "an empty list on the way")
        XCTAssertEqual(waitlist.titleLabel.string, Strings.CloudWaitlist.title)
        XCTAssertTrue(waitlist.bodyLabel.string.contains("alex"), "the address the list came with: \(waitlist.bodyLabel.string)")
        let asked = await http.requests.map(\.url.path)
        XCTAssertEqual(asked, ["/v1/servers"], "one read says it all: the list, the setting and the email")
        XCTAssertTrue(CloudScreens.account === account)

        navigation.popViewController(animated: false)
        await settle { CloudScreens.account == nil }
        XCTAssertTrue(navigation.topViewController === start, "Back returns to where Happy Cloud was opened")
        XCTAssertNil(CloudScreens.account, "Back from the waitlist signs out, as the list's does")
    }

    /// Signed in with servers: the list sign-in read, shown at once and not
    /// read again until the app comes back.
    func testSignedInWithServersShowsTheListItRead() async throws {
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}]}"#)
        let context = context()
        CloudScreens.account = nil
        let welcome = CloudScreens.first(context: context)
        let navigation = UINavigationController(rootViewController: UIViewController())
        navigation.pushViewController(welcome, animated: false)
        show(navigation)
        await CloudScreens.signedIn(CloudAccount.preview(token: "account", http: http), method: nil, context: context, from: welcome)
        let screen = try await list(in: navigation)
        XCTAssertEqual(navigation.viewControllers.count, 2, "in the welcome's place")
        await settle { Self.find("cloud-server-acme", in: screen.view) != nil }
        XCTAssertNotNil(Self.find("cloud-server-acme", in: screen.view))
        try await Task.sleep(for: .milliseconds(300))
        var listed = await http.requests.filter { $0.url.path == "/v1/servers" }.count
        XCTAssertEqual(listed, 1, "the list was read twice")
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        await settle { await http.requests.filter { $0.url.path == "/v1/servers" }.count == 2 }
        listed = await http.requests.filter { $0.url.path == "/v1/servers" }.count
        XCTAssertEqual(listed, 2, "not read again as the app came back")
    }

    /// Signed in with one server, on Happy Cloud's waitlist: still the list,
    /// never the waitlist in its place, so a server the account was let in
    /// to can still be joined. Signing in asks no server and keeps none:
    /// that is its row's tap.
    func testSignedInWithOnlyAWaitlistedServerShowsTheList() async throws {
        let origin = HappyCloud.server(named: "hello")
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"hello","url":"\#(origin)/","role":"owner"}],"server_waitlist":true}"#)
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/server/access", 200, #"{"access":"waitlisted"}"#)
        let context = context()
        CloudScreens.account = nil
        let welcome = CloudScreens.first(context: context)
        let navigation = UINavigationController(rootViewController: UIViewController())
        navigation.pushViewController(welcome, animated: false)
        show(navigation)
        await CloudScreens.signedIn(CloudAccount.preview(token: "account", http: http), method: nil, context: context, from: welcome)
        let screen = try await list(in: navigation)
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudWaitlistViewController }, "the waitlist took the list's place")
        await settle { Self.find("cloud-server-hello", in: screen.view) != nil }
        XCTAssertNotNil(Self.find("cloud-server-hello", in: screen.view))
        try await Task.sleep(for: .milliseconds(200))
        let asked = await http.requests.map(\.url.path)
        XCTAssertEqual(asked, ["/v1/servers"], "signing in asked a server, or kept one")
        XCTAssertTrue(context.account.agentConnections.accounts.isEmpty)
    }

    /// Email me writes to Kirill with the handle in the subject and a body
    /// to go on from, spaces as %20.
    func testEmailMeIsPrefilled() {
        let url = Strings.CloudWaitlist.mail("@acme").absoluteString
        XCTAssertTrue(url.hasPrefix("mailto:\(Strings.CloudWaitlist.kirillEmail)?subject=Let%20me%20in:%20@acme&body=Hey%20Kirill,%20I%20reserved%20@acme%20"), url)
        XCTAssertTrue(url.hasSuffix("Happy%20Cloud%20for:%20"), url)
        XCTAssertFalse(url.contains("+"), url)
    }

    /// A waitlisted server's row in Your servers opens its reservation,
    /// joined (the ticket, "Secured" in the field), over the list: never the
    /// generic waitlist screen. Back returns to the list, still signed in.
    func testAWaitlistedRowOpensItsReservation() async throws {
        let origin = HappyCloud.server(named: "hello")
        let http = CloudHTTP()
        await http.answer("POST /v1/servers/hello/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/server/access", 200, #"{"access":"waitlisted"}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let target = CloudServer(id: "hello", name: "hello", url: origin + "/", role: .owner)
        let (_, navigation) = flow(account, under: UIViewController(), http: http, load: { [target] })
        let screen = try await list(in: navigation)
        await settle { Self.find("cloud-server-hello", in: screen.view) != nil }
        let row = try XCTUnwrap(Self.find("cloud-server-hello", in: screen.view) as? CloudServerRow)
        row.tapped()
        await settle { navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil }
        let reservation = try XCTUnwrap(navigation.topViewController as? CloudWaitlistViewController, "\(navigation.viewControllers)")
        XCTAssertEqual(reservation.reserved?.name, "hello")
        XCTAssertEqual(reservation.titleLabel.string, Strings.CloudWaitlist.joinedTitle)
        for id in ["cloud-waitlist-email", "cloud-waitlist-x", "cloud-waitlist-discord"] {
            XCTAssertEqual(Self.find(id, in: reservation.view)?.isHidden, false, "joined, \(id) doesn't show")
        }
        XCTAssertFalse(navigation.viewControllers.contains { $0 is CloudServerAccessViewController }, "the generic waitlist screen showed")
        navigation.popViewController(animated: false)
        XCTAssertTrue(navigation.topViewController === screen, "Back doesn't return to the list")
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(CloudScreens.account === account, "Back from the reservation signed out")
    }

    /// Your servers opened again, or back from the browser, with none any
    /// more, while its answer says servers start on the waitlist: the
    /// waitlist takes its place, and its Back signs out, as a first
    /// server's form does.
    func testAListThatLoadsEmptyGivesWayToTheWaitlist() async throws {
        let account = CloudAccount.preview(token: "account", http: CloudHTTP())
        let start = UIViewController()
        let (_, navigation) = flow(account, under: start, waitlist: true, load: { [] })
        await settle { navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is CloudWaitlistViewController, "\(navigation.viewControllers)")
        XCTAssertEqual(navigation.viewControllers.count, 2)
        navigation.popViewController(animated: false)
        await settle { CloudScreens.account == nil }
        XCTAssertNil(CloudScreens.account, "Back from a first server's form keeps the account")
        XCTAssertTrue(navigation.topViewController === start)
    }

    /// The bar's + picks where a server is made by the list's own answer
    /// (`server_waitlist` in `GET /v1/servers`), which it already has: it
    /// opens the form at once and reads nothing. (It used to wait up to
    /// three seconds on a `GET /v1/me` of its own, and fall back to plain
    /// creation; a late tap could then push the form under another
    /// screen. The flag now comes with the list, so there is nothing to
    /// wait for.)
    func testPlusOpensTheFormTheListsAnswerNamesAtOnce() async throws {
        let http = CloudHTTP()
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}],"server_waitlist":true}"#)
        let account = CloudAccount.preview(token: "account", http: http)
        let (driver, navigation) = flow(account)
        let screen = try await list(in: navigation)
        await settle { Self.find("cloud-server-acme", in: screen.view) != nil }
        XCTAssertTrue(screen.create.isEnabled)
        screen.create.primaryAction?.performWithSender(nil, target: nil)
        guard case .naming = driver.screen else { return XCTFail("+ waited: \(driver.screen)") }
        await settle { navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is CloudWaitlistViewController, "\(navigation.viewControllers)")
        XCTAssertTrue(navigation.viewControllers.first === screen, "over the list")
        let asked = await http.requests.map(\.url.path)
        XCTAssertEqual(asked, ["/v1/servers"], "+ read something of its own: \(asked)")

        // A list that says nothing of the waitlist (an older API): Create your server.
        window?.isHidden = true
        let plain = CloudHTTP()
        await plain.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}]}"#)
        let (_, next) = flow(CloudAccount.preview(token: "account", http: plain), context: self.context())
        let list = try await list(in: next)
        await settle { Self.find("cloud-server-acme", in: list.view) != nil }
        list.create.primaryAction?.performWithSender(nil, target: nil)
        await settle { next.topViewController is CloudCreateViewController && next.transitionCoordinator == nil }
        XCTAssertTrue(next.topViewController is CloudCreateViewController, "\(next.viewControllers)")
    }

    /// Back in the app after accepting an invite link in the browser: the
    /// list loads again and the new server is there.
    /// The API out of reach, or the session's refresh failing on the
    /// network, says so over Try Again and keeps the account: no sign-out.
    func testAnUnreachableAPIKeepsTheAccountAndSaysSo() async throws {
        let account = CloudAccount.preview(token: "account", http: CloudHTTP())
        for error: any Error in [OAuthError.network, URLError(.notConnectedToInternet)] {
            let (_, navigation) = flow(account, context: context(), load: { throw error })
            let screen = try await list(in: navigation)
            await settle { screen.toast.isShowing }
            XCTAssertEqual(screen.toast.message, "Happy Cloud couldn’t be reached. Check your connection and try again.")
            XCTAssertFalse(screen.primary.isHidden, "no Try Again")
            XCTAssertTrue(navigation.topViewController === screen, "still on the servers, not signed out")
            XCTAssertTrue(CloudScreens.account === account)
            window?.isHidden = true
        }
    }

    func testTheServersReloadWhenTheAppComesBack() async throws {
        let account = CloudAccount.preview(token: "account", http: CloudHTTP())
        let acme = CloudServer(id: "s1", name: "acme", url: "", role: .owner)
        let globex = CloudServer(id: "s2", name: "globex", url: "", role: .member)
        final class List { var value: [CloudServer] = [] }
        let list = List()
        list.value = [acme]
        let (_, navigation) = flow(account, load: { list.value })
        let screen = try await self.list(in: navigation)
        await settle { Self.find("cloud-server-acme", in: screen.view) != nil }
        XCTAssertNil(Self.find("cloud-server-globex", in: screen.view))
        list.value = [acme, globex]
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        await settle { Self.find("cloud-server-globex", in: screen.view) != nil }
        XCTAssertNotNil(Self.find("cloud-server-globex", in: screen.view))
    }

    /// Happy Cloud's servers scan with the app's one scanner: Scan QR code
    /// (no invite-only button), whose ⋯ takes a pasted link. An invite
    /// opens over the list; a code that isn't Happy's says so, where the
    /// invite-only scan said "isn't an invite"; a computer's code goes to
    /// its pairing as from any scan.
    func testTheServersScanAnyCodeWithTheAppsScanner() async throws {
        let account = CloudAccount.preview(token: "account", http: CloudHTTP())
        let (_, navigation) = flow(account, load: { [CloudServer(id: "s1", name: "acme", url: "", role: .owner)] })
        let screen = try await list(in: navigation)
        await settle { Self.find("cloud-server-acme", in: screen.view) != nil }
        let scan = try XCTUnwrap(Self.find("cloud-servers-scan", in: screen.view) as? RoundButton)
        XCTAssertEqual(scan.title, "Scan QR code")
        XCTAssertNil(Self.find("cloud-servers-invite", in: screen.view))

        await screen.opened("https://happybases.com/join#q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR", start: .scan)
        await settle { navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is CloudInviteViewController, "the invite didn't open over the list")
        navigation.popViewController(animated: false)

        let garbage = Task { await screen.opened("garbage", start: .scan) }
        await settle { navigation.presentedViewController is UIAlertController }
        garbage.cancel()
        let alert = try XCTUnwrap(navigation.presentedViewController as? UIAlertController)
        XCTAssertEqual(alert.title, Strings.Scan.notHappyTitle)
        alert.dismiss(animated: false)
        await settle { navigation.presentedViewController == nil }

        let bundle: [String: Any] = ["v": 1, "a": "tcAddress", "p": 24781, "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)), "n": "Mac", "e": 2_000_000_000_000.0]
        let computer = PairingLink.prefix + CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
        let pairing = Task { await screen.opened(computer, start: .scan) }
        await settle { navigation.topViewController !== screen || navigation.presentedViewController != nil }
        pairing.cancel()
        XCTAssertFalse(navigation.topViewController === screen && navigation.presentedViewController == nil, "a computer's code did nothing")
        XCTAssertFalse((navigation.presentedViewController as? UIAlertController)?.message?.contains("invite") ?? false)
    }

    // MARK: Invite links

    private static let invite = CloudInvite(url: URL(string: "https://happybases.com/join#q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR")!)!
    private static let offer = #"{"server":{"name":"acme","displayName":"Acme","image":null},"roleName":"Viewer","expiresAt":"2026-11-19T09:28:08.851234Z","inviter":{"name":"Steve Korshakov","image":null}}"#
    private static let joined = #"{"server":{"id":"s1","name":"acme","displayName":"acme","url":"https://acme.happy-clusters.com/","image":null}}"#

    /// The invite's screen over `http`, in a navigation on screen; the
    /// account is `account` (nil: signed out) until the test ends.
    private func inviteScreen(_ http: CloudHTTP, account: CloudAccount?, link: CloudInviteLink = .invite(CloudScreensTests.invite)) -> (CloudInviteViewController, UINavigationController) {
        CloudScreens.account = account
        CloudScreens.pendingJoin = nil
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            CloudScreens.pendingJoin = nil
        }
        let screen = CloudInviteViewController(context: context(), link: link)
        screen.http = http
        let navigation = UINavigationController(rootViewController: screen)
        show(navigation)
        screen.view.layoutIfNeeded()
        return (screen, navigation)
    }

    /// What was asked, but for the email a sign-in reads for the phone's
    /// "Last used" label (`GET /v1/me`), which runs beside the flow.
    private func paths(_ http: CloudHTTP) async -> [String] { await http.requests.map(\.url.path).filter { $0 != "/v1/me" } }

    /// An invite link, signed out: the server, who invited, the role and
    /// when it ends are shown before any sign-in, asked without a session,
    /// and nothing is taken by opening it.
    func testAnInviteIsShownBeforeAnySignIn() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        let (screen, navigation) = inviteScreen(http, account: nil)
        let loading = frames(screen)
        XCTAssertFalse(screen.primary.isEnabled, "the button waits for the invite")
        XCTAssertEqual(screen.primary.title, "Sign in to join")
        await settle { screen.phase != .loading }
        screen.view.layoutIfNeeded()
        XCTAssertEqual(screen.titleLabel.string, "Join Acme", "desktop's words")
        XCTAssertEqual(screen.bodyLabel.string, "@acme · You’ll join as Viewer.")
        XCTAssertEqual(screen.inviter.string, "Steve Korshakov invited you")
        XCTAssertEqual(screen.inviterPicture.alpha, 1)
        let expires = try XCTUnwrap(CloudInvitePreview.date("2026-11-19T09:28:08.851234Z"))
        XCTAssertEqual(screen.status.string, "Expires \(expires.formatted(date: .abbreviated, time: .shortened)).")
        XCTAssertEqual(screen.secondary?.title, "Not now")
        XCTAssertEqual(screen.secondary?.isHidden, false)
        XCTAssertEqual(screen.primary.title, "Sign in to join")
        XCTAssertTrue(screen.primary.isEnabled)
        XCTAssertFalse(screen.primary.isLoading)
        XCTAssertEqual(frames(screen), loading, "nothing moved once the invite loaded")
        XCTAssertTrue(navigation.topViewController === screen)
        let asked = await http.requests
        XCTAssertEqual(asked.map(\.url.path), ["/v1/invites/preview"], "opening the link asks what it offers and takes nothing")
        XCTAssertNil(asked.first?.headers["Authorization"], "no session is needed to see the invite")
        XCTAssertNil(asked.first?.url.query)
        XCTAssertNil(asked.first?.url.fragment)
        XCTAssertNil(CloudScreens.pendingJoin, "nothing waits to be taken before the tap")
    }

    /// Sign in to join is the consent: the welcome comes over the invite,
    /// and whoever signs in takes it at once, with no second tap and no
    /// second preview.
    func testSignInToJoinSignsInAndThenJoins() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 200, Self.joined)
        let (screen, navigation) = inviteScreen(http, account: nil)
        await settle { screen.phase != .loading }
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController, "Sign in to join opens the sign-in")
        XCTAssertTrue(navigation.viewControllers.first === screen, "the invite waits under the sign-in")
        XCTAssertNil(welcome.toast.message, "nothing has ended")
        XCTAssertEqual(CloudScreens.pendingJoin?.invite, Self.invite)
        let before = await paths(http)
        XCTAssertEqual(before, ["/v1/invites/preview"], "nothing is taken before the sign-in")

        // The accept waits, so the screen it runs on can be looked at.
        await http.hold("POST /v1/invites/accept")
        await CloudScreens.signedIn(CloudAccount.preview(token: "account", http: http), method: nil, context: context(), from: welcome)
        XCTAssertNil(CloudScreens.pendingJoin, "taken up once")
        await settle { navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil }
        let joining = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController)
        XCTAssertNotIdentical(joining, screen)
        XCTAssertEqual(navigation.viewControllers.count, 1, "in the place of the invite and the sign-in")
        let connecting = UIViewController()
        var connectingTo: CloudServer?
        joining.connecting = { _, server in connectingTo = server; return connecting }
        await settle { await http.requests.contains { $0.url.path == "/v1/invites/accept" } }
        joining.view.layoutIfNeeded()
        guard case .joining = joining.phase else { return XCTFail("signed in, it joins without a tap: \(joining.phase)") }
        XCTAssertEqual(joining.titleLabel.string, "Join Acme", "what was offered is shown while it joins")
        XCTAssertEqual(joining.primary.title, "Join")
        XCTAssertTrue(joining.primary.isLoading, "the button shows it working")
        XCTAssertEqual(joining.secondary?.isEnabled, false, "no Not now while it joins")
        let sent = await http.requests
        let accepted = try XCTUnwrap(sent.first { $0.url.path == "/v1/invites/accept" })
        XCTAssertEqual(accepted.headers["Authorization"], "Bearer account")
        XCTAssertEqual(try JSONSerialization.jsonObject(with: accepted.body ?? Data()) as? [String: String], ["token": Self.invite.token])
        await http.release("POST /v1/invites/accept")
        await settle { navigation.topViewController === connecting }
        XCTAssertTrue(navigation.topViewController === connecting, "joined: on to the server")
        XCTAssertEqual(connectingTo?.name, "acme")
        let all = await paths(http)
        XCTAssertEqual(all, ["/v1/invites/preview", "/v1/invites/accept"], "the invite wasn't asked for again, and was taken once")
    }

    /// Back from the sign-in is the invite again, as offered and signed
    /// out, and nothing waits for a later sign-in to join on its strength.
    func testBackFromTheSignInReturnsToTheInviteAndForgetsTheTap() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        let (screen, navigation) = inviteScreen(http, account: nil)
        await settle { screen.phase != .loading }
        let offered = frames(screen)
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        XCTAssertNotNil(CloudScreens.pendingJoin)
        navigation.popViewController(animated: false)
        await settle { CloudScreens.pendingJoin == nil }
        XCTAssertNil(CloudScreens.pendingJoin, "the tap's consent ends with the sign-in it began")
        XCTAssertTrue(navigation.topViewController === screen)
        guard case .offered = screen.phase else { return XCTFail("\(screen.phase)") }
        XCTAssertEqual(screen.primary.title, "Sign in to join")
        XCTAssertTrue(screen.primary.isEnabled)
        screen.view.layoutIfNeeded()
        XCTAssertEqual(frames(screen), offered)

        let asked = await paths(http)
        XCTAssertEqual(asked, ["/v1/invites/preview"], "nothing was joined")
    }

    /// An invite link, signed in: Join takes it and goes on to Connecting.
    func testSignedInJoinTakesTheInvite() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 200, Self.joined)
        let (screen, navigation) = inviteScreen(http, account: CloudAccount.preview(token: "account", http: http))
        let connecting = UIViewController()
        var connectingTo: CloudServer?
        screen.connecting = { _, server in connectingTo = server; return connecting }
        let loading = frames(screen)
        XCTAssertFalse(screen.primary.isEnabled, "Join waits for the invite")
        XCTAssertEqual(screen.primary.title, "Join")
        await settle { screen.phase != .loading }
        screen.view.layoutIfNeeded()
        XCTAssertEqual(screen.titleLabel.string, "Join Acme")
        XCTAssertEqual(screen.primary.title, "Join")
        XCTAssertTrue(screen.primary.isEnabled)
        XCTAssertEqual(frames(screen), loading, "nothing moved once the invite loaded")
        let preview = await http.requests.last
        XCTAssertNil(preview?.headers["Authorization"], "the session's token goes only to the accept")
        let before = await paths(http)
        XCTAssertEqual(before, ["/v1/invites/preview"], "signed in or not, opening the link joins nothing")
        screen.primary.tapped()
        XCTAssertTrue(screen.primary.isLoading, "Join shows it working")
        guard case .joining = screen.phase else { return XCTFail("\(screen.phase)") }
        screen.primary.tapped()
        await settle { navigation.topViewController === connecting }
        XCTAssertEqual(connectingTo?.name, "acme")
        let accepted = await http.requests.last
        XCTAssertEqual(accepted?.url.path, "/v1/invites/accept")
        XCTAssertEqual(accepted?.headers["Authorization"], "Bearer account")
        let all = await paths(http)
        XCTAssertEqual(all.filter { $0 == "/v1/invites/accept" }.count, 1, "a second tap while it joins does nothing")
    }

    /// An invite that can't be taken says why, in words, and offers one
    /// way out: the account's servers, or Close while signed out.
    func testARefusedInviteSaysWhy() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 410, #"{"code":"expired","error":"This invitation has expired."}"#)
        for account in [CloudAccount.preview(token: "account", http: http), nil] {
            let (screen, _) = inviteScreen(http, account: account)
            let loading = frames(screen)
            await settle { screen.phase != .loading }
            screen.view.layoutIfNeeded()
            XCTAssertEqual(screen.phase, .refused(CloudInviteRefusal(.expired, message: "This invitation has expired.")))
            XCTAssertEqual(screen.titleLabel.string, "Invitation expired", "the title says why")
            XCTAssertEqual(screen.bodyLabel.alpha, 0, "no “you’ve been invited” over a refusal")
            XCTAssertEqual(screen.toast.message, "This invitation has expired.", "in the API's own sentence")
            XCTAssertTrue(screen.status.string.isEmpty, "no inline warning")
            XCTAssertIdentical(screen.picture.image, CloudInviteViewController.linkGlyph, "a link, not an empty disc")
            XCTAssertEqual(screen.primary.title, account == nil ? "Close" : "Show My Servers", "one way out, and no Join")
            XCTAssertEqual(screen.secondary?.isHidden, true, "and no Not now")
            XCTAssertFalse(screen.primary.isHidden)
            XCTAssertTrue(screen.primary.isEnabled)
            XCTAssertEqual(frames(screen), loading, "nothing moved for the refusal")
        }
        let asked = await paths(http)
        XCTAssertEqual(asked, ["/v1/invites/preview", "/v1/invites/preview"])
    }

    /// A link at the invite's place without a token that could be one:
    /// the invite that doesn't work, and nothing asked of the network.
    func testAnInvalidLinkIsRefusedWithoutARequest() async throws {
        let http = CloudHTTP()
        let (screen, _) = inviteScreen(http, account: nil, link: try XCTUnwrap(CloudInviteLink(url: URL(string: "happy://cloud/join#short")!)))
        XCTAssertEqual(screen.phase, .refused(CloudInviteRefusal(.invalid)))
        XCTAssertEqual(screen.titleLabel.string, "Invalid invitation")
        XCTAssertEqual(screen.toast.message, "This invite link doesn’t work. Ask for a new one.", "nothing was asked, so the app's own words")
        XCTAssertEqual(screen.primary.title, "Close")
        XCTAssertTrue(screen.primary.isEnabled)
        try await Task.sleep(for: .milliseconds(100))
        let asked = await paths(http)
        XCTAssertEqual(asked, [], "a link that can't be an invite asks nothing")
    }

    /// The API out of reach: Try Again asks for the invite again; and when
    /// it is the join that failed, Try Again joins again.
    func testTryAgainRepeatsWhatFailed() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        let (screen, navigation) = inviteScreen(http, account: CloudAccount.preview(token: "account", http: http))
        let connecting = UIViewController()
        screen.connecting = { _, _ in connecting }
        let loading = frames(screen)
        await settle { screen.phase != .loading }
        screen.view.layoutIfNeeded()
        XCTAssertEqual(screen.phase, .failed("Try again in a moment."))
        XCTAssertEqual(screen.primary.title, "Try Again")
        XCTAssertEqual(screen.toast.message, "Try again in a moment.", "what went wrong is the toast's")
        XCTAssertEqual(screen.status.string, "", "and takes no line of the screen")
        XCTAssertEqual(frames(screen), loading, "nothing moved for the failure")
        let card = screen.toast.cardFrame
        XCTAssertEqual(card.minY, screen.view.safeAreaInsets.top + 8, accuracy: 0.5, "under the bar")
        XCTAssertIdentical(screen.view.subviews.last, screen.toast)

        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        screen.primary.tapped()
        XCTAssertFalse(screen.toast.isShowing, "trying again took it away")
        XCTAssertEqual(screen.phase, .loading)
        await settle { screen.phase != .loading }
        guard case .offered = screen.phase else { return XCTFail("\(screen.phase)") }

        await http.answer("POST /v1/invites/accept", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        screen.primary.tapped()
        await settle { if case .failed = screen.phase { true } else { false } }
        screen.view.layoutIfNeeded()
        XCTAssertEqual(screen.phase, .failed("Try again in a moment."))
        XCTAssertEqual(screen.titleLabel.string, "Join Acme", "the server stays")
        XCTAssertEqual(screen.bodyLabel.string, "@acme · You’ll join as Viewer.", "and what it offers")
        XCTAssertEqual(screen.toast.message, "Try again in a moment.")
        XCTAssertEqual(screen.primary.title, "Try Again")
        XCTAssertFalse(screen.primary.isLoading)
        XCTAssertEqual(frames(screen), loading)

        await http.answer("POST /v1/invites/accept", 200, Self.joined)
        screen.primary.tapped()
        guard case .joining = screen.phase else { return XCTFail("Try Again after a failed join joins: \(screen.phase)") }
        await settle { navigation.topViewController === connecting }
        XCTAssertTrue(navigation.topViewController === connecting)
        let all = await paths(http)
        XCTAssertEqual(all, ["/v1/invites/preview", "/v1/invites/preview", "/v1/invites/accept", "/v1/invites/accept"])
    }

    /// The account's sign-in over when Join is tapped: the invite again,
    /// signed out, saying so.
    func testAJoinWhoseSignInEndedOffersTheInviteSignedOut() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 401, #"{"code":"unauthorized","error":"Sign in."}"#)
        let (screen, navigation) = inviteScreen(http, account: CloudAccount.preview(token: "account", http: http))
        await settle { screen.phase != .loading }
        screen.view.layoutIfNeeded()
        let offered = frames(screen)
        screen.primary.tapped()
        await settle { if case .offered = screen.phase { true } else { false } }
        screen.view.layoutIfNeeded()
        guard case .offered = screen.phase else { return XCTFail("\(screen.phase)") }
        XCTAssertNil(CloudScreens.account)
        XCTAssertTrue(navigation.topViewController === screen)
        XCTAssertEqual(screen.primary.title, "Sign in to join")
        XCTAssertFalse(screen.primary.isLoading)
        XCTAssertEqual(screen.toast.message, "Your Happy Cloud sign-in has ended. Sign in again.")
        XCTAssertEqual(screen.bodyLabel.string, "@acme · You’ll join as Viewer.", "the offer as it was under it")
        XCTAssertEqual(screen.titleLabel.string, "Join Acme")
        XCTAssertEqual(frames(screen), offered)
        screen.primary.tapped()
        XCTAssertFalse(screen.toast.isShowing)
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is CloudWelcomeViewController)
        XCTAssertEqual(CloudScreens.pendingJoin?.invite, Self.invite)
    }

    /// Where the title, line, picture, status and button sit.
    private func frames(_ screen: CloudInviteViewController) -> [CGRect] {
        [screen.titleLabel, screen.bodyLabel, screen.picture, screen.status, screen.primary].map { $0.convert($0.bounds, to: screen.view) }
    }

    /// An invite for another email: Sign in with another email signs the
    /// account out and opens the sign-in over the invite, and whoever signs
    /// in then takes it.
    func testAnInviteForAnotherEmailSignsInAgainAndTakesIt() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, #"{"server":{"name":"acme","displayName":null,"image":null},"inviter":{"name":null,"image":null},"roleName":"Member","expiresAt":null}"#)
        await http.answer("POST /v1/invites/accept", 403, #"{"code":"email_mismatch","error":"This invitation is for another email address.","emailHint":"s…@…"}"#)
        CloudScreens.account = CloudAccount.preview(token: "account", http: http)
        CloudScreens.inviteHTTP = http
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            CloudScreens.pendingJoin = nil
            CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
        }
        let navigation = UINavigationController(rootViewController: CloudScreens.first(context: context(), invite: .invite(Self.invite)))
        let screen = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController, "the invite at once")
        show(navigation)
        await settle { screen.primary.isEnabled }
        screen.view.layoutIfNeeded()
        let offered = frames(screen)
        XCTAssertEqual(screen.status.string, "", "no time it ends: none said")
        XCTAssertEqual(screen.bodyLabel.string, "@acme · You’ll join as Member.")
        screen.primary.tapped()
        let mismatch = CloudInviteRefusal(.emailMismatch(hint: "s…@…"), message: "This invitation is for another email address.")
        await settle { screen.phase == .refused(mismatch) }
        XCTAssertEqual(screen.phase, .refused(mismatch))
        screen.view.layoutIfNeeded()
        XCTAssertEqual(frames(screen), offered, "nothing moved for the mismatch")
        XCTAssertEqual(screen.bodyLabel.string, "@acme · You’ll join as Member.", "the server stays")
        XCTAssertEqual(screen.inviter.string, "", "an inviter without a name isn't shown")
        XCTAssertEqual(screen.inviterPicture.alpha, 0)
        XCTAssertEqual(screen.titleLabel.string, "Use your invited email")
        XCTAssertEqual(screen.bodyLabel.alpha, 1)
        XCTAssertEqual(screen.toast.message, "This invite was sent to s…@…. Sign in with that email to join.")
        XCTAssertEqual(screen.primary.title, "Sign in with another email")
        XCTAssertFalse(screen.primary.isLoading)
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertNil(welcome.toast.message, "signed out on purpose: nothing ended")
        XCTAssertNil(CloudScreens.account, "the account that didn't fit is signed out")
        XCTAssertEqual(CloudScreens.pendingJoin?.invite, Self.invite)
        XCTAssertTrue(navigation.viewControllers.first === screen)
        guard case .offered = screen.phase else { return XCTFail("under the sign-in the invite is as offered: \(screen.phase)") }

        // The other account's accept is refused as well: nothing goes on to a server here.
        await http.answer("POST /v1/invites/accept", 410, #"{"code":"accepted","error":"This invitation has already been accepted."}"#)
        await CloudScreens.signedIn(CloudAccount.preview(token: "other", http: http), method: nil, context: context(), from: welcome)
        XCTAssertNil(CloudScreens.pendingJoin, "taken up once")
        await settle { navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil }
        let again = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController)
        XCTAssertNotIdentical(again, screen)
        let taken = CloudInviteRefusal(.accepted, message: "This invitation has already been accepted.")
        await settle { again.phase == .refused(taken) }
        XCTAssertEqual(again.phase, .refused(taken))
        XCTAssertEqual(again.titleLabel.string, "Invitation already accepted")
        XCTAssertEqual(again.toast.message, "This invitation has already been accepted.")
        XCTAssertEqual(again.primary.title, "Show My Servers")
        let sent = await http.requests
        XCTAssertEqual(sent.last?.url.path, "/v1/invites/accept")
        XCTAssertEqual(sent.last?.headers["Authorization"], "Bearer other", "the new account takes it, with no second tap")
        XCTAssertEqual(sent.filter { $0.url.path == "/v1/invites/preview" }.count, 1)
    }

    /// Each refusal has its own title, the words every Happy client uses,
    /// over the API's sentence; without one from the API, the app's.
    func testEachRefusalHasItsTitleOverTheAPIsSentence() async throws {
        let titles = ["invalid": "Invalid invitation", "expired": "Invitation expired", "revoked": "Invitation revoked",
                      "exhausted": "Invitation used up", "accepted": "Invitation already accepted"]
        for (code, title) in titles.sorted(by: { $0.key < $1.key }) {
            let http = CloudHTTP()
            await http.answer("POST /v1/invites/preview", 410, #"{"code":"\#(code)","error":"The cluster says \#(code)."}"#)
            let (screen, _) = inviteScreen(http, account: nil)
            let loading = frames(screen)
            await settle { screen.phase != .loading }
            screen.view.layoutIfNeeded()
            XCTAssertEqual(screen.titleLabel.string, title, code)
            XCTAssertEqual(screen.toast.message, "The cluster says \(code).", code)
            XCTAssertEqual(screen.primary.title, "Close", code)
            XCTAssertEqual(frames(screen), loading, "\(code): its title and sentence move nothing")
            window?.isHidden = true
        }
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 410, #"{"code":"revoked"}"#)
        let (screen, _) = inviteScreen(http, account: nil)
        await settle { screen.phase != .loading }
        XCTAssertEqual(screen.titleLabel.string, "Invitation revoked")
        XCTAssertEqual(screen.toast.message, "This invite was withdrawn. Ask for a new link.", "no sentence from the API: the app's")
    }

    // MARK: Whose server, whose consent, which invite

    /// A cloud server's daemon and the API beside it, for a member the
    /// server knows as `userId`.
    private func server(_ http: CloudHTTP, userId: String) async -> CloudDaemon {
        let origin = HappyCloud.server(named: "acme")
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"\#(userId)","methods":[]}"#)
        let daemon = CloudDaemon()
        await daemon.answer("/v0/health", #"{"ready":true}"#)
        return daemon
    }

    /// Two people, one server, one phone. A's session for the server is
    /// kept here and Happy Cloud is signed out; B opens an invite to the
    /// same server and takes it. B gets the server's token for B and is
    /// added as B: A's session is never opened in B's place. The same
    /// member taking another invite to it gets their own connection again.
    func testJoiningAsAnotherPersonNeverOpensTheSessionAlreadyHere() async throws {
        let origin = HappyCloud.server(named: "acme")
        let context = context()
        let connections = context.account.agentConnections
        addTeardownBlock { @MainActor in
            for account in connections.accounts {
                Session.forget(account.id)
                try? await connections.remove(account.id)
            }
        }
        // A, here before: signed in to the server as u1.
        let http = CloudHTTP()
        var daemon = await server(http, userId: "u1")
        let first = CloudConnectingViewController(context: context, account: CloudAccount.preview(token: "a", http: http),
                                                  server: CloudServer(id: "s1", name: "acme", url: origin + "/", role: .member))
        first.makeFlow = { [daemon] in try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
        show(UINavigationController(rootViewController: first))
        await settle { connections.accounts.count == 1 && connections.activeID != nil }
        let a = try XCTUnwrap(connections.accounts.first, "A's server was never kept")
        XCTAssertEqual(connections.activeID, a.id)
        XCTAssertEqual(a.server, origin)
        XCTAssertNotNil(CloudScreens.connection(to: CloudServer(id: "s1", name: "acme", url: origin + "/", role: .member), context: context),
                        "by its address alone, A's session is “the server, here already”")
        window?.isHidden = true

        // B, signed in to Happy Cloud, takes an invite to the same server.
        daemon = await server(http, userId: "u2")
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 200, #"{"server":{"id":"s1","name":"acme","displayName":"acme","url":"\#(origin)/","image":null}}"#)
        func take(as bearer: String) async throws -> UINavigationController {
            let (screen, navigation) = inviteScreen(http, account: CloudAccount.preview(token: bearer, http: http))
            screen.connecting = { [daemon] account, server in
                let connecting = CloudConnectingViewController(context: context, account: account, server: server)
                connecting.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
                return connecting
            }
            await settle { screen.primary.isEnabled }
            screen.primary.tapped()
            await settle { navigation.topViewController is CloudConnectingViewController }
            XCTAssertTrue(navigation.topViewController is CloudConnectingViewController, "taken: Connecting, whatever is on the phone already")
            return navigation
        }
        _ = try await take(as: "b")
        await settle { connections.accounts.count == 2 }
        XCTAssertEqual(connections.accounts.count, 2, "B is added beside A, not let into A's session")
        let b = try XCTUnwrap(connections.accounts.first { $0.id != a.id })
        await settle { connections.activeID == b.id }
        XCTAssertEqual(connections.activeID, b.id, "the server opens as B")
        XCTAssertEqual(connections.credential(for: a.id)?.signIn?.userId, "u1", "A's session is as it was")
        XCTAssertEqual(connections.credential(for: b.id)?.signIn?.userId, "u2")
        let tokens = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }
        XCTAssertEqual(tokens.map { $0.headers["Authorization"] }, ["Bearer a", "Bearer b"], "the server's token was asked for B")
        window?.isHidden = true

        // B again (another invite to it): B's own connection, no third.
        try await context.account.switchAccount(to: a.id)
        XCTAssertEqual(connections.activeID, a.id)
        _ = try await take(as: "b")
        await settle { connections.activeID == b.id }
        XCTAssertEqual(connections.activeID, b.id, "B's own session opens")
        XCTAssertEqual(connections.accounts.count, 2, "and no second one is made for B")
        let again = await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }
        XCTAssertEqual(again.last?.headers["Authorization"], "Bearer b")
        XCTAssertEqual(again.count, 3)
    }

    /// Once the invite is taken, what fails after it (the server's token,
    /// the server itself) is tried again on its own: the invite, which may
    /// be good for one use, is never taken twice.
    func testTryAgainAfterTheInviteIsTakenNeverTakesItAgain() async throws {
        let origin = HappyCloud.server(named: "acme")
        let context = context()
        let connections = context.account.agentConnections
        addTeardownBlock { @MainActor in
            for account in connections.accounts {
                Session.forget(account.id)
                try? await connections.remove(account.id)
            }
        }
        let http = CloudHTTP()
        let daemon = await server(http, userId: "u1")
        await http.answer("POST /v1/servers/s1/token", 503, #"{"code":"unavailable","error":"Try again in a moment."}"#)
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 200, #"{"server":{"id":"s1","name":"acme","displayName":"acme","url":"\#(origin)/","image":null}}"#)
        let (screen, navigation) = inviteScreen(http, account: CloudAccount.preview(token: "account", http: http))
        screen.connecting = { account, server in
            let connecting = CloudConnectingViewController(context: context, account: account, server: server)
            connecting.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
            return connecting
        }
        await settle { screen.primary.isEnabled }
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudConnectingViewController && navigation.transitionCoordinator == nil }
        let connecting = try XCTUnwrap(navigation.topViewController as? CloudConnectingViewController)
        XCTAssertFalse(navigation.viewControllers.contains { $0 === screen }, "the invite's screen is over once it is taken")
        await settle { !connecting.primary.isHidden }
        XCTAssertEqual(connecting.toast.message, "Try again in a moment.")
        XCTAssertEqual(connecting.bodyLabel.alpha, 0)
        XCTAssertEqual(connecting.primary.title, "Try Again")

        // Try Again, failing once more, then working.
        connecting.primary.tapped()
        await settle { await http.requests.filter { $0.url.path == "/v1/servers/s1/token" }.count == 2 }
        await settle { !connecting.primary.isLoading && !connecting.primary.isHidden }
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(token(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        connecting.primary.tapped()
        await settle { connections.accounts.count == 1 }
        XCTAssertEqual(connections.accounts.count, 1, "the server is kept in the end")
        let all = await paths(http)
        XCTAssertEqual(all.filter { $0 == "/v1/invites/accept" }.count, 1, "taken once, however often what came after was tried")
        XCTAssertEqual(all.filter { $0 == "/v1/servers/s1/token" }.count, 3)
    }

    /// The consent of Sign in to join is that sign-in's alone. A sign-in
    /// from a flow no longer on screen (a code still being checked when
    /// this link took its place) signs nobody in and uses nothing up; one
    /// finished on the welcome the tap opened, or on a step over it, takes
    /// the invite; and after Back to the invite, nothing does.
    func testOnlyTheSignInItsTapOpenedTakesTheInvite() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 200, Self.joined)
        // Another flow's sign-in step, its sheet since gone.
        let gone = CloudWelcomeViewController(context: context())
        let closed = UINavigationController(rootViewController: gone)
        closed.loadViewIfNeeded()
        XCTAssertFalse(CloudScreens.isShown(gone))

        let (screen, navigation) = inviteScreen(http, account: nil)
        await settle { screen.phase != .loading }
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertTrue(CloudScreens.pendingJoin?.belongs(to: welcome) == true)
        XCTAssertFalse(CloudScreens.pendingJoin?.belongs(to: gone) == true)
        XCTAssertFalse(CloudScreens.pendingJoin?.belongs(to: screen) == true, "the invite under it is no sign-in")

        // The other flow's sign-in comes back now.
        await CloudScreens.signedIn(CloudAccount.preview(token: "stranger", http: http), method: nil, context: context(), from: gone)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(CloudScreens.account, "it signs nobody in under this invite")
        XCTAssertEqual(CloudScreens.pendingJoin?.invite, Self.invite, "and the consent is still this sign-in's to use")
        XCTAssertTrue(navigation.topViewController === welcome)
        XCTAssertEqual(closed.viewControllers.count, 1, "nothing is built where nobody is looking")
        XCTAssertTrue(closed.topViewController === gone)
        var asked = await paths(http)
        XCTAssertEqual(asked, ["/v1/invites/preview"], "nothing was taken")

        // Back to the invite: the tap's sign-in is over, and one that
        // finishes on the welcome after that takes nothing.
        navigation.popViewController(animated: false)
        XCTAssertFalse(CloudScreens.pendingJoin?.belongs(to: welcome) == true, "off the stack, at once")
        await settle { CloudScreens.pendingJoin == nil }
        XCTAssertNil(CloudScreens.pendingJoin)
        await CloudScreens.signedIn(CloudAccount.preview(token: "late", http: http), method: nil, context: context(), from: welcome)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(CloudScreens.account)
        XCTAssertTrue(navigation.topViewController === screen)
        asked = await paths(http)
        XCTAssertEqual(asked, ["/v1/invites/preview"])

        // Tapped again; the sign-in ends on a step over the welcome
        // (email's), which is still that sign-in.
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let second = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertNotIdentical(second, welcome)
        XCTAssertFalse(CloudScreens.pendingJoin?.belongs(to: welcome) == true, "the first welcome's sign-in is not this tap's")
        let email = CloudEmailViewController(context: context(), http: http)
        navigation.pushViewController(email, animated: false)
        XCTAssertTrue(CloudScreens.pendingJoin?.belongs(to: email) == true)
        await http.hold("POST /v1/invites/accept")
        let account = CloudAccount.preview(token: "account", http: http)
        await CloudScreens.signedIn(account, method: nil, context: context(), from: email)
        XCTAssertTrue(CloudScreens.account === account)
        XCTAssertNil(CloudScreens.pendingJoin, "used once")
        await settle { navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil }
        let joining = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController)
        XCTAssertNotIdentical(joining, screen)
        let connecting = UIViewController()
        joining.connecting = { _, _ in connecting }
        await http.release("POST /v1/invites/accept")
        await settle { navigation.topViewController === connecting }
        XCTAssertTrue(navigation.topViewController === connecting)
        let sent = await http.requests.filter { $0.url.path == "/v1/invites/accept" }
        XCTAssertEqual(sent.map { $0.headers["Authorization"] }, ["Bearer account"])
    }

    /// The account changing ends a consent: someone else signed in, by
    /// another way, is shown their servers and joins nothing.
    func testASignInThatIsNotTheConsentsGoesToTheServers() async throws {
        let http = CloudHTTP()
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        await http.answer("POST /v1/invites/accept", 200, Self.joined)
        await http.answer("GET /v1/servers", 200, #"{"servers":[{"id":"s9","name":"other","displayName":"Other","url":"https://other.happy-clusters.com/","image":null}]}"#)
        let (screen, navigation) = inviteScreen(http, account: nil)
        await settle { screen.phase != .loading }
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        XCTAssertNotNil(CloudScreens.pendingJoin)
        // The invite's own screen is on the stack, but is not the sign-in
        // its tap opened.
        await CloudScreens.signedIn(CloudAccount.preview(token: "other", http: http), method: nil, context: context(), from: screen)
        XCTAssertNil(CloudScreens.pendingJoin, "the account changed: the consent is over")
        await settle { navigation.topViewController is CloudServersViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is CloudServersViewController, "\(String(describing: navigation.topViewController))")
        try await Task.sleep(for: .milliseconds(200))
        let asked = await paths(http)
        XCTAssertFalse(asked.contains("/v1/invites/accept"), "\(asked)")
    }

    /// Join tapped on one invite, then another link takes its place while
    /// the first is still being taken. Whatever the first's answer is, it
    /// shows nothing: no server opens over the newer invite, the account
    /// isn't signed out under it, and it is not taken itself.
    func testALateAnswerForAReplacedInviteDoesNothing() async throws {
        let other = try XCTUnwrap(CloudInvite(token: String(repeating: "B", count: 43)))
        for answer in [(200, Self.joined), (401, #"{"code":"unauthorized","error":"Sign in."}"#), (410, #"{"code":"revoked","error":"Revoked."}"#),
                       (503, #"{"code":"unavailable","error":"Try again in a moment."}"#)] {
            let http = CloudHTTP()
            await http.answer("POST /v1/invites/preview", 200, Self.offer)
            await http.answer("POST /v1/invites/accept", answer.0, answer.1)
            CloudScreens.inviteHTTP = http
            addTeardownBlock { @MainActor in CloudScreens.inviteHTTP = NoRedirectURLSessionTransport() }
            let context = context()
            let account = CloudAccount.preview(token: "account", http: http)
            CloudScreens.account = account
            CloudScreens.pendingJoin = nil
            addTeardownBlock { @MainActor in
                CloudScreens.account = nil
                CloudScreens.pendingJoin = nil
            }
            // Pushed on the first screen's stack, as with no account here.
            let start = UIViewController()
            let navigation = UINavigationController(rootViewController: start)
            show(navigation)
            AccountAdding.connectToCloud(context: context, from: start, invite: .invite(Self.invite))
            await settle { navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil }
            let first = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController)
            var connected = false
            first.connecting = { _, _ in connected = true; return UIViewController() }
            await settle { first.primary.isEnabled }
            await http.hold("POST /v1/invites/accept")
            first.primary.tapped()
            await settle { await http.requests.contains { $0.url.path == "/v1/invites/accept" } }

            // The newer link, as the coordinator opens it over a pushed flow.
            AccountAdding.connectToCloud(context: context, from: first, invite: .invite(other))
            // The first's answer, at once: before the newer invite is even in.
            await http.release("POST /v1/invites/accept")
            await settle { navigation.topViewController is CloudInviteViewController && navigation.topViewController !== first && navigation.transitionCoordinator == nil }
            let second = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController)
            XCTAssertNotIdentical(second, first, "\(answer.0)")
            await settle { second.primary.isEnabled }
            try await Task.sleep(for: .milliseconds(300))
            XCTAssertFalse(connected, "\(answer.0): no server opens for an invite that is off the screen")
            XCTAssertTrue(navigation.topViewController === second, "\(answer.0): the newer invite stays")
            XCTAssertEqual(navigation.viewControllers.count, 2, "\(answer.0)")
            XCTAssertTrue(CloudScreens.account === account, "\(answer.0): nobody is signed out under the newer invite")
            guard case .offered = second.phase else { return XCTFail("\(answer.0): \(second.phase)") }
            XCTAssertEqual(second.primary.title, "Join", "\(answer.0)")
            guard case .joining = first.phase else { return XCTFail("\(answer.0): the first says nothing more: \(first.phase)") }
            let sent = await http.requests.filter { $0.url.path == "/v1/invites/accept" }
            XCTAssertEqual(sent.count, 1, "\(answer.0): the newer invite is not taken without its own tap")
            XCTAssertEqual(try JSONSerialization.jsonObject(with: sent[0].body ?? Data()) as? [String: String], ["token": Self.invite.token])
            let tokens = await http.requests.filter { $0.url.path.hasSuffix("/token") }
            XCTAssertTrue(tokens.isEmpty, "\(answer.0)")
            window?.isHidden = true
        }
    }

    /// The same for the step after it: Connecting left behind by a newer
    /// link keeps the server it was adding, quietly, and opens nothing
    /// over the invite the person is now looking at.
    func testConnectingLeftBehindOpensNothing() async throws {
        let origin = HappyCloud.server(named: "acme")
        let context = context()
        let connections = context.account.agentConnections
        addTeardownBlock { @MainActor in
            for account in connections.accounts {
                Session.forget(account.id)
                try? await connections.remove(account.id)
            }
            CloudScreens.account = nil
            CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
        }
        let http = CloudHTTP()
        let daemon = await server(http, userId: "u1")
        await http.answer("POST /v1/invites/preview", 200, Self.offer)
        CloudScreens.inviteHTTP = http
        let account = CloudAccount.preview(token: "account", http: http)
        CloudScreens.account = account
        let start = UIViewController()
        let navigation = UINavigationController(rootViewController: start)
        show(navigation)
        let connecting = CloudConnectingViewController(context: context, account: account, server: CloudServer(id: "s1", name: "acme", url: origin + "/", role: .member))
        connecting.makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
        await http.hold("POST /v1/servers/s1/token")
        navigation.pushViewController(connecting, animated: false)
        await settle { await http.requests.contains { $0.url.path == "/v1/servers/s1/token" } }

        AccountAdding.connectToCloud(context: context, from: connecting, invite: .invite(Self.invite))
        await http.release("POST /v1/servers/s1/token")
        await settle { navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil }
        let invite = try XCTUnwrap(navigation.topViewController as? CloudInviteViewController)
        await settle { connections.accounts.count == 1 }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(connections.accounts.count, 1, "the server it was adding is kept")
        XCTAssertNil(connections.activeID, "but not opened over the newer invite")
        XCTAssertTrue(navigation.topViewController === invite)
        XCTAssertEqual(navigation.viewControllers.count, 2)
        XCTAssertTrue(CloudScreens.account === account)
    }

    /// Only Back signs out. An invite's step giving way to Connecting,
    /// which then ends the flow over the server as the coordinator does,
    /// its stack swapped for the new home, keeps the account; so does a
    /// servers list or an invite's Connecting ending so. The next Happy
    /// Cloud or invite link opens signed in.
    func testOnlyBackSignsOutNotTheFlowEndingOverTheServer() async throws {
        let http = CloudHTTP()
        let account = CloudAccount.preview(token: "account", http: http)
        CloudScreens.account = account
        defer { CloudScreens.account = nil }
        let context = context()
        let start = UIViewController()
        let navigation = UINavigationController(rootViewController: start)
        let step = CloudInviteViewController(context: context, link: .invalid)
        navigation.pushViewController(step, animated: false)
        show(navigation)
        await settle { step.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
        CloudConnectingViewController.replace(step, context: context, account: account,
                                              server: CloudServer(id: "s1", name: "acme", url: "https://acme.happy-clusters.com/", role: .owner))
        await settle { navigation.topViewController is CloudConnectingViewController && navigation.transitionCoordinator == nil }
        XCTAssertIdentical(CloudScreens.account, account, "a step giving way to Connecting isn't Back")
        let connecting = try XCTUnwrap(navigation.topViewController as? CloudConnectingViewController)
        XCTAssertTrue(connecting.signsOutOnBack, "with nothing under it, its Back still signs out")
        navigation.setViewControllers([UIViewController()], animated: false)
        await settle { navigation.transitionCoordinator == nil }
        XCTAssertIdentical(CloudScreens.account, account, "the flow ending over the server isn't Back")
        XCTAssertTrue(CloudScreens.first(context: context) is CloudServersViewController, "Happy Cloud again opens signed in")

        // The connect flow's list, its stack swapped for the new home: not Back either.
        let driver = CloudScreens.driver(for: context)
        driver.loads = { CloudFlowAnswer(.home(.init(waitlist: false, servers: [CloudFlowServer(CloudServer(id: "s1", name: "acme", url: "", role: .owner))]))) }
        let servers = try XCTUnwrap(CloudScreens.first(context: context) as? CloudServersViewController)
        navigation.setViewControllers([start, servers], animated: false)
        await settle { servers.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil && Self.find("cloud-server-acme", in: servers.view) != nil }
        navigation.setViewControllers([UIViewController()], animated: false)
        await settle { navigation.transitionCoordinator == nil }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertIdentical(CloudScreens.account, account, "nor the list's flow ending")
        guard case .closed = driver.screen else { return XCTFail("the flow is still up behind the new home: \(driver.screen)") }

        await http.answer("POST /v1/invites/preview", 200, #"{"server":{"name":"acme","displayName":null,"image":null},"inviter":null,"roleName":"Member","expiresAt":"2026-11-19T09:28:08Z"}"#)
        await http.answer("POST /v1/invites/accept", 200, #"{"server":{"id":"s1","name":"acme","displayName":"acme","url":"https://acme.happy-clusters.com/","image":null}}"#)
        let invite = CloudInviteViewController(context: context, link: .invite(Self.invite))
        invite.http = http
        invite.connecting = { CloudConnectingViewController(context: context, account: $0, server: $1, startsAtOnce: false) }
        navigation.setViewControllers([start, invite], animated: false)
        await settle { invite.primary.isEnabled && navigation.transitionCoordinator == nil }
        invite.primary.tapped()
        await settle { navigation.topViewController is CloudConnectingViewController && navigation.transitionCoordinator == nil }
        navigation.setViewControllers([UIViewController()], animated: false)
        await settle { navigation.transitionCoordinator == nil }
        XCTAssertIdentical(CloudScreens.account, account, "nor an invite's")
        CloudScreens.inviteHTTP = http
        defer { CloudScreens.inviteHTTP = NoRedirectURLSessionTransport() }
        let next = try XCTUnwrap(CloudScreens.first(context: context, invite: .invite(Self.invite)) as? CloudInviteViewController)
        next.loadViewIfNeeded()
        XCTAssertEqual(next.primary.title, "Join", "the next invite link opens on Join")
    }

    /// An account pass for `audience`, as the accounts service signs one.
    private static func jwt(audience: String) -> String {
        func part(_ json: String) -> String {
            Data(json.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return part(#"{"alg":"ES256"}"#) + "." + part(#"{"sub":"qa","aud":"\#(audience)"}"#) + ".sig"
    }

    /// Every word shown in `view`: its labels' that aren't hidden.
    private static func texts(in view: UIView) -> Set<String> {
        guard !view.isHidden, view.alpha > 0 else { return [] }
        var found: Set<String> = []
        if let label = view as? StyledLabel, !label.string.isEmpty { found.insert(label.string) }
        if let label = view as? UILabel, let text = label.text, !text.isEmpty { found.insert(text) }
        for child in view.subviews { found.formUnion(texts(in: child)) }
        return found
    }

    private static func find(_ id: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == id { return view }
        for child in view.subviews { if let found = find(id, in: child) { return found } }
        return nil
    }
}
#endif
