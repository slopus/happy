#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import UserNotifications

/// Happy Cloud's waitlist end to end, kept on disk between launches
/// (`-screen waitlistKeep`), against a stand-in for the accounts API and
/// the reserved server (`WaitlistCloud`), which answers as happy-cluster
/// does while a server is waitlisted: its token is issued, `/v0/server/access`
/// says `waitlisted`, and every member route, discovery's identity
/// included, is `403 server_waitlisted`.
///
/// First launch (nothing kept): the waitlist, a handle typed and Reserve
/// tapped with the keyboard up; once the server is kept it says `KEPT`.
/// A launch with it kept: the app itself (`AppCoordinator`), on the first
/// screen with Happy Cloud's tag, then Sign up, which is Happy Cloud's
/// sign-in and never the waitlist (`SIGN IN`), then the kept server's
/// waitlist as the switcher's row opens it (`WAITLIST`); with `-letIn` the
/// server says active, the app is brought back to the front, and the
/// server opens (`OPENED`). `-reset` forgets everything first.
/// Each step is said on stdout (`TOUR <step>`).
@MainActor
final class WaitlistHarness {
    private var coordinator: AppCoordinator?
    private var account: AccountController?

    init(window: UIWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private static var directory: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("waitlist-harness", isDirectory: true)
    }

    func say(_ step: String) { print("TOUR \(step)"); fflush(stdout) }

    nonisolated private static let launched = Date()
    /// Seconds since launch, for the lines that say when something was asked for (`-chatReads`).
    nonisolated static func clock() -> String { String(format: "%.1f", Date().timeIntervalSince(launched)) }

    private func open(window: UIWindow, arguments: [String]) async {
        if arguments.contains("-push") { WaitlistPushTaps.shared.install() }
        if arguments.contains("-reset") {
            try? FileManager.default.removeItem(at: Self.directory)
            UserDefaults(suiteName: "engineering.happy.announcements")?.removePersistentDomain(forName: "engineering.happy.announcements")
        }
        try? FileManager.default.createDirectory(at: Self.directory, withIntermediateDirectories: true)
        func value(_ flag: String) -> String? { arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
        // `-chatScript phone`: the onboarding chat played from the recorded
        // conversation, with its setup steps' cards; `-chatScript card -card
        // <gate> [-focus github|gitlab] -phase pending|working|done|skipped`:
        // one card in one phase. `-chatUpTo <n>` starts with the lines up to
        // the n-th said and `-chatHold` keeps the agent from going on;
        // `-stepWorking <gate>` shows that step's card working.
        var script: OnboardingChatScript?
        if let name = value("-chatScript") {
            let phase = value("-phase") ?? "pending"
            let lines = name == "card" ? OnboardingChatScript.card(step: value("-card") ?? "computer", focus: value("-focus"), phase: phase)
                : OnboardingChatScript.recording("onboarding-chat-" + name)
            let played = OnboardingChatScript(lines: lines, upTo: name == "card" ? lines.count - 1 : value("-chatUpTo").flatMap(Int.init),
                                              holds: arguments.contains("-chatHold"), avatar: arguments.contains("-happyAvatar") ? "happy" : "founder",
                                              pace: value("-chatPace").flatMap(Double.init) ?? (arguments.contains("-chatAuto") ? 3.4 : 1.4),
                                              old: arguments.contains("-chatOld"))
            script = played
            // `-phase waiting`: the person's part done, the card waiting on the computer.
            let working = value("-stepWorking") ?? (name == "card" && (phase == "working" || phase == "waiting") ? value("-card") ?? "computer" : nil)
            let host = ScriptStepHost(script: played, working: working, waits: phase == "waiting", holds: arguments.contains("-chatHold") || name == "card")
            CloudScreens.makeStepHost = { _ in host }
        }
        let cloud = WaitlistCloud(active: arguments.contains("-letIn"), script: script)
        // `-gates`: the server's onboarding, as the cluster harness takes it
        // (`profile:done,avatar,mobileApp`): its next step opens once let in.
        let daemon = ClusterServer(installed: !arguments.contains("-interview"), gates: arguments.firstIndex(of: "-gates").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil })
        // The already open account has finished onboarding. Only the newly
        // admitted server takes the steps provided by the fixture.
        let other = ClusterServer()
        let otherOrigin = HappyCloud.server(named: "acme")
        // Every member route but health refused while waitlisted, as happy-cluster's are.
        // Health answers any member, as the cluster's does.
        ClusterServer.gate = { path in
            func json(_ status: Int, _ body: String) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(body.utf8)) }
            if path == "/v0/health" { return json(200, #"{"ready":true,"version":{"protocol":40},"capabilities":{"vaults":true}}"#) }
            guard await !cloud.active else { return nil }
            return json(403, #"{"code":"server_waitlisted","error":"This server is on the wait list."}"#)
        }
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/waitlist-harness",
            credentialStore: InMemoryCredentialStore(), storeDirectory: Self.directory,
            agentConnectionCredentialStore: FileAgentCredentialStore(file: Self.directory.appendingPathComponent("credentials.json")),
            agentTransport: { $0.publicUrl == otherOrigin ? other : daemon }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }
        )
        self.account = account
        account.agentConnections.tokens = OAuthTokenClient(http: cloud)
        let context = AppContext(account: account, variant: .development, version: "waitlist-harness")
        // `-realSteps`: the cards do their steps for real against the stand-in
        // server's gates (`-gates`): Skip is its skip route, GitHub its plugin
        // sign-in, and a gate that turns done elsewhere (`-gateDone <gate>
        // -gateDoneAfter <s>`) turns its card done. The played chat is told
        // what the gates did, as the real one sees them itself.
        if arguments.contains("-realSteps"), let script {
            await daemon.serveGateEvents()
            // `-chatReads`: when the app leaves the front and comes back, beside the reads that follow.
            if arguments.contains("-chatReads") {
                for (name, what) in [(UIApplication.didEnterBackgroundNotification, "background"), (UIApplication.willEnterForegroundNotification, "foreground")] {
                    NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in print("TOUR APP \(what) t=\(Self.clock())"); fflush(stdout) }
                }
            }
            let host = BridgedStepHost(ClientStepHost(client: AgentClient(transport: daemon, token: "harness"), context: context, handle: "hello"), script: script)
            CloudScreens.makeStepHost = { _ in host }
            if let gate = value("-gateDone"), let seconds = value("-gateDoneAfter").flatMap(Double.init) {
                // `-gateQuiet`: done without its announcement, so nothing here hears of it until the next read.
                let quietly = arguments.contains("-gateQuiet")
                Task { try? await Task.sleep(for: .seconds(seconds)); await daemon.finishGate(gate, quietly: quietly); self.say("GATE DONE \(gate) t=\(Self.clock())") }
            }
            // `-dropStreamAfter <s>`: the step host's stream is lost then, and opened again.
            if let seconds = value("-dropStreamAfter").flatMap(Double.init) {
                Task { try? await Task.sleep(for: .seconds(seconds)); await daemon.dropStreams(); self.say("STREAM DROPPED t=\(Self.clock())") }
            }
        }
        await account.restore()
        func top() -> UIViewController? {
            var top = window.rootViewController
            while let next = top?.presentedViewController { top = next }
            return (top as? UINavigationController)?.topViewController ?? (top as? ShellViewController)?.phone.topViewController ?? top
        }
        func find(_ identifier: String, in view: UIView?) -> UIView? {
            guard let view else { return nil }
            if view.accessibilityIdentifier == identifier { return view }
            return view.subviews.lazy.compactMap { find(identifier, in: $0) }.first
        }
        let kept = account.agentConnections.waitlisted
        say("launch revoked=\(account.agentConnections.accounts.map(\.revoked)) refresh=\(account.agentConnections.accounts.map { account.agentConnections.credential(for: $0.id)?.signIn?.grant.refreshToken ?? "none" }) kept=\(kept.count) usable=\(account.agentConnections.usable.count) active=\(account.agentConnections.activeID ?? "none")")
        // `-home`: the app as it opens with the server kept, nothing driven:
        // home's notice once let in (`-letIn`), and push taps (`-push`).
        if !kept.isEmpty, arguments.contains("-home") {
            // `-other`: another server already open, whose home the notice shows on.
            if arguments.contains("-other") {
                let origin = otherOrigin
                let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r2", refreshUrl: HappyCloud.api + "/token", clientId: "happy", audience: origin + "/"), userId: "steve")
                let signedIn = ServerSignInFlow.SignedIn(origin: try! AgentOrigin(origin), record: record,
                                                         access: OAuthAccess(token: WaitlistCloud.token(for: origin + "/"), expiresAt: Date().addingTimeInterval(3600)))
                await account.setShowsAgentConnections(true)
                _ = try? await account.addServer(signedIn, open: true)
            }
            let coordinator = AppCoordinator(window: window, context: context)
            self.coordinator = coordinator
            WaitlistPushTaps.shared.coordinator = coordinator
            coordinator.start()
            // `-letInAfter <s>`: let in once the app has settled, still waitlisted.
            if let index = arguments.firstIndex(of: "-letInAfter"), let seconds = Double(arguments[index + 1]) {
                Task { try? await Task.sleep(for: .seconds(seconds)); await cloud.letIn(); self.say("LET IN") }
            }
            // `-tapLinkAfter <s>`: a `happy.cloud.link.v1` push's tap, routed as
            // `PushNotifications` routes it, without springboard.
            if let index = arguments.firstIndex(of: "-tapLinkAfter"), let seconds = Double(arguments[index + 1]) {
                Task {
                    try? await Task.sleep(for: .seconds(seconds))
                    let info: [AnyHashable: Any] = ["aps": ["alert": ["title": "@hello is ready for you!"]],
                                                    "body": ["kind": "happy.cloud.link.v1", "notificationId": "n1", "url": "https://happybases.com/servers/hello"]]
                    let tap = NotificationRouting.link(userInfo: info) ?? NotificationRouting.tap(fromData: NotificationRouting.data(userInfo: info, isRemote: true))
                    self.say("TAP \(tap)")
                    if case .link(let url) = tap { coordinator.open(url) }
                }
            }
            for second in 0..<12 {
                try? await Task.sleep(for: .seconds(1))
                say("HOME t=\(second) top=\(String(describing: type(of: top() ?? UIViewController()))) waitlisted=\(account.agentConnections.waitlisted.count) notice=\((find("announcement", in: window)?.isHidden == false)) access=\(await cloud.accessRequests)")
            }
            return say("done")
        }
        guard kept.isEmpty else {
            let coordinator = AppCoordinator(window: window, context: context)
            self.coordinator = coordinator
            coordinator.start()
            try? await Task.sleep(for: .seconds(3))
            say("start \(String(describing: type(of: top() ?? UIViewController())))")
            (find("start-toggle-cloud", in: window) as? UIControl)?.sendActions(for: .touchUpInside)
            try? await Task.sleep(for: .seconds(1))
            say("cloud")
            (find("start-button", in: window) as? UIControl)?.sendActions(for: .touchUpInside)
            try? await Task.sleep(for: .seconds(3))
            say("SIGN IN waitlistShown=\(top() is CloudWaitlistViewController) top=\(String(describing: type(of: top() ?? UIViewController())))")
            if let phone = (window.rootViewController as? ShellViewController)?.phone, let id = kept.first?.id {
                phone.popToRootViewController(animated: false)
                CloudScreens.presentWaitlist(for: id, context: context, over: phone)
            }
            try? await Task.sleep(for: .seconds(3))
            let waitlist = top() as? CloudWaitlistViewController
            say("WAITLIST shown=\(waitlist != nil) cloudRequests=\(await cloud.accountsRequests) access=\(await cloud.accessRequests)")
            // `-letInAfter <s>`: let in while the waitlist is in front; it
            // finds out by itself (every 5 s), no tap and no foreground.
            if let index = arguments.firstIndex(of: "-letInAfter"), let seconds = Double(arguments[index + 1]) {
                try? await Task.sleep(for: .seconds(seconds))
                await cloud.letIn()
                say("LET IN")
                for second in 0..<10 {
                    try? await Task.sleep(for: .seconds(1))
                    say("AFTER t=\(second) top=\(String(describing: type(of: top() ?? UIViewController()))) active=\(account.agentConnections.activeID ?? "none") waitlisted=\(account.agentConnections.waitlisted.count) access=\(await cloud.accessRequests)")
                }
                return say("done")
            }
            guard arguments.contains("-letIn") else { return say("done") }
            NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
            try? await Task.sleep(for: .seconds(4))
            say("OPENED revoked=\(account.agentConnections.accounts.map(\.revoked)) active=\(account.agentConnections.activeID ?? "none") waitlisted=\(account.agentConnections.waitlisted.count) top=\(String(describing: type(of: top() ?? UIViewController())))")
            try? await Task.sleep(for: .seconds(2))
            return say("done")
        }
        let cloudAccount = CloudAccount.preview(token: "harness", http: cloud)
        CloudScreens.account = cloudAccount
        // The connect flow itself, signed in: its list says servers start
        // on the waitlist and has none, so the handle's form is its screen.
        let driver = CloudScreens.driver(for: context)
        driver.makeFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        if arguments.contains("-interview") {
            // Use the app's shell so switching to the named account actually opens its gates.
            let coordinator = AppCoordinator(window: window, context: context)
            self.coordinator = coordinator
            coordinator.start()
            guard let phone = (window.rootViewController as? ShellViewController)?.phone else { return }
            for _ in 0..<100 where phone.topViewController == nil { try? await Task.sleep(for: .milliseconds(50)) }
            phone.pushViewController(driver.begin(), animated: false)
            // `-chatAuto`: the person's side of the recording, played through
            // the screen's own controls (an option's button, the composer, a
            // card's actions), saying `TOUR SHOT <name>` and holding still at
            // each moment for a screenshot, and `TOUR HOLD` with how far the
            // rows above moved when an answer was given (0 is none).
            if arguments.contains("-chatAuto"), let name = value("-chatScript") {
                await autoplay(OnboardingChatScript.recording("onboarding-chat-" + name), window: window, top: top)
                return
            }
            // `-chatComplete`: Complete tapped once it is offered, as a finger would.
            if arguments.contains("-chatComplete") {
                for _ in 0..<200 {
                    try? await Task.sleep(for: .milliseconds(100))
                    guard let complete = find("cloud-chat-complete", in: window) as? RoundButton else { continue }
                    try? await Task.sleep(for: .milliseconds(600))
                    complete.onTap?()
                    break
                }
            }
            return
        }
        let navigation = UINavigationController(rootViewController: StartViewController(context: context))
        navigation.pushViewController(driver.begin(), animated: false)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        for _ in 0..<40 where !(navigation.topViewController is CloudWaitlistViewController) { try? await Task.sleep(for: .milliseconds(250)) }
        guard let waitlist = navigation.topViewController as? CloudWaitlistViewController else { return say("no waitlist") }
        try? await Task.sleep(for: .seconds(1.5))
        say("open")
        waitlist.field.text.becomeFirstResponder()
        waitlist.field.text.text = "hello"
        waitlist.edited()
        try? await Task.sleep(for: .seconds(2.5))
        say("typed")
        waitlist.primary.tapped()
        for _ in 0..<40 where account.agentConnections.waitlisted.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
        try? await Task.sleep(for: .seconds(1.5))
        try? await Task.sleep(for: .seconds(3))
        say("KEPT revoked=\(account.agentConnections.accounts.map(\.revoked)) waitlisted=\(account.agentConnections.waitlisted.map { account.agentConnections.server(for: $0.id) ?? "?" }) active=\(account.agentConnections.activeID ?? "none") accounts=\(account.accounts.count)")
        try? await Task.sleep(for: .seconds(1))
        say("done")
    }
}

/// Taps on notifications, routed as the app's `PushNotifications` routes
/// them (the harness has no app delegate of its own): a link push
/// (`happy.cloud.link.v1`, top level or in Expo's `body`) opens its URL
/// through the coordinator.
@MainActor
final class WaitlistPushTaps: NSObject, UNUserNotificationCenterDelegate {
    static let shared = WaitlistPushTaps()
    weak var coordinator: AppCoordinator?

    /// Written when the app goes to the background, for a script to send its push then.
    static var readyFile: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("ready-for-push") }

    func install() {
        try? FileManager.default.removeItem(at: Self.readyFile)
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            try? Data().write(to: WaitlistPushTaps.readyFile)
        }
        UNUserNotificationCenter.current().delegate = self
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
            print("TOUR PUSH authorized=\(granted) \(String(describing: error))"); fflush(stdout)
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let tap = NotificationRouting.link(userInfo: info) ?? NotificationRouting.tap(fromData: NotificationRouting.data(userInfo: info, isRemote: true))
        print("TOUR PUSH TAP \(tap)"); fflush(stdout)
        guard case .link(let url) = tap else { return }
        await MainActor.run { _ = self.coordinator?.open(url) }
    }
}

/// Agent connection credentials in one file, so they outlast the launch.
private final class FileAgentCredentialStore: AgentConnectionCredentialStore, @unchecked Sendable {
    let file: URL
    private let lock = NSLock()
    init(file: URL) { self.file = file }
    private func read() -> [String: AgentConnectionCredentials] {
        (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode([String: AgentConnectionCredentials].self, from: $0) } ?? [:]
    }
    func all() throws -> [String: AgentConnectionCredentials] { lock.withLock { read() } }
    func save(_ credentials: AgentConnectionCredentials, id: String) throws {
        try lock.withLock { var all = read(); all[id] = credentials; try JSONEncoder().encode(all).write(to: file) }
    }
    func remove(id: String) throws {
        try lock.withLock { var all = read(); all[id] = nil; try JSONEncoder().encode(all).write(to: file) }
    }
}

/// The accounts API and the reserved server, answering as happy-cluster
/// does for a waitlisted server (or, `active`, one let in).
actor WaitlistCloud: HTTPTransport {
    private(set) var active: Bool
    private(set) var accountsRequests = 0
    private(set) var accessRequests = 0
    /// The handle is reserved: the account's list has its server.
    private var made = false
    private let script: OnboardingChatScript?
    init(active: Bool, script: OnboardingChatScript? = nil) { self.active = active; self.script = script }
    /// The operator lets the server in (`set_server_access active`).
    func letIn() { active = true }

    static func token(for audience: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": audience, "sub": "steve"]) + ".c2ln"
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let url = request.url.absoluteString, path = request.url.path
        func json(_ status: Int, _ body: String) -> HTTPResponse { HTTPResponse(status: status, body: Data(body.utf8), headers: ["Content-Type": "application/json"]) }
        let origin = HappyCloud.server(named: "hello")
        if url.hasPrefix(HappyCloud.api) {
            accountsRequests += 1
            // The same sign-in and workspace as the waitlist test, with the temporary
            // server about to be named and both setup suggestions on its last turn.
            if ProcessInfo.processInfo.arguments.contains("-interview") {
                let temporary = #"{"id":"s1","name":"new-abcdefghijklmnopqrstuvwxyz","url":"","role":"owner","onboarding_chat_open":true}"#
                switch (request.method, path) {
                case ("GET", "/v1/servers") where !made:
                    return json(200, #"{"servers":[],"server_waitlist":false,"onboarding_chat":true,"account":{"id":"a1","email":"alex@example.com"}}"#)
                case ("POST", "/v1/servers"):
                    return json(201, #"{"server":\#(temporary)}"#)
                case ("GET", "/v1/servers/s1/onboarding-chat") where script != nil, ("POST", "/v1/servers/s1/onboarding-chat/messages") where script != nil:
                    guard let script else { break }
                    let answer: Data
                    if request.method == "POST" {
                        answer = await script.send(try JSONDecoder().decode([String: String].self, from: request.body ?? Data()), server: temporary)
                    } else {
                        let query = URLComponents(url: request.url, resolvingAgainstBaseURL: false)?.queryItems ?? []
                        // `-chatReads`: each read of the chat as it is asked for, to see what starts one.
                        if ProcessInfo.processInfo.arguments.contains("-chatReads") {
                            print("TOUR READ after=\(query.first { $0.name == "after" }?.value ?? "-") wait=\(query.first { $0.name == "wait" }?.value ?? "-") t=\(WaitlistHarness.clock())"); fflush(stdout)
                        }
                        answer = await script.read(after: query.first { $0.name == "after" }?.value, wait: query.first { $0.name == "wait" }?.value.flatMap(Int.init) ?? 0, server: temporary)
                    }
                    return HTTPResponse(status: 200, body: answer, headers: ["Content-Type": "application/json"])
                case ("POST", "/v1/servers/s1/onboarding-chat/complete"):
                    // `-chatSlowComplete`: the server takes its time, so Complete is seen at work (a recording ends there).
                    if ProcessInfo.processInfo.arguments.contains("-chatSlowComplete") { try? await Task.sleep(for: .seconds(6)) }
                    made = true
                    return json(200, #"{"server":{"id":"s1","name":"hello","url":"\#(origin)/","role":"owner"}}"#)
                default: break
                }
            }
            switch (request.method, path) {
            case ("GET", "/v1/me"): return json(200, #"{"account":{"id":"a1","email":"alex@example.com"}}"#)
            // The list, the waitlist's setting and the account, in one answer.
            case ("GET", "/v1/servers"):
                let servers = made ? #"[{"id":"s1","name":"hello","url":"\#(origin)/","role":"owner"}]"# : "[]"
                return json(200, #"{"servers":\#(servers),"server_waitlist":true,"account":{"id":"a1","email":"alex@example.com"}}"#)
            case ("GET", "/v1/servers/availability"): return json(200, #"{"available":true}"#)
            case ("POST", "/v1/servers"):
                // Safe to repeat: the same server, 200 the second time.
                defer { made = true }
                return json(made ? 200 : 201, #"{"server":{"id":"s1","name":"hello","url":"\#(origin)/","role":"owner"}}"#)
            // The server's token, with a refresh token the API's /token renews.
            case ("POST", "/v1/servers/s1/token"), ("POST", "/token"):
                return json(200, #"{"access_token":"\#(Self.token(for: origin + "/"))","token_type":"Bearer","expires_in":3600,"refresh_token":"r1"}"#)
            default: return json(404, #"{"code":"not_found","error":"Not found"}"#)
            }
        }
        if url.hasPrefix(origin) {
            if path == "/v0/server/access" { accessRequests += 1; return json(200, active ? #"{"access":"active"}"# : #"{"access":"waitlisted"}"#) }
            if !active { return json(403, #"{"code":"server_waitlisted","error":"This server is on the wait list."}"#) }
            if path == "/v0/authentication" { return json(200, #"{"authenticated":true,"userId":"steve","methods":[]}"#) }
        }
        return json(404, #"{"code":"not_found","error":"Not found"}"#)
    }
}
#endif
