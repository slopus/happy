#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

private struct ClientToolsOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct ClientToolsNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server with client tools as happy-cluster's
/// `docs/client-tools.md` has them. Once the app registered its tools, it
/// calls them one after another, each once the one before is over, and
/// tells `log` what it heard.
private actor ClientToolsServer: AgentTransport {
    /// `-calls page,link,…`, each by its name here.
    static let calls: [String: (tool: String, arguments: String, confirm: Bool, attended: Bool)] = [
        "view": ("get_current_view", "{}", false, true),
        "peek": ("get_current_view", "{}", true, false),
        "page": ("open_web_page", #"{"url":"https://example.com/releases/2026/launch-checklist?from=agent"}"#, true, true),
        "unattended": ("open_web_page", #"{"url":"https://example.com/nightly"}"#, true, false),
        "link": ("open_link", #"{"url":"happy://agents/launch-agent"}"#, false, true),
        "settings": ("switch_tab", #"{"tab":"settings"}"#, false, true),
        "inbox": ("switch_tab", #"{"tab":"inbox"}"#, false, true),
        "home": ("switch_tab", #"{"tab":"home"}"#, false, true),
        "draft": ("create_draft", #"{"text":"Ship on Monday at 10.","agentId":"launch-agent"}"#, false, true),
        "newtask": ("create_draft", #"{"text":"Write the changelog for Monday."}"#, false, true),
        "askdraft": ("create_draft", #"{"text":"Ship on Monday at 10.","agentId":"launch-agent"}"#, true, false),
    ]

    private static let bootstrap = #"""
    {"cursor":"cursor-1","profile":{"userId":"steve","name":"Steve"},"userSettings":[],"projects":[],"workspaces":[],
     "bots":[{"id":"cos","name":"Happy","systemKey":"chief_of_staff","status":"active","agent":{"id":"cos-agent","workspaceId":"cos-w","status":"idle"}}],
     "tasks":[{"id":"launch","name":"Plan the launch","ownerUserId":"steve","status":"active","agent":{"id":"launch-agent","workspaceId":"w1","status":"idle"}}],
     "taskMemberships":[{"taskId":"launch"}],"surfaces":[],
     "health":{"ready":true,"capabilities":{"clientTools":true,"inbox":true}}}
    """#

    private let script: [String]
    private let log: @Sendable (String) -> Void
    private var stream: AsyncThrowingStream<Data, Error>.Continuation?
    private var started = false
    private var over: [String: CheckedContinuation<Void, Never>] = [:]
    /// The call under way, which every registration's answer lists.
    private var open: (id: String, json: String)?

    init(script: [String], log: @escaping @Sendable (String) -> Void) {
        self.script = script
        self.log = log
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        let json = body.flatMap { try? JSONValue.decode($0) }
        if path == "/v0/bootstrap/desktop" { return ok(Self.bootstrap) }
        if path == "/v0/permissions" { return ok(#"{"granted":["content.write"]}"#) }
        if path == "/v0/health" { return ok(#"{"ok":true,"capabilities":{"clientTools":true}}"#) }
        if path.hasPrefix("/v0/client-tools/streams/") {
            let tools = json?["tools"]?.arrayValue ?? []
            log("registered:\(tools.count)")
            if !tools.isEmpty, !started {
                started = true
                Task { await run() }
            }
            return ok(#"{"handle":"ios-3f2a","calls":[\#(open?.json ?? "")]}"#)
        }
        if path.hasPrefix("/v0/client-tools/calls/") {
            let parts = path.split(separator: "/").map(String.init), id = parts[3]
            if parts.last == "status" {
                log("\(id):\(json?["status"]?.stringValue ?? "?")")
            } else {
                let detail = json?["error"]?.stringValue ?? json?["result"].flatMap { try? $0.encoded() }.map { String(decoding: $0, as: UTF8.self) } ?? ""
                log("\(id):\(json?["outcome"]?.stringValue ?? "?") \(detail)")
                if open?.id == id { open = nil }
                over.removeValue(forKey: id)?.resume()
            }
            return HTTP1Response(status: 204, body: Data())
        }
        if path.contains("/messages") { return ok(Self.transcript) }
        if path.prefix(while: { $0 != "?" }).hasSuffix("/agents/launch-agent/bootstrap") {
            return ok(#"{"agent":{"id":"launch-agent","workspaceId":"w1","status":"idle"},"pending":[],"slashCommands":[]}"#)
        }
        return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }

    private func run() async {
        for (index, name) in script.enumerated() {
            try? await Task.sleep(for: .seconds(2))
            guard let call = Self.calls[name] else { continue }
            let id = "\(name)\(index)"
            await withCheckedContinuation { done in
                over[id] = done
                let json = #"{"id":"\#(id)","agentId":"cos-agent","tool":"\#(call.tool)","arguments":\#(call.arguments),"confirm":\#(call.confirm),"attended":\#(call.attended),"confirmMs":120000,"timeoutMs":15000,"createdAt":\#(Date().timeIntervalSince1970 * 1_000)}"#
                open = (id, json)
                stream?.yield(Data("event: client_tool.call\ndata: {\"call\":\(json)}\n\n".utf8))
            }
        }
        log("done")
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        stream = continuation
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"streamId\":\"stream-tools\",\"daemonId\":\"daemon-1\",\"connectedAt\":\(Date().timeIntervalSince1970 * 1_000)}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }

    func reset() async {}
    func close() async {}

    private static let transcript = #"""
    {"hasMore":false,"runs":[{"id":"r1","status":"completed","startedAt":1000,"endedAt":2000,"reason":"completed","messages":[
      {"id":"u1","role":"user","createdAt":1,"metadata":{},"status":"accepted","delivery":"queue","runId":"r1","mode":{"providerId":"claude","modelId":"opus","effort":"medium","serviceTier":null,"permissionMode":"auto"},"content":[{"type":"text","text":"What's left before Monday's launch?"}]},
      {"id":"m1","role":"agent","createdAt":2,"metadata":{},"content":[{"type":"text","text":"Three things: the changelog, the store screenshots, and a note to support."}]}]}]}
    """#
}

/// Agents' tools in the whole app (`-screen clientTools`): `-calls` lists
/// what the server asks for, in order (`ClientToolsServer.calls`); `-dark`
/// for dark mode. What the server heard is the value of the element
/// `client-tools-log`, and Documents/client-tools.txt.
@MainActor
final class ClientToolsHarness {
    private var account: AccountController?
    private var coordinator: AppCoordinator?
    private let label = UILabel(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    private var lines: [String] = []

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func heard(_ line: String) {
        lines.append(line)
        label.accessibilityValue = lines.joined(separator: "\n")
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("client-tools.txt")
        try? lines.joined(separator: "\n").write(to: file, atomically: true, encoding: .utf8)
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let index = arguments.firstIndex(of: "-calls").map { $0 + 1 }
        let script = index.flatMap { arguments.indices.contains($0) ? arguments[$0] : nil } ?? "page"
        ClientToolPermissions.shared.forget("acme")
        let server = ClientToolsServer(script: script.split(separator: ",").map(String.init)) { [weak self] line in Task { @MainActor in self?.heard(line) } }
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/client-tools",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: ClientToolsOffline(), connector: ClientToolsNoSocket()
        )
        self.account = account
        account.agentConnections.environment = UserEnvironmentSource(deviceId: { "harness-device" }, current: { .current(kind: .phone) })
        do {
            let origin = HappyCloud.server(named: "acme")
            let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            ClientToolPermissions.shared.forget(connection.id)
            try await account.switchAccount(to: connection.id)
            if arguments.contains("-dark") { account.localSettings.themePreference = .dark }
            let coordinator = AppCoordinator(window: window, context: AppContext(account: account, variant: .development, version: "client-tools"))
            self.coordinator = coordinator
            coordinator.start()
            if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
            label.isAccessibilityElement = true
            label.accessibilityIdentifier = "client-tools-log"
            window.addSubview(label)
        } catch {
            heard("error: \(error)")
        }
    }
}
#endif
