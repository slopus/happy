#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import UIKit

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

    private func say(_ step: String) { print("TOUR \(step)"); fflush(stdout) }

    private func open(window: UIWindow, arguments: [String]) async {
        if arguments.contains("-reset") { try? FileManager.default.removeItem(at: Self.directory) }
        try? FileManager.default.createDirectory(at: Self.directory, withIntermediateDirectories: true)
        let cloud = WaitlistCloud(active: arguments.contains("-letIn"))
        let daemon = ClusterServer()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/waitlist-harness",
            credentialStore: InMemoryCredentialStore(), storeDirectory: Self.directory,
            agentConnectionCredentialStore: FileAgentCredentialStore(file: Self.directory.appendingPathComponent("credentials.json")),
            agentTransport: { _ in daemon }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }
        )
        self.account = account
        account.agentConnections.tokens = OAuthTokenClient(http: cloud)
        let context = AppContext(account: account, variant: .development, version: "waitlist-harness")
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
        say("launch kept=\(kept.count) usable=\(account.agentConnections.usable.count) active=\(account.agentConnections.activeID ?? "none")")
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
            say("WAITLIST shown=\(waitlist != nil) cloudRequests=\(await cloud.accountsRequests)")
            guard arguments.contains("-letIn") else { return say("done") }
            NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
            try? await Task.sleep(for: .seconds(4))
            say("OPENED active=\(account.agentConnections.activeID ?? "none") waitlisted=\(account.agentConnections.waitlisted.count) top=\(String(describing: type(of: top() ?? UIViewController())))")
            try? await Task.sleep(for: .seconds(2))
            return say("done")
        }
        let cloudAccount = CloudAccount.preview(token: "harness", http: cloud)
        CloudScreens.account = cloudAccount
        let waitlist = CloudWaitlistViewController(context: context, account: cloudAccount, email: nil)
        waitlist.signsOutOnBack = true
        waitlist.makeFlow = { try ServerSignInFlow.cloud($0, http: cloud, makeTransport: { _ in daemon }) }
        let navigation = UINavigationController(rootViewController: StartViewController(context: context))
        navigation.pushViewController(waitlist, animated: false)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        window.rootViewController = navigation
        window.makeKeyAndVisible()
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
        say("KEPT waitlisted=\(account.agentConnections.waitlisted.map { account.agentConnections.server(for: $0.id) ?? "?" }) active=\(account.agentConnections.activeID ?? "none") accounts=\(account.accounts.count)")
        try? await Task.sleep(for: .seconds(1))
        say("done")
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
    let active: Bool
    private(set) var accountsRequests = 0
    init(active: Bool) { self.active = active }

    private static func token(for audience: String) -> String {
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
            switch (request.method, path) {
            case ("GET", "/v1/me"): return json(200, #"{"account":{"id":"a1","email":"alex@example.com"}}"#)
            case ("GET", "/v1/servers/availability"): return json(200, #"{"available":true}"#)
            case ("POST", "/v1/servers"): return json(201, #"{"server":{"id":"s1","name":"hello","url":"\#(origin)/","role":"owner"}}"#)
            // The server's token, with a refresh token the API's /token renews.
            case ("POST", "/v1/servers/s1/token"), ("POST", "/token"):
                return json(200, #"{"access_token":"\#(Self.token(for: origin + "/"))","token_type":"Bearer","expires_in":3600,"refresh_token":"r1"}"#)
            default: return json(404, #"{"code":"not_found","error":"Not found"}"#)
            }
        }
        if url.hasPrefix(origin) {
            if path == "/v0/server/access" { return json(200, active ? #"{"access":"active"}"# : #"{"access":"waitlisted"}"#) }
            if !active { return json(403, #"{"code":"server_waitlisted","error":"This server is on the wait list."}"#) }
            if path == "/v0/authentication" { return json(200, #"{"authenticated":true,"userId":"steve","methods":[]}"#) }
        }
        return json(404, #"{"code":"not_found","error":"Not found"}"#)
    }
}
#endif
