#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit

private struct UsageParityOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct UsageParityNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server with desktop's usage work (`-screen usageParity`):
/// the team's Claude accounts and ChatGPT, the reader's own ChatGPT, each
/// account's windows (`/v0/account-usage`), and five people's last ten
/// weeks (`/v0/usage/members`), the reader an owner who sees them all.
private actor UsageParityServer: AgentTransport {
    private let now = Date().timeIntervalSince1970 * 1000
    /// The chat's account: on Steve's, unless `-pin` asks for another.
    private var requested: String?
    private let pin: String?

    init(pin: String? = nil) { self.pin = pin }

    private var chatAccount: String {
        let target = (requested ?? pin).map { #"{"connectionId":"claude-code","vendor":"claude-code","credentialId":"\#($0)"}"# } ?? "null"
        return #"{"current":{"connectionId":"claude-code","modelId":"anthropic/opus-5","account":{"vendor":"claude-code","credentialId":"c1","label":"Claude Code Steve","private":false,"ownerUserId":null}},"requested":\#(target)}"#
    }
    private func at(minutes: Double) -> Double { (now + minutes * 60_000).rounded() }

    private static let people = [("steve", "Steve Korshakov"), ("ada", "Ada Lovelace"), ("grace", "Grace Hopper"), ("linus", "Linus Pauling"), ("mae", "Mae Jemison")]

    private static let config = #"""
    {"config": {
        "defaults": {"providerId": "claude-code", "modelId": "anthropic/opus-5", "effort": "high", "permissionMode": "auto"},
        "models": {
          "anthropic/opus-5": {"name": "Opus 5", "efforts": ["low", "medium", "high"], "defaultEffort": "high", "serviceTiers": []},
          "openai/gpt-6.1-terra": {"name": "GPT-6.1 Terra", "efforts": ["low", "medium", "high"], "defaultEffort": "medium", "serviceTiers": []}},
        "providers": {
          "claude-code": {"name": "Claude", "type": "claude", "enabled": true, "models": [{"id": "anthropic/opus-5", "enabled": true}]},
          "codex": {"name": "ChatGPT", "type": "codex", "enabled": true, "models": [{"id": "openai/gpt-6.1-terra", "enabled": true}]}}
    }}
    """#

    private var providers: String {
        #"""
        {"providers":[
          {"id":"claude-code","name":"Claude Code","scope":"team","source":"tenant","vendors":["claude-code"],"models":["anthropic/opus-5"],"credentialCount":3,
           "credentials":[
             {"id":"c1","vendor":"claude-code","kind":"oauth","label":"Claude Code Steve","enabled":true,"state":"ready"},
             {"id":"c2","vendor":"claude-code","kind":"oauth","label":"Claude max (ada@acme.com)","enabled":true,"state":"ready"},
             {"id":"c3","vendor":"claude-code","kind":"oauth_token","label":"Claude Code Grace","enabled":true,"state":"invalid"}]},
          {"id":"codex","name":"ChatGPT","scope":"team","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.1-terra"],"credentialCount":1,
           "credentials":[{"id":"x1","vendor":"codex","kind":"oauth","label":"ChatGPT pro (ops@acme.com)","enabled":true,"state":"ready"}]},
          {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex","openai"],"models":["openai/gpt-6.1-terra"],"credentialCount":2,
           "credentials":[
             {"id":"p1","vendor":"codex","kind":"oauth","label":"Codex Steve","enabled":true,"state":"ready"},
             {"id":"p2","vendor":"openai","kind":"api_key","label":"OpenAI API key","enabled":true,"state":"ready"}]}
        ],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"claudeSignIn":true}}
        """#
    }

    private func window(_ id: String, _ used: Double, resetsIn minutes: Double) -> String {
        #"{"id":"\#(id)","durationMs":null,"utilization":\#(used),"resetsAt":\#(at(minutes: minutes))}"#
    }

    private func usage(_ connection: String) -> String? {
        switch connection {
        case "claude-code":
            return #"""
            {"providerId":"claude-code","sampledAt":\#(at(minutes: -2)),
             "pool":{"accounts":2,"utilization":61,"windows":[{"id":"weekly","utilization":61},{"id":"fiveHour","utilization":31},{"id":"fableWeekly","utilization":22}]},
             "accounts":[
               {"id":"c1","plan":"max","active":true,"metered":true,"windows":[\#(window("fiveHour", 42, resetsIn: 133)),\#(window("weekly", 81, resetsIn: 3 * 1440 + 312)),\#(window("fableWeekly", 30, resetsIn: 3 * 1440 + 312))]},
               {"id":"c2","plan":"max","active":true,"metered":true,"windows":[\#(window("fiveHour", 20, resetsIn: 47)),\#(window("weekly", 41, resetsIn: 5 * 1440 + 60)),\#(window("fableWeekly", 14, resetsIn: 5 * 1440 + 60))]},
               {"id":"c3","plan":null,"active":false,"metered":false,"windows":[]}]}
            """#
        case "codex":
            return #"{"providerId":"codex","sampledAt":\#(at(minutes: -5)),"pool":null,"accounts":[{"id":"x1","plan":"pro","active":true,"metered":true,"windows":[\#(window("fiveHour", 8, resetsIn: 200)),\#(window("weekly", 23, resetsIn: 2 * 1440))]}]}"#
        case "private":
            return #"{"providerId":"private","sampledAt":\#(at(minutes: -1)),"pool":null,"accounts":[{"id":"p1","plan":"plus","active":true,"metered":true,"windows":[\#(window("fiveHour", 66, resetsIn: 90)),\#(window("weekly", 92, resetsIn: 1440 + 600))]},{"id":"p2","active":true,"metered":false,"windows":[]}]}"#
        default: return nil
        }
    }

    /// Ten weeks of five people: busier on weekdays, Steve and Ada most.
    private var members: String {
        let zone = TimeZone.current
        let today = UsageDates.day(Date(), in: zone)
        var seed: UInt64 = 0x5EED_2026
        func random() -> Double {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407
            return Double(seed >> 11) / Double(1 << 53)
        }
        let weights = [1.0, 0.8, 0.45, 0.3, 0.15]
        let entries = Self.people.enumerated().map { index, person -> String in
            var days: [String] = []
            for date in UsageDates.span(from: UsageDates.adding(-69, to: today), through: today) {
                let weekend = UsageDates.weekday(date) >= 5
                guard random() < weights[index] * (weekend ? 0.35 : 0.9) else { continue }
                let messages = max(1, Int(random() * 30 * weights[index]))
                days.append(#"{"date":"\#(date)","messages":\#(messages),"tokens":\#(messages * Int(40_000 + random() * 90_000)),"byVendor":{}}"#)
            }
            return #"{"userId":"\#(person.0)","daily":[\#(days.joined(separator: ","))],"totals":{},"activeDays":\#(days.count),"lastActiveAt":\#(index == 4 ? "null" : String(at(minutes: -Double(index) * 1500)))}"#
        }
        return #"{"members":[\#(entries.joined(separator: ","))]}"#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        if let answer = ClusterChat.answer(method, path) { return ok(answer) }
        let route = path.split(separator: "?", maxSplits: 1).first.map(String.init) ?? path
        switch (method, route) {
        case ("GET", "/v0/bootstrap/desktop"): return ok(ClusterServer.bootstrap)
        case ("GET", "/v0/health"): return ok(#"{"ready":true,"capabilities":{"dailyUsage":true,"memberActivity":true}}"#)
        case ("GET", "/v0/permissions"):
            return ok(#"{"owner":true,"teams":["owners"],"granted":["content.write","providers.manage","providers.own","usage.view_server","config.manage","bots.manage"]}"#)
        case ("GET", "/v0/config"): return ok(Self.config)
        case ("GET", "/v0/cloud/providers"): return ok(providers)
        case ("GET", "/v0/usage"): return ok(#"{"providers":[]}"#)
        case ("GET", "/v0/usage/members"): return ok(members)
        case ("GET", let route) where route.hasSuffix("/account") && route.hasPrefix("/v0/agents/"): return ok(chatAccount)
        case ("PUT", let route) where route.hasSuffix("/account") && route.hasPrefix("/v0/agents/"):
            requested = body.flatMap { try? JSONValue.decode($0) }?["credentialId"]?.stringValue
            return ok(chatAccount)
        case ("DELETE", let route) where route.hasSuffix("/account") && route.hasPrefix("/v0/agents/"):
            requested = nil
            return ok(chatAccount)
        case ("GET", "/v0/users"):
            let users = Self.people.map { #"{"id":"\#($0.0)","name":"\#($0.1)"}"# }.joined(separator: ",")
            return ok(#"{"users":[\#(users)]}"#)
        case ("GET", let route) where route.hasPrefix("/v0/account-usage/"):
            if let answer = usage(String(route.dropFirst("/v0/account-usage/".count))) { return ok(answer) }
        default: break
        }
        return HTTP1Response(status: 404, headers: ["content-type": "application/json"], body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

/// Desktop's usage work on the phone, for screenshots (`-screen
/// usageParity`): `-open accounts` (Settings › Inference's groups, the
/// default), `usage` (Settings › Usage as each person's activity;
/// `-person ada` for one, `-tokens` to count tokens) or `chat` (a
/// conversation on the team's Claude accounts; `-picker` opens the model
/// list, `-picker accounts` the accounts under it; `-pin c2` has the chat
/// asked onto Ada's account). `-dark` is dark mode.
@MainActor
final class UsageParityHarness {
    private var account: AccountController?
    private var context: AppContext?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        func value(_ flag: String) -> String? {
            arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) && !arguments[$0 + 1].hasPrefix("-") ? arguments[$0 + 1] : nil }
        }
        let server = UsageParityServer(pin: value("-pin"))
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/usage-parity",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: UsageParityOffline(), connector: UsageParityNoSocket()
        )
        self.account = account
        do {
            let origin = HappyCloud.server(named: "acme")
            let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            let context = AppContext(account: account, variant: .development, version: "usage-parity")
            self.context = context
            guard let session = Session.session(for: connection.id, context: context) else { return }
            if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
            session.refreshPermissions()
            try? await Task.sleep(for: .seconds(1))
            let settings = UIViewController()
            settings.title = Strings.Settings.title
            settings.view.backgroundColor = UIColor(Palette.settingsGround)
            let navigation = UINavigationController(rootViewController: settings)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            navigation.navigationBar.prefersLargeTitles = false
            window.rootViewController = navigation
            window.layoutIfNeeded()
            switch value("-open") ?? "accounts" {
            case "usage":
                let page = TeamActivityViewController(session: session)
                navigation.pushViewController(page, animated: false)
                try? await Task.sleep(for: .seconds(1.5))
                if let person = value("-person") { page.select(person) }
                if arguments.contains("-tokens") { page.count(.tokens) }
            case "chat":
                let chat = ChatViewController(session: session, agentId: ClusterChat.agentId, title: "Chief of Staff", spaceId: nil, intro: nil)
                navigation.pushViewController(chat, animated: false)
                guard arguments.contains("-picker") else { break }
                try? await Task.sleep(for: .seconds(3))
                chat.agentInputCard(chat.card, didPress: .model)
                if value("-picker") == "accounts" {
                    try? await Task.sleep(for: .seconds(1))
                    chat.picker?.openSelectedAccounts()
                }
            default:
                navigation.pushViewController(ProvidersViewController(session: session), animated: false)
            }
        } catch {
            print("USAGE_PARITY error: \(error)")
        }
    }
}
#endif
