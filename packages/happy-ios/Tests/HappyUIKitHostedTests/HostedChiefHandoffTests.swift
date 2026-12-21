#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// Happy Cloud's token endpoint, as a phone renews its access. Nothing else answers.
private final class Tokens: HTTPTransport, @unchecked Sendable {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        guard "\(request.method) \(request.url.path)" == "POST /token" else { throw URLError(.notConnectedToInternet) }
        return HTTPResponse(status: 200, body: Data(#"{"token_type":"Bearer","access_token":"\#(Self.token(for: "acme"))","expires_in":3600}"#.utf8))
    }

    static func token(for name: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: name) + "/", "sub": "alex"]) + ".c2ln"
    }
}

/// A Happy Cloud server whose onboarding chat was just completed: setup is
/// finished, and the Chief of Staff's first prompt waits for `chief/start`.
private actor Server: AgentTransport {
    private(set) var asked: [String] = []
    private(set) var started = false
    /// The first `chief/start` is taken, but its answer never arrives.
    private var losesReply: Bool

    init(losesReply: Bool = false) { self.losesReply = losesReply }
    var starts: Int { asked.filter { $0 == "POST /v0/onboarding/chief/start" }.count }
    var completions: Int { asked.filter { $0 == "POST /v0/onboarding/complete" }.count }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true}"#.utf8))
        case "/v0/onboarding":
            return HTTP1Response(status: 200, body: Data(#"{"finished":true,"completed":true,"blocking":[],"gates":[],"desktopHandoff":{"state":"complete","required":false},"steps":{"chiefOfStaff":{"botId":"bot","agentId":"chief","canTalk":true,"started":\#(started)}}}"#.utf8))
        case "/v0/onboarding/chief/start":
            started = true
            if losesReply {
                losesReply = false
                throw URLError(.networkConnectionLost)
            }
            return HTTP1Response(status: 200, body: Data(#"{"agentId":"chief","messageId":null,"started":true}"#.utf8))
        default: return HTTP1Response(status: 200, body: Data("{}".utf8))
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// From the onboarding chat's Complete straight into the Chief of Staff's
/// conversation, started with nothing pressed or typed.
@MainActor
final class HostedChiefHandoffTests: XCTestCase {
    override func setUp() async throws {
        try await super.setUp()
        LegacyFonts.registerBundledFonts()
        let readPermission = OnboardingDriver.notificationPermission
        OnboardingDriver.notificationPermission = { .denied }
        addTeardownBlock { @MainActor in OnboardingDriver.notificationPermission = readPermission }
    }

    private struct App {
        let account: AccountController
        let context: AppContext
        let navigation: UINavigationController
        let window: UIWindow
        let coordinator: AppCoordinator
        @MainActor var connections: AgentConnections { account.agentConnections }
    }

    private func until(_ what: String, _ seconds: Double = 8, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)", file: file, line: line)
        throw CancellationError()
    }

    private func stack(in window: UIWindow) -> UINavigationController? {
        var queue = [window.rootViewController].compactMap { $0 }
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if let navigation = next as? UINavigationController { return navigation }
            queue += next.children
        }
        return nil
    }

    private func launch(_ server: Server) async throws -> App {
        let network = Tokens()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: network, connector: NoSockets())
        account.agentConnections.tokens = OAuthTokenClient(http: network)
        await account.agentConnections.setForeground(false)
        await account.restore()
        let context = AppContext(account: account, variant: .preview, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            for connection in account.agentConnections.accounts { Session.forget(connection.id) }
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let navigation = try XCTUnwrap(stack(in: window))
        try await until("a root") { !navigation.viewControllers.isEmpty }
        try await Task.sleep(for: .milliseconds(400))
        return App(account: account, context: context, navigation: navigation, window: window, coordinator: coordinator)
    }

    @discardableResult
    private func signedIn(to name: String, _ app: App) async throws -> String {
        let server = HappyCloud.server(named: name)
        let method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        let account = try await app.connections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                           access: .init(token: Tokens.token(for: name), expiresAt: .distantFuture), name: name.capitalized)
        return account.id
    }

    /// Opens the server as Complete does (`CloudScreens.enter`, `open`).
    private func completeChat(on server: Server) async throws -> App {
        let app = try await launch(server)
        let id = try await signedIn(to: "acme", app)
        OnboardingPresenter.joins[id] = .init(joined: true, profiled: false, revision: app.connections.signInRevision(for: id), chatted: true)
        try await app.account.switchAccount(to: id)
        return app
    }

    private func conversation(_ app: App) -> ChatViewController? {
        guard app.navigation.presentedViewController == nil else { return nil }
        return app.navigation.topViewController as? ChatViewController
    }

    func testTheConversationOpensAndStartsByItself() async throws {
        let server = Server()
        let app = try await completeChat(on: server)
        try await until("the Chief of Staff's conversation") { self.conversation(app) != nil }
        let (started, completions) = await (server.started, server.completions)
        XCTAssertTrue(started, "its first prompt was asked for")
        XCTAssertEqual(completions, 0, "the server finished onboarding with the chat")
    }

    /// The app left as the prompt goes: the server took it, the answer was
    /// lost, and coming back reads that the conversation has started.
    func testALostAnswerStillOpensTheConversation() async throws {
        let server = Server(losesReply: true)
        let app = try await completeChat(on: server)
        try await until("the first prompt sent") { await server.starts > 0 }
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: UIApplication.shared)
        try await until("the Chief of Staff's conversation") { self.conversation(app) != nil }
    }
}
#endif
