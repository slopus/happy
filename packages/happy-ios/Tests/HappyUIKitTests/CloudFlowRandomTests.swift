#if canImport(UIKit)
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// Happy Cloud as the randomized test's API sees it: who each session is,
/// each server's members and what they may do. A call is answered with
/// what this held when the call reached it (`execute`), however late the
/// answer is then returned.
@MainActor
private final class RandomWorld {
    struct Member { var access: String; var made: Bool }
    let emails = ["alex": "alex@example.com", "sam": "sam@example.com"]
    var waitlist: [String: Bool] = [:]
    /// Each server's members, by account.
    var servers: [String: [String: Member]] = [:]
    /// Each session's account, by its token; and the sessions let go.
    var sessions: [String: String] = [:]
    var ended: Set<String> = []
    /// Each server token issued: its server and member.
    var serverTokens: [String: (server: String, sub: String)] = [:]
    /// Members who have saved their name on a server, as `server/sub`.
    var named: Set<String> = []
    /// The invite's server, and whose email it is for.
    let invited = (server: "party", email: "alex@example.com")
    private var issued = 0

    func servers(of sub: String) -> [String] { servers.keys.filter { servers[$0]?[sub] != nil }.sorted() }

    static func jwt(_ claims: [String: Any]) -> String {
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(claims) + ".c2ln"
    }

    /// A new session for `sub`, as a sign-in gets one.
    func session(_ sub: String) -> String {
        issued += 1
        let token = Self.jwt(["aud": HappyCloud.api + "/", "sub": sub, "n": issued])
        sessions[token] = sub
        return token
    }

    func origin(_ name: String) -> String { HappyCloud.server(named: name) }

    /// A token for `sub` on `server`, as the API issues one.
    func issue(server: String, sub: String) -> String {
        issued += 1
        let token = Self.jwt(["aud": origin(server) + "/", "sub": sub, "n": issued])
        serverTokens[token] = (server, sub)
        return token
    }
    func serverJSON(_ name: String) -> String { #"{"id":"\#(name)","name":"\#(name)","url":"\#(origin(name))/","role":"owner"}"# }

    private func answer(_ status: Int, _ body: String) -> HTTPResponse { HTTPResponse(status: status, body: Data(body.utf8)) }
    private var refused: HTTPResponse { answer(401, #"{"code":"unauthorized","error":"Sign in."}"#) }

    /// The account a request is under, while its session lasts.
    func account(_ request: HTTPRequest) -> String? {
        guard let token = Self.bearer(request), !ended.contains(token) else { return nil }
        return sessions[token]
    }

    static func bearer(_ request: HTTPRequest) -> String? {
        request.headers["Authorization"].map { String($0.dropFirst("Bearer ".count)) }
    }

    /// What the API does with `request` as it reaches it.
    func execute(_ request: HTTPRequest) -> HTTPResponse {
        let path = request.url.path
        let isAPI = request.url.absoluteString.hasPrefix(HappyCloud.api)
        switch (request.method, path) {
        case ("GET", "/v1/servers") where isAPI:
            guard let sub = account(request) else { return refused }
            let listed = servers(of: sub).map(serverJSON).joined(separator: ",")
            return answer(200, #"{"servers":[\#(listed)],"server_waitlist":\#(waitlist[sub] == true),"account":{"id":"\#(sub)","name":"\#(sub)","email":"\#(emails[sub]!)"}}"#)
        case ("POST", "/v1/servers") where isAPI:
            guard let sub = account(request) else { return refused }
            let name = (try? JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: String])?["name"] ?? ""
            if let members = servers[name] {
                return members[sub]?.made == true ? answer(200, #"{"server":\#(serverJSON(name))}"#) : answer(409, #"{"code":"name_taken","error":"Taken."}"#)
            }
            servers[name] = [sub: Member(access: waitlist[sub] == true ? "waitlisted" : "active", made: true)]
            return answer(201, #"{"server":\#(serverJSON(name))}"#)
        case ("GET", "/v1/servers/availability") where isAPI:
            guard account(request) != nil else { return refused }
            let name = URLComponents(url: request.url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "name" }?.value ?? ""
            return answer(200, #"{"available":\#(servers[name] == nil)}"#)
        case ("POST", "/v1/invites/preview"):
            return answer(200, #"{"server":{"name":"\#(invited.server)","displayName":null,"image":null},"inviter":{"name":null,"image":null},"roleName":"Member","expiresAt":null}"#)
        case ("POST", "/v1/invites/accept"):
            guard let sub = account(request) else { return refused }
            guard emails[sub] == invited.email else {
                return answer(403, #"{"code":"email_mismatch","error":"This invitation is for another email address.","emailHint":"a…@…"}"#)
            }
            if servers[invited.server]?[sub] == nil { servers[invited.server, default: [:]][sub] = Member(access: "active", made: false) }
            return answer(200, #"{"server":\#(serverJSON(invited.server))}"#)
        case ("GET", "/v0/server/access"):
            guard let token = Self.bearer(request), let (server, sub) = serverTokens[token], let member = servers[server]?[sub] else { return refused }
            return answer(200, #"{"access":"\#(member.access)"}"#)
        case ("GET", "/v0/authentication"):
            guard let token = Self.bearer(request), let (server, sub) = serverTokens[token] else { return answer(200, #"{"authenticated":false,"methods":[]}"#) }
            // A member who joined has no name there yet: Create your profile.
            let known = servers[server]?[sub]?.made == true || named.contains("\(server)/\(sub)")
            return answer(200, #"{"authenticated":true,"userId":\#(known ? "\"\(sub)\"" : "null"),"methods":[]}"#)
        default:
            if request.method == "POST", path.hasPrefix("/v1/servers/"), path.hasSuffix("/token"), isAPI {
                guard let sub = account(request) else { return refused }
                let name = path.dropFirst("/v1/servers/".count).dropLast("/token".count)
                guard servers[String(name)]?[sub] != nil else { return answer(404, #"{"code":"not_found","error":"Not found."}"#) }
                let token = issue(server: String(name), sub: sub)
                return answer(200, #"{"access_token":"\#(token)","token_type":"Bearer","expires_in":3600,"refresh_token":"r\#(issued)"}"#)
            }
            return answer(404, #"{"code":"not_found","error":"Not found."}"#)
        }
    }
}

/// One call to the API, with its three moments kept apart: sent (who it
/// was sent as, read from its token then), executed (what the API did
/// and answered, as the world was then), and returned to the app.
@MainActor
private final class RandomCall {
    let id: Int
    let request: HTTPRequest
    let what: String
    /// The account its session was, as it was sent.
    let sentAs: String?
    let sentAt: Int
    var answer: HTTPResponse?
    var lost = false
    var returned = false
    var continuation: CheckedContinuation<HTTPResponse, any Error>?

    init(id: Int, request: HTTPRequest, what: String, sentAs: String?, sentAt: Int) {
        self.id = id
        self.request = request
        self.what = what
        self.sentAs = sentAs
        self.sentAt = sentAt
    }
}

/// The network: the list, a create, a server's token and its answer wait
/// for the test to execute and return them, in any order; everything else
/// (the name check, invites, a server's sign-in) is executed and returned
/// at once.
@MainActor
private final class RandomNet: HTTPTransport {
    let world: RandomWorld
    private(set) var calls: [RandomCall] = []
    var move = 0
    /// The run has begun: a server's sign-in waits for the test too.
    var ready = false
    /// Whether each call reaches the API as it is sent (its result fixed
    /// then, whatever changes before it comes back) is drawn from this.
    var seed: UInt64 = 0

    init(world: RandomWorld) { self.world = world }

    var outstanding: [RandomCall] { calls.filter { !$0.returned } }

    nonisolated func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        try await withCheckedThrowingContinuation { continuation in
            Task { @MainActor in self.arrive(request, continuation) }
        }
    }

    private func arrive(_ request: HTTPRequest, _ continuation: CheckedContinuation<HTTPResponse, any Error>) {
        let path = request.url.path
        let isAPI = request.url.absoluteString.hasPrefix(HappyCloud.api)
        let what: String? = switch (request.method, path) {
        case ("GET", "/v1/servers") where isAPI: "list"
        case ("POST", "/v1/servers") where isAPI: "create"
        case ("GET", "/v0/server/access"): "access"
        case ("POST", _) where isAPI && path.hasPrefix("/v1/servers/") && path.hasSuffix("/token"): "token"
        // A server's sign-in, once the phone has its token (the kept server seeded at the start is signed in at once).
        case ("GET", "/v0/authentication") where ready: "signin"
        default: nil
        }
        guard let what else { return continuation.resume(returning: world.execute(request)) }
        let call = RandomCall(id: calls.count, request: request, what: what, sentAs: world.sessions[RandomWorld.bearer(request) ?? ""] ?? world.serverTokens[RandomWorld.bearer(request) ?? ""]?.sub, sentAt: move)
        call.continuation = continuation
        calls.append(call)
        var draw = Seeded(state: seed &+ UInt64(call.id) &* 0x2545_F491_4F6C_DD1D)
        if draw.chance(50) { execute(call) }
    }

    /// The call reaches the API: what it does and answers, now.
    func execute(_ call: RandomCall) {
        guard call.answer == nil, !call.lost else { return }
        call.answer = world.execute(call.request)
    }

    /// Its answer comes back to the app: executed first if it hadn't been.
    func deliver(_ call: RandomCall) {
        guard !call.returned else { return }
        execute(call)
        call.returned = true
        if call.lost { call.continuation?.resume(throwing: URLError(.networkConnectionLost)) } else { call.continuation?.resume(returning: call.answer!) }
        call.continuation = nil
    }

    /// The connection drops: the app hears a network failure, whether or
    /// not the API had done it.
    func lose(_ call: RandomCall) {
        guard !call.returned else { return }
        if call.answer == nil { call.lost = true }
        call.returned = true
        call.continuation?.resume(throwing: URLError(.networkConnectionLost))
        call.continuation = nil
    }
}

/// A server's daemon: ready, with nothing to say, at once. A name saved
/// there is the member's from then on.
private actor RandomDaemon: AgentTransport {
    let world: RandomWorld
    init(world: RandomWorld) { self.world = world }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if method == "PATCH", path == "/v0/profile" {
            await MainActor.run { if let (server, sub) = world.serverTokens[credential] { world.named.insert("\(server)/\(sub)") } }
        }
        return HTTP1Response(status: 200, body: Data((path == "/v0/health" ? #"{"ready":true}"# : "{}").utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() async {}
}

/// The limits' clock: a limit runs out only when the test says.
@MainActor
private final class RandomClock {
    private var sleeping: [(id: Int, wake: CheckedContinuation<Void, Never>)] = []
    private var cancelled: Set<Int> = []
    private var next = 0
    var pending: Int { sleeping.count }

    func sleep(_ duration: Duration) async {
        let id = next
        next += 1
        await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                if cancelled.remove(id) != nil { return continuation.resume() }
                sleeping.append((id, continuation))
            }
        } onCancel: {
            Task { @MainActor in self.wake(id) }
        }
    }

    private func wake(_ id: Int) {
        guard let at = sleeping.firstIndex(where: { $0.id == id }) else {
            cancelled.insert(id)
            return
        }
        sleeping.remove(at: at).wake.resume()
    }

    /// The oldest limit still running runs out.
    func fire() {
        guard !sleeping.isEmpty else { return }
        sleeping.removeFirst().wake.resume()
    }
}

/// SplitMix64: the same moves from the same seed.
private struct Seeded {
    var state: UInt64
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
    mutating func below(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
    mutating func chance(_ percent: Int) -> Bool { below(100) < percent }
}

/// The connect flow's driver under a seeded run of moves: the real driver,
/// `step` and runner, in a real navigation stack with animations off, over
/// real stores (`AgentConnections` on disk, the account), against the API
/// above. After every move the rules are checked against what was really
/// done (the API's own record, the store read back from disk, the server
/// really open, what is on screen), never against the driver's or
/// runner's own fields. Each run then ends healthy: covers put away, every
/// call answered, the waiting member let in, and the person on their
/// server.
///
/// `CLOUD_FLOW_SEEDS=n` runs n seeds from `CLOUD_FLOW_SEED` (or 1); a
/// failure prints the seed and every move.
@MainActor
final class CloudFlowRandomTests: XCTestCase {
    private var world: RandomWorld!
    private var net: RandomNet!
    private var clock: RandomClock!
    private var context: AppContext!
    private var driver: CloudFlowDriver!
    private var navigation: UINavigationController!
    private var window: UIWindow?
    private var start: UIViewController!
    private var directory: URL!
    private var credentials: InMemoryAgentConnectionCredentialStore!
    private var random = Seeded(state: 0)
    private var moves: [String] = []
    private var seed: UInt64 = 0
    private var problems: [String] = []

    // What was really done, for the rules.
    /// Plain covers (a sheet's stand-in), and the scanner's explicit ones.
    private var covers: [UIViewController] = []
    private var scanners: [CloudCover] = []
    /// Tickets issued and answers taken, as the runner's steps show them.
    private var issued: [Int: Int] = [:]
    private var answered: [Int: Int] = [:]
    private var issuedAs: [Int: String] = [:]
    private var dismissedAfter: [Int: Bool] = [:]
    /// Failures the test made happen (a lost call, a limit run out, a refusal), counted as they happen.
    private var failures = 0
    private var failuresAtIssue: [Int: Int] = [:]
    private var reportedCreates = 0
    private var reportedJoins: [String] = []
    private var storedEver: [String: String] = [:]
    /// Every move kind and branch reached, over all seeds.
    private static var coverage: [String: Int] = [:]
    private var drawn: ((CloudFlowRunner<CloudFlowDriver>.Step) -> Void)?
    /// What reading the store back found wrong with it.
    private var storeProblems: Set<String> = []
    /// The name on the form on top before the move.
    private var typed: (form: UIViewController, name: String)?
    /// The flow went on to sign in to a server during the last move.
    private var enteredThisMove = false

    private typealias Model = CloudFlowDriver.Model

    override func setUp() async throws {
        try await super.setUp()
        UIView.setAnimationsEnabled(false)
    }

    override func tearDown() async throws {
        UIView.setAnimationsEnabled(true)
        try await super.tearDown()
    }

    // MARK: A run

    private func begin(seed: UInt64) async throws {
        self.seed = seed
        random = Seeded(state: seed)
        moves = []
        problems = []
        covers = []
        scanners = []
        issued = [:]
        answered = [:]
        issuedAs = [:]
        dismissedAfter = [:]
        failures = 0
        failuresAtIssue = [:]
        reportedCreates = 0
        reportedJoins = []
        storedEver = [:]
        storeProblems = []
        sessions = []
        world = RandomWorld()
        world.waitlist = ["alex": random.chance(60), "sam": random.chance(50)]
        // Alex may be a member of a server someone else made; Sam has one of his own.
        if random.chance(70) { world.servers["acme"] = ["alex": .init(access: random.chance(30) ? "waitlisted" : "active", made: false)] }
        world.servers["globex"] = ["sam": .init(access: "active", made: true)]
        net = RandomNet(world: world)
        net.seed = seed
        clock = RandomClock()
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("cloud-random-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        credentials = InMemoryAgentConnectionCredentialStore()
        let daemon = RandomDaemon(world: world)
        let accounts = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: directory,
            agentConnectionCredentialStore: credentials,
            agentTransport: { _ in daemon }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        accounts.agentConnections.tokens = OAuthTokenClient(http: net)
        context = AppContext(account: accounts, variant: .preview, version: "test")
        // A server kept on the phone from before, waitlisted, as a restart finds it.
        if random.chance(35) {
            world.servers["acme"] = ["alex": .init(access: "waitlisted", made: false)]
            world.named.insert("acme/alex")
            let origin = world.origin("acme")
            let method = HappyCloud.method(server: origin)
            let grant = OAuthGrant(refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
            let flow = try ServerSignInFlow.cloud(origin, http: net, makeTransport: { _ in daemon })
            let signedIn = try await flow.signedIn(access: OAuthAccess(token: world.issue(server: "acme", sub: "alex"), expiresAt: Date().addingTimeInterval(3600)),
                                                   grant: grant, installation: .recorded)
            try await accounts.addServer(signedIn, open: false, waitlisted: true)
        }
        net.ready = true
        driver = CloudScreens.driver(for: context)
        let net = net!, clock = clock!
        driver.makeFlow = { try ServerSignInFlow.cloud($0, http: net, makeTransport: { _ in daemon }) }
        CloudScreens.inviteHTTP = net
        CloudScreens.inviteFlow = { try ServerSignInFlow.cloud($0, http: net, makeTransport: { _ in daemon }) }
        driver.reportCreated = { [weak self] error, _ in if error == nil { self?.reportedCreates += 1 } }
        driver.reportJoined = { [weak self] in self?.reportedJoins.append($0) }
        driver.runner.sleep = { duration in await clock.sleep(duration) }
        let drawn = driver.runner.onStep
        self.drawn = drawn
        driver.runner.onStep = { [weak self] step in
            drawn?(step)
            self?.heard(step)
        }
        CloudWaitlistViewController.pollInterval = .seconds(3600)
        CloudServerAccessViewController.pollInterval = .seconds(3600)
        start = UIViewController()
        navigation = UINavigationController(rootViewController: start)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        self.window = window
        CloudScreens.account = nil
        await settle()
    }

    private func end() async {
        // What this seed's flow still hears is nobody's in the next.
        driver.runner.onStep = drawn
        for cover in scanners { cover.release() }
        scanners = []
        driver.offScreen()
        CloudScreens.account = nil
        CloudScreens.pendingJoin = nil
        for call in net.outstanding { net.lose(call) }
        for _ in 0..<50 { clock.fire() }
        await settle()
        CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
        CloudScreens.inviteFlow = { try ServerSignInFlow.cloud($0) }
        CloudWaitlistViewController.pollInterval = .seconds(5)
        CloudServerAccessViewController.pollInterval = .seconds(15)
        for connection in context.account.agentConnections.accounts {
            Session.forget(connection.id)
            try? await context.account.agentConnections.remove(connection.id)
        }
        OnboardingFlow.created = []
        OnboardingFlow.serverPictures = [:]
        OnboardingFlow.joined = []
        OnboardingFlow.cameFrom = [:]
        CloudScreens.waitlistEmails = [:]
        window?.isHidden = true
        window = nil
        try? FileManager.default.removeItem(at: directory)
    }

    /// One seed: `count` random moves, the rules after each, then the
    /// healthy end. Nil when it held; else what broke, with the moves.
    private func run(seed: UInt64, count: Int) async throws -> String? {
        try await begin(seed: seed)
        for index in 0..<count {
            net.move = index
            let before = observe()
            typed = form.flatMap { form in field(of: form).map { (form, $0.text ?? "") } }
            enteredThisMove = false
            let kind = await move()
            await settle()
            await check(after: kind, before: before)
            revokeLetGo()
            if !problems.isEmpty { break }
        }
        if problems.isEmpty { await healthyEnd() }
        let failed = problems.isEmpty ? nil : "seed \(seed): \(problems.joined(separator: "; "))\nmoves:\n" + moves.enumerated().map { "  \($0.offset): \($0.element)" }.joined(separator: "\n")
        await end()
        return failed
    }

    func testSeededRunsKeepEveryRule() async throws {
        let environment = ProcessInfo.processInfo.environment
        let first = environment["CLOUD_FLOW_SEED"].flatMap(UInt64.init)
        let count = environment["CLOUD_FLOW_SEEDS"].flatMap(Int.init)
        let length = environment["CLOUD_FLOW_MOVES"].flatMap(Int.init) ?? 60
        // By default, a fixed set that between them reach every move and branch (`required`).
        let seeds: [UInt64] = first == nil && count == nil ? Self.defaultSeeds : Array((first ?? 1)..<((first ?? 1) + UInt64(count ?? 1)))
        Self.coverage = [:]
        var failed: [String] = []
        for seed in seeds {
            let before = Set(Self.coverage.keys)
            defer { if environment["CLOUD_FLOW_REPORT"] != nil { print("CLOUD FLOW SEED \(seed) reached \(Set(Self.coverage.keys).subtracting(before).sorted())") } }
            if let failure = try await run(seed: seed, count: length) {
                failed.append(failure)
                print("CLOUD FLOW RANDOM FAILURE\n" + failure)
                if failed.count >= 3 { break }
            }
        }
        print("CLOUD FLOW RANDOM \(seeds.count) seeds from \(seeds.first ?? 0), \(failed.count) failed; coverage: \(Self.coverage.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " "))")
        XCTAssertTrue(failed.isEmpty, failed.joined(separator: "\n\n"))
        // Every move kind and branch of interest was reached, or the run proved less than it says.
        if seeds == Self.defaultSeeds {
            let missing = Self.required.filter { (Self.coverage[$0] ?? 0) < 1 }
            XCTAssertTrue(missing.isEmpty, "never reached over the default seeds: \(missing)")
        }
    }

    private static let defaultSeeds: [UInt64] = [1, 2, 3, 5, 6, 7, 15]

    /// What the default seeds must reach.
    private static let required = [
        "move.open", "move.signIn", "move.signInSame", "move.signInOther", "move.tapServer", "move.plus", "move.type", "move.submit",
        "move.back", "move.tryAgain", "move.anotherAccount", "move.close", "move.cover", "move.uncover", "move.scanner", "move.invite",
        "move.inviteJoin", "move.execute", "move.deliver", "move.lose", "move.limit", "move.tick", "move.foreground", "move.endSession",
        "move.admit", "move.profile",
        "screen.loading", "screen.list", "screen.naming", "screen.creating", "screen.connecting", "screen.entering", "screen.keeping",
        "screen.failed", "screen.reserved", "screen.entered", "screen.signedOut", "screen.loadFailed",
        "move.openKept", "screen.reserved", "screen.keeping",
        "branch.held", "branch.released", "branch.sameAccountUnderInvite", "branch.sameAccountWhileHeld", "branch.oldSessionRefused", "branch.executedNotReturned",
        "branch.healthyEnd",
    ]

    private func reached(_ key: String) { Self.coverage[key, default: 0] += 1 }

    // MARK: Steps, as the runner takes them

    private func heard(_ step: CloudFlowRunner<CloudFlowDriver>.Step) {
        for effect in step.effects {
            if let ticket = effect.ticket {
                issued[ticket, default: 0] += 1
                issuedAs[ticket] = "\(String(String(describing: effect).prefix { $0.isLetter })) at move \(moves.count)"
                failuresAtIssue[ticket] = failures
            }
        }
        if case .answer(let ticket, let result) = step.event {
            answered[ticket, default: 0] += 1
            if answered[ticket]! > 1 { problems.append("ticket \(ticket) answered twice") }
            if step.before.screen.waits == ticket, result == .failed, (failuresAtIssue[ticket] ?? 0) >= failures {
                problems.append("ticket \(ticket) failed though nothing it asked failed or ran out of time (\(Self.name(step.before.screen)))")
            }
        }
        if case .dismissed = step.event { for ticket in issued.keys where answered[ticket] == nil { dismissedAfter[ticket] = true } }
        reached("screen." + Self.name(step.after.screen))
        switch step.after.screen {
        case .entering, .entered: enteredThisMove = true
        default: break
        }
    }

    private static func name(_ screen: Model.Screen) -> String {
        String(String(describing: screen).prefix { $0.isLetter })
    }

    // MARK: Moves

    private var top: UIViewController? { navigation.topViewController }
    private var connections: AgentConnections { context.account.agentConnections }

    private var list: CloudServersViewController? { top as? CloudServersViewController }
    private var form: CloudStageViewController? { (top as? CloudCreateViewController) ?? (top as? CloudWaitlistViewController).flatMap { $0.reserved == nil ? $0 : nil } }

    private func field(of form: CloudStageViewController) -> UITextField? {
        (form as? CloudCreateViewController)?.field.text ?? (form as? CloudWaitlistViewController)?.field.text
    }

    private func rows(in list: CloudServersViewController) -> [CloudServerRow] {
        var found: [CloudServerRow] = []
        func walk(_ view: UIView) {
            if let row = view as? CloudServerRow, let id = row.accessibilityIdentifier, id.hasPrefix("cloud-server-") || id.hasPrefix("cloud-open-") { found.append(row) }
            view.subviews.forEach(walk)
        }
        walk(list.view)
        return found.sorted { ($0.accessibilityIdentifier ?? "") < ($1.accessibilityIdentifier ?? "") }
    }

    private func shown(_ name: String) -> String {
        name.replacingOccurrences(of: "cloud-server-", with: "").replacingOccurrences(of: "cloud-open-", with: "")
    }

    private func sub(of account: CloudAccount?) -> String? { account?.subject }

    /// A new session for `sub`, as a sign-in gets one.
    private func signIn(as sub: String) -> CloudAccount {
        let token = world.session(sub)
        let account = CloudAccount.preview(token: token, http: net)
        sessions.append((account, token))
        return account
    }

    /// Takes one move the screen and the network allow, and says which.
    private func move() async -> String {
        var options: [(String, Int)] = []
        let flowOn = driver.shown.last.map { controller in navigation.viewControllers.contains { $0 === controller } } ?? false
        if !flowOn, top === start, scanners.isEmpty { options.append(("open", 12)) }
        if !flowOn, top === start, scanners.isEmpty, !stored().waitlisted.isEmpty { options.append(("openKept", 10)) }
        let invited = navigation.viewControllers.contains { $0 !== start && !driver.shows($0) && !covers.contains($0) && !(driver.shown.isEmpty) }
        if CloudScreens.account != nil, invited, !net.outstanding.isEmpty {
            options.append(("signInAgainUnderInvite", 6))
        }
        if top is CloudWelcomeViewController { options.append(("signIn", 12)) }
        if CloudScreens.account != nil { options.append(("signInElsewhere", driver.runner.holding ? 10 : 2)) }
        if let list, case .servers = list.state, !rows(in: list).isEmpty { options.append(("tapServer", 10)) }
        if let list, case .servers = list.state { options += [("plus", 3), ("anotherAccount", 2), ("invite", 4), ("scanner", 3)] }
        if let list, case .failed = list.state { options.append(("tryAgain", 8)) }
        if top is CloudConnectingViewController, case .failed = driver.screen { options.append(("tryAgain", 8)) }
        if let form, let field = field(of: form) { options += (field.text ?? "").isEmpty ? [("type", 20)] : [("type", 4), ("submit", 12)] }
        if navigation.viewControllers.count > 1 { options.append(("back", top is CloudWelcomeViewController ? 1 : 3)) }
        if flowOn { options.append(("close", { if case .reserved = driver.screen { 6 } else { 1 } }())) }
        if top is CloudInviteViewController { options.append(("inviteJoin", 12)) }
        if top is CloudProfileViewController { options.append(("profile", 12)) }
        if top !== start, covers.isEmpty { options.append(("cover", 2)) }
        if !covers.isEmpty, covers.last === top { options.append(("uncover", 8)) }
        if !scanners.isEmpty { options.append(("unscan", 8)) }
        if !net.outstanding.isEmpty { options += [("execute", 5), ("deliver", 22), ("lose", 3)] }
        if clock.pending > 0 { options.append(("limit", 1)) }
        options += [("tick", 1), ("foreground", 1)]
        if CloudScreens.account != nil { options.append(("endSession", 1)) }
        if world.servers.values.contains(where: { $0.values.contains { $0.access == "waitlisted" } }) { options.append(("admit", 3)) }
        let total = options.reduce(0) { $0 + $1.1 }
        var pick = random.below(total)
        var kind = options.last!.0
        for (option, weight) in options {
            if pick < weight { kind = option; break }
            pick -= weight
        }
        reached("move." + kind)
        let said = await take(kind)
        moves.append(said)
        return kind
    }

    private func take(_ kind: String) async -> String {
        switch kind {
        case "open":
            navigation.pushViewController(CloudScreens.first(context: context), animated: false)
            return "open (\(sub(of: CloudScreens.account) ?? "signed out"))"
        case "signIn":
            guard let welcome = top as? CloudWelcomeViewController else { return "signIn: no welcome" }
            let who = random.chance(70) ? "alex" : "sam"
            let account = signIn(as: who)
            reached(who == sub(of: CloudScreens.account) ? "move.signInSame" : "move.signInOther")
            let context = context!
            Task { await CloudScreens.signedIn(account, method: .email, context: context, from: welcome) }
            return "sign in as \(who) on \(driver.shows(welcome) ? "the flow's" : "an invite's") welcome"
        case "openKept":
            guard let id = stored().waitlisted.sorted().first, let kept = driver.beginKept(id) else { return "openKept: none" }
            navigation.pushViewController(kept, animated: false)
            return "the kept server's waitlist opened"
        case "signInAgainUnderInvite":
            // The same account signs in again inside an invite, with calls out under the old session.
            reached("branch.sameAccountUnderInvite")
            reached("move.signInSame")
            let who = sub(of: CloudScreens.account) ?? "alex"
            CloudScreens.account = signIn(as: who)
            return "\(who) signed in again under the invite"
        case "signInElsewhere":
            // A sign-in finishing outside the flow, with no tap here: the same account's, or another's.
            let current = sub(of: CloudScreens.account)
            let same = random.chance(70)
            let who = same ? (current ?? "alex") : (current == "alex" ? "sam" : "alex")
            reached(same ? "move.signInSame" : "move.signInOther")
            if same, driver.runner.holding { reached("branch.sameAccountWhileHeld") }
            reached("move.signIn")
            CloudScreens.account = signIn(as: who)
            return "\(who) signed in elsewhere (\(same ? "same" : "another") account)"
        case "tapServer":
            guard let list else { return "tapServer: no list" }
            let found = rows(in: list)
            let row = found[random.below(found.count)]
            row.tapped()
            return "tap \(shown(row.accessibilityIdentifier ?? ""))"
        case "plus":
            list?.create.primaryAction?.performWithSender(nil, target: nil)
            return "+"
        case "anotherAccount":
            guard let list, let another = (list.moreItems().first as? UIMenu)?.children.first as? UIAction else { return "another: none" }
            another.performWithSender(nil, target: nil)
            return "use another account"
        case "tryAgain":
            (top as? CloudStageViewController)?.primary.tapped()
            return "try again on \(type(of: top!))"
        case "type":
            guard let form, let field = field(of: form) else { return "type: no form" }
            let names = ["hello", "nova", "acme", "globex", "party", "orbit"]
            for _ in 0...random.below(3) {
                field.text = names[random.below(names.count)]
                field.sendActions(for: .editingChanged)
            }
            return "type \(field.text ?? "")"
        case "submit":
            guard let form, let field = field(of: form), !(field.text ?? "").isEmpty else { return "submit: empty" }
            form.primary.tapped()
            return "submit \(field.text ?? "")"
        case "back":
            let gone = top
            // Back from Create your profile gives up the sign-in: a failure the person chose.
            if gone is CloudProfileViewController { failures += 1 }
            navigation.popViewController(animated: false)
            if let index = covers.firstIndex(where: { $0 === gone }) { covers.remove(at: index) }
            return "back from \(gone.map { "\(type(of: $0))" } ?? "")"
        case "close":
            driver.leaving(navigation)
            navigation.popToRootViewController(animated: false)
            covers = []
            return "close"
        case "inviteJoin":
            (top as? CloudInviteViewController)?.primary.tapped()
            return "the invite's button"
        case "invite":
            list?.openInvite(.invite(Self.invite))
            return "an invite scanned"
        case "scanner":
            scanners.append(CloudScreens.cover())
            return "the scanner opened"
        case "unscan":
            scanners.removeLast().release()
            return "the scanner closed"
        case "profile":
            guard let profile = top as? CloudProfileViewController else { return "profile: none" }
            profile.nameField.text.text = "Alex"
            profile.edited()
            profile.primary.tapped()
            return "continue on the profile"
        case "cover":
            let cover = UIViewController()
            covers.append(cover)
            navigation.pushViewController(cover, animated: false)
            return "a sheet over \(type(of: navigation.viewControllers.dropLast().last!))"
        case "uncover":
            covers.removeLast()
            navigation.popViewController(animated: false)
            return "the sheet put away"
        case "execute", "deliver", "lose":
            let open = net.outstanding
            let call = open[random.below(open.count)]
            let refused = { (call.answer?.status ?? 200) >= 400 }
            switch kind {
            case "execute": net.execute(call)
            case "deliver":
                if call.answer != nil { reached("branch.executedNotReturned") }
                net.deliver(call)
                // The old session's refusal, with the same account signed in again since: asked again.
                if call.answer?.status == 401, let now = CloudScreens.account, now.subject == call.sentAs, token(of: now) != RandomWorld.bearer(call.request) {
                    reached("branch.oldSessionRefused")
                }
            default:
                net.lose(call)
                failures += 1
            }
            if kind != "lose", refused(), call.answer?.status != 401 { failures += 1 }
            return "\(kind) \(call.what) #\(call.id) (sent as \(call.sentAs ?? "?")) → \(call.lost ? "lost" : "\(call.answer?.status ?? 0)")"
        case "limit":
            failures += 1
            clock.fire()
            return "a limit runs out"
        case "tick":
            if let last = driver.shown.last { driver.tick(from: last) }
            return "tick"
        case "foreground":
            NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
            return "foreground"
        case "endSession":
            if let account = CloudScreens.account { retire(account) }
            return "the session ends at the API"
        case "admit":
            admitAll()
            return "the waitlist lets everyone in"
        default:
            return kind
        }
    }

    private static func name(of call: RandomCall) -> String {
        (try? JSONSerialization.jsonObject(with: call.request.body ?? Data()) as? [String: String])?["name"] ?? ""
    }

    private func admitAll() {
        for (server, members) in world.servers { for (sub, member) in members where member.access == "waitlisted" { world.servers[server]?[sub]?.access = "active" } }
    }

    /// Every session signed in, with its token.
    private var sessions: [(account: CloudAccount, token: String)] = []

    /// The API lets `account`'s session go (run out, or revoked).
    private func retire(_ account: CloudAccount?) {
        if let account, let token = token(of: account) { world.ended.insert(token) }
    }

    private func token(of account: CloudAccount) -> String? { sessions.first { $0.account === account }?.token }

    /// A session the app let go (signed out, or replaced) is revoked at the API.
    private func revokeLetGo() {
        for (account, token) in sessions where account !== CloudScreens.account { world.ended.insert(token) }
    }

    private static let invite = CloudInvite(url: URL(string: "https://happybases.com/join#q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR")!)!

    // MARK: Settling

    private func fingerprint() -> String {
        let calls = net.calls.map { "\($0.id)\($0.returned ? "r" : "")\($0.answer == nil ? "" : "x")" }.joined(separator: ",")
        let stack = navigation.viewControllers.map { "\(ObjectIdentifier($0).hashValue)" }.joined(separator: ",")
        let stored = connections.accounts.map { "\($0.id)\($0.waitlisted == true)" }.joined(separator: ",")
        return "\(calls)|\(driver.screen)|\(stack)|\(driver.runner.holding)|\(stored)|\(connections.activeID ?? "")|\(CloudScreens.account.map { ObjectIdentifier($0).hashValue } ?? 0)|\(clock.pending)|\(CloudScreens.covers)"
    }

    /// Everything the last move set going has happened: nothing has
    /// changed for longer than the driver's own wait for a cover to go.
    private func settle() async {
        var last = fingerprint()
        var since = ContinuousClock.now
        let deadline = ContinuousClock.now + .seconds(5)
        while ContinuousClock.now < deadline {
            for _ in 0..<10 { await Task.yield() }
            try? await Task.sleep(for: .milliseconds(3))
            let now = fingerprint()
            if now != last || navigation.transitionCoordinator != nil {
                last = now
                since = .now
            } else if ContinuousClock.now - since > .milliseconds(70) {
                return
            }
        }
    }

    // MARK: The rules

    private struct Seen {
        var account: CloudAccount?
        var stored: [String: String]
        var active: String?
        var calls: Int
        var screen: String
        var waitlisted: Set<String>
    }

    /// What the store on disk holds: a fresh read of the registry and the
    /// credentials, as a restart would find them.
    private func stored() -> (servers: [String: String], waitlisted: Set<String>, active: String?) {
        let file = directory.appendingPathComponent(AgentConnectionStorage.fileName)
        // Nothing stored yet is the only reason there may be no file; anything else unreadable is a problem.
        var registry: AgentConnectionStorage.Registry?
        if FileManager.default.fileExists(atPath: file.path) {
            do { registry = try JSONDecoder().decode(AgentConnectionStorage.Registry.self, from: Data(contentsOf: file)) } catch {
                storeProblems.insert("the registry can't be read back: \(error)")
            }
        }
        var saved: [String: AgentConnectionCredentials] = [:]
        do { saved = try credentials.all() } catch { storeProblems.insert("the credentials can't be read back: \(error)") }
        var servers: [String: String] = [:]
        var waitlisted: Set<String> = []
        var members: Set<String> = []
        for connection in registry?.accounts ?? [] {
            // Exactly what was stored: every record with its sign-in, and no member twice.
            guard let credential = saved[connection.id] else {
                storeProblems.insert("a record with no sign-in: \(connection.id) \(connection.name)")
                continue
            }
            let server = credential.publicUrl ?? credential.address
            servers[connection.id] = server
            if connection.waitlisted == true { waitlisted.insert(connection.id) }
            if let member = credential.signIn?.userId, !members.insert("\(server) \(member)").inserted {
                storeProblems.insert("\(member) stored twice on \(server)")
            }
        }
        for id in saved.keys where registry?.accounts.contains(where: { $0.id == id }) != true {
            storeProblems.insert("a sign-in with no record: \(id)")
        }
        return (servers, waitlisted, registry?.activeID)
    }

    private func observe() -> Seen {
        let now = stored()
        return Seen(account: CloudScreens.account, stored: now.servers, active: connections.activeID, calls: net.calls.count,
                    screen: Self.name(driver.screen), waitlisted: now.waitlisted)
    }

    private func check(after kind: String, before: Seen) async {
        let now = stored()
        let account = CloudScreens.account
        // The server the flow opened in this move, if it did.
        let opened: CloudFlowServer? = if case .entered(let server) = driver.screen, before.screen != "entered" { server } else { nil }

        // Nothing stored is ever taken away, or made another server.
        for (id, server) in storedEver {
            guard let still = now.servers[id] else {
                problems.append("connection \(id) to \(server) was removed")
                continue
            }
            if still != server { problems.append("connection \(id) changed server: \(server) → \(still)") }
        }
        for (id, server) in now.servers { storedEver[id] = server }

        // Nothing is written while a sheet or the scanner covers the flow, but the invite's own join.
        let covered = !covers.isEmpty || !scanners.isEmpty
        if covered, kind != "uncover", kind != "unscan", kind != "back", kind != "close" {
            for (id, server) in now.servers where before.stored[id] == nil {
                // The invite's own screens (outside the model) join its server on their own.
                let invites = server.contains(world.invited.server) && navigation.viewControllers.contains { !driver.shows($0) && $0 !== start && !covers.contains($0) }
                if !invites { problems.append("\(server) stored while covered") }
            }
        }

        // Signed out only by a Back, Use another account or the invite's other email; or the session really ended.
        if let was = before.account, account == nil, !["back", "anotherAccount", "inviteJoin", "close"].contains(kind) {
            if let token = token(of: was), !world.ended.contains(token) {
                problems.append("\(was.subject ?? "?") signed out by \(kind), nobody pressed anything that does")
            }
        }

        // A server is made only by Create, or asked again under the same
        // account's new session after the old one's was refused.
        for call in net.calls[before.calls...] where call.what == "create" && kind != "submit" {
            let name = Self.name(of: call)
            let again = net.calls[..<call.id].contains { earlier in
                earlier.what == "create" && Self.name(of: earlier) == name && earlier.answer?.status == 401 && earlier.sentAs == call.sentAs
                    && RandomWorld.bearer(earlier.request) != RandomWorld.bearer(call.request)
            }
            if !again { problems.append("\(name) created as \(call.sentAs ?? "?") on \(kind), not by Create") }
        }

        problems += storeProblems.sorted()
        storeProblems = []

        // The same account signing in again keeps what the person typed, where they typed it.
        if kind == "signInAgainUnderInvite" || (kind == "signInElsewhere" && sub(of: before.account) == sub(of: account) && account != nil),
           let typed, let field = (typed.form as? CloudCreateViewController)?.field.text ?? (typed.form as? CloudWaitlistViewController)?.field.text,
           field.text ?? "" != typed.name || top !== typed.form {
            problems.append("the same account signing in again lost the name typed (\(typed.name))")
        }

        // The same account signing in again keeps the flow's screens: nothing starts again.
        if kind == "signInAgainUnderInvite" || (kind == "signInElsewhere" && sub(of: before.account) == sub(of: account) && account != nil),
           !["closed", "entered", "signedOut"].contains(before.screen), Self.name(driver.screen) != before.screen {
            problems.append("the same account signing in again moved the flow from \(before.screen) to \(Self.name(driver.screen))")
        }

        // A kept server is let off its waitlist on the phone only as the flow signs in to it, never by an answer held or dropped.
        for id in before.waitlisted where !now.waitlisted.contains(id) && now.servers[id] != nil && !enteredThisMove {
            problems.append("\(now.servers[id]!) let off the waitlist on \(kind), with no sign-in to it")
        }

        // A server someone else made, joined through the flow, is reported as a join.
        if let server = opened, server.kept == nil, server.server.name != world.invited.server, let sub = sub(of: account),
           let id = connections.activeID, before.stored[id] == nil, now.servers[id] != nil,
           world.servers[server.server.name]?[sub]?.made == false, !reportedJoins.contains(id) {
            problems.append("\(server.server.name), joined by \(sub), not reported as joined")
        }

        // The cover count is zero when nothing covers.
        if scanners.isEmpty, CloudScreens.covers != 0 { problems.append("\(CloudScreens.covers) covers counted with none up") }

        // What is on screen is the account's own: its servers, its email.
        if let list, list === driver.shown.last, case .servers(let listed) = list.state {
            guard let sub = sub(of: account) else {
                problems.append("a list shows with nobody signed in")
                return
            }
            let theirs = Set(world.servers(of: sub))
            for server in listed where !theirs.contains(server.server.name) {
                problems.append("\(sub)'s list shows \(server.server.name), not theirs")
            }
            if list.signedInAs != Strings.CloudConnect.signedInAs(world.emails[sub]!), list.signedInAs != Strings.CloudConnect.signedIn {
                problems.append("\(sub)'s list says \(list.signedInAs)")
            }
        }

        // "You're on the waitlist" only once the server is stored, waitlisted or let in.
        if let waitlist = top as? CloudWaitlistViewController, let reserved = waitlist.reserved, waitlist.titleLabel.string == Strings.CloudWaitlist.joinedTitle {
            let origin = world.origin(reserved.name)
            if !now.servers.values.contains(where: { $0.hasPrefix(origin) }) { problems.append("You're on the waitlist for \(reserved.name), not stored") }
        }

        // The server the flow opened is the one really selected, and it is stored; and the account's own.
        if let server = opened, server.kept == nil, before.active != connections.activeID {
            if let sub = sub(of: account), !world.servers(of: sub).contains(server.server.name) {
                problems.append("\(server.server.name) entered for \(sub), not theirs")
            }
        }
        // The server the flow opened is the one the app is really on, not only the one stored as current.
        if let server = opened, server.kept == nil {
            if case .agentConnection(let on) = context.account.state, on.id == connections.activeID {} else {
                problems.append("\(server.server.name) opened, but the app is on \(context.account.state)")
            }
        }
        if let server = opened, let active = connections.activeID {
            if now.servers[active].map({ !$0.hasPrefix(world.origin(server.server.name)) }) ?? true, server.kept == nil {
                problems.append("entered \(server.server.name), but \(now.servers[active] ?? "nothing") is open")
            }
        }

        // Each report at most once.
        if Set(reportedJoins).count != reportedJoins.count { problems.append("a join reported twice: \(reportedJoins)") }
        let made = net.calls.filter { $0.what == "create" && [200, 201].contains($0.answer?.status ?? 0) && $0.returned && !$0.lost }.count
        if reportedCreates > made { problems.append("\(reportedCreates) creates reported, \(made) made") }

        // The stack is the flow's when nothing covers it and it is still.
        if !covered, navigation.transitionCoordinator == nil, let top, driver.shows(top) {
            let fits: Bool = switch driver.screen {
            case .signedOut: top is CloudWelcomeViewController
            case .loading: top is CloudServersViewController || top is CloudWelcomeViewController || top is CloudSignInStep
            case .loadFailed, .list: top is CloudServersViewController
            case .naming, .creating: top is CloudCreateViewController || top is CloudWaitlistViewController
            // A handle just reserved keeps its form, spinning, until the server is kept.
            case .connecting, .entering, .keeping: top is CloudConnectingViewController || top is CloudWaitlistViewController
            case .failed: top is CloudConnectingViewController
            case .reserved: top is CloudWaitlistViewController
            case .banned: true
            case .closed, .entered: false
            }
            if !fits { problems.append("\(type(of: top)) on top for \(Self.name(driver.screen))") }
        }
        if driver.runner.holding { reached("branch.held") }
        if !driver.runner.holding, kind == "uncover" || kind == "unscan" || kind == "back" { reached("branch.released") }

        // Never stuck: with every call back and nothing covering, a waiting screen moves (given time for the driver's own waits).
        let stuck = { [self] in
            !covered && net.outstanding.isEmpty && !driver.runner.holding && driver.screen.waits != nil
                && !(top is CloudProfileViewController) && !navigation.viewControllers.contains { $0 is CloudInviteViewController || $0 is CloudSignInStep }
                && (top.map { driver.shows($0) } ?? false)
        }
        if stuck() {
            for _ in 0..<60 where stuck() { try? await Task.sleep(for: .milliseconds(50)) }
            if stuck() { problems.append("stuck on \(Self.name(driver.screen)) (ticket \(driver.screen.waits ?? -1)) with nothing outstanding; calls: \(net.calls.map { "\($0.what)#\($0.id)\($0.returned ? "" : "…")" })") }
        }
    }

    // MARK: The healthy end

    /// Covers put away, every call answered, the waiting member let in:
    /// the person reaches their server with no move but the next obvious
    /// tap, and every ticket was answered once.
    private func healthyEnd() async {
        for cover in scanners { cover.release() }
        scanners = []
        while let top, top !== start, !driver.shows(top) {
            if let index = covers.firstIndex(where: { $0 === top }) { covers.remove(at: index) }
            navigation.popViewController(animated: false)
            await settle()
        }
        covers = []
        let me = sub(of: CloudScreens.account) ?? "alex"
        for round in 0..<30 {
            // The member waiting is let in once their waitlist is on screen, and not before.
            if case .reserved = driver.screen { admitAll() }
            for call in net.outstanding { net.deliver(call) }
            await settle()
            if let active = connections.activeID, let server = stored().servers[active],
               world.servers(of: me).contains(where: { server.hasPrefix(world.origin($0)) }), {
                   switch driver.screen { case .closed, .entered: true; default: false }
               }(), !(top.map({ driver.shows($0) }) ?? false) {
                reached("branch.healthyEnd")
                break
            }
            let said: String
            switch driver.screen {
            case .closed, .entered:
                if top !== start { navigation.popToRootViewController(animated: false) }
                if CloudScreens.account == nil { CloudScreens.account = signIn(as: me) }
                navigation.pushViewController(CloudScreens.first(context: context), animated: false)
                said = "open"
            case .signedOut:
                if let welcome = top as? CloudWelcomeViewController {
                    let context = context!, account = signIn(as: me)
                    Task { await CloudScreens.signedIn(account, method: .email, context: context, from: welcome) }
                }
                said = "sign in"
            case .loadFailed, .failed:
                (top as? CloudStageViewController)?.primary.tapped()
                said = "try again"
            case .list:
                if let list, let row = rows(in: list).first { row.tapped() }
                said = "tap"
            case .naming:
                if let form, let field = field(of: form) {
                    field.text = "made\(seed)x\(round)"
                    field.sendActions(for: .editingChanged)
                    form.primary.tapped()
                }
                said = "make a server"
            case .reserved:
                NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
                said = "foreground"
            case .banned:
                navigation.popViewController(animated: false)
                said = "back"
            default:
                if let profile = top as? CloudProfileViewController {
                    profile.nameField.text.text = "Alex"
                    profile.edited()
                    profile.primary.tapped()
                    said = "profile"
                } else {
                    said = "wait"
                }
            }
            moves.append("end: \(said)")
            await settle()
        }
        guard let active = connections.activeID, let server = stored().servers[active] else {
            let profile = top as? CloudProfileViewController
            return problems.append("never reached a server: \(Self.name(driver.screen)), \(navigation.viewControllers.map { type(of: $0) }), holding \(driver.runner.holding), covered \(driver.covered), covers \(CloudScreens.covers), profile busy \(profile?.primary.isLoading ?? false) enabled \(profile?.primary.isEnabled ?? false) said \(profile?.toast.message ?? "-"), calls \(net.calls.map { "\($0.what)#\($0.id)\($0.returned ? "" : "…")" })")
        }
        if stored().active != active { problems.append("the server open isn't the one stored as open") }
        if !world.servers(of: me).contains(where: { server.hasPrefix(world.origin($0)) }) { problems.append("\(me) is on \(server), not theirs") }
        for (ticket, count) in issued where count == 1 && answered[ticket] == nil && dismissedAfter[ticket] != true {
            problems.append("ticket \(ticket) (\(issuedAs[ticket] ?? "?")) never answered")
        }
        if let form = top as? CloudCreateViewController, form.status.string == Strings.CloudConnect.checking { problems.append("Checking with nothing checking") }
    }
}
#endif
