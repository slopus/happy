#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A server that shared a Space, an automaton ("auto", its conversation
/// "bot") and a folder ("plans") with the person; anything else is 404.
private actor ShareServer: AgentTransport {
    static let space = "spaceboard0000000000000a"
    let instanceId: String
    private let spaces: Bool
    private(set) var reads: [String] = []
    private(set) var seen: [String] = []
    /// The items asked to join the sidebar's space, visits aside.
    private(set) var opens: [String] = []
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    init(instanceId: String, spaces: Bool) { self.instanceId = instanceId; self.spaces = spaces }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        reads.append(path)
        func ok(_ text: String, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8))
        }
        let missing = ok(#"{"code":"not_found","error":"Not found"}"#, 404)
        let health = #"{"ready":true,"instanceId":"\#(instanceId)","version":{"protocol":40},"capabilities":{"spaces":\#(spaces),"shares":true,"sidebarLayout":true,"sidebarFolders":true,"sidebarFolderShares":true}}"#
        let agent = #"{"id":"bot","status":"idle","version":"1"}"#
        switch path.split(separator: "?")[0] {
        case "/v0/bootstrap/desktop":
            return ok(#"{"cursor":"c1","profile":{"userId":"me","name":"Me","photo":null},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"surfaces":[],"tasks":[{"id":"t","name":"In the folder","ownerUserId":"me","status":"active","version":"1","agent":{"id":"c","status":"idle","version":"1"}}],"taskMemberships":[{"taskId":"t"}],"health":\#(health)}"#)
        case "/v0/health":
            return ok(health)
        case "/v0/automata":
            return ok(#"{"automata":[{"id":"auto","name":"Nightly","agentId":"bot"}]}"#)
        case "/v0/sidebar":
            func shared(_ item: String) -> String { #""shared":{"byUserId":"ann","at":1000,"new":\#(!seen.contains(item)),"title":"Shared"}"# }
            return ok(#"{"revision":\#(3 + seen.count),"spaces":[{"id":"home","name":"Home","orderKey":"a","widgets":[]}],"entries":[{"spaceId":"home","item":"folder:plans","widgetId":null,"orderKey":"a",\#(shared("folder:plans"))},{"spaceId":"home","item":"automaton:auto","widgetId":null,"orderKey":"b",\#(shared("automaton:auto"))},{"spaceId":"home","item":"space:\#(Self.space)","widgetId":null,"orderKey":"c",\#(shared("space:" + Self.space))}],"hidden":[],"folders":[{"id":"plans","name":"Plans","items":["task:t"],"createdBy":"ann","revision":1,"shared":true}]}"#)
        case "/v0/sidebar/entries/open":
            let asked = body.flatMap { try? JSONValue.decode($0) }
            if asked?["spaceId"]?.stringValue != nil, let item = asked?["item"]?.stringValue, item.hasPrefix("folder:") { opens.append(item) }
            return missing
        case "/v0/shares/seen":
            let item = body.flatMap { try? JSONValue.decode($0) }?["item"]?.stringValue ?? "?"
            seen.append(item)
            return ok(#"{"item":"\#(item)","changed":true}"#)
        case "/v0/agents/bot":
            return ok(#"{"agent":\#(agent)}"#)
        case "/v0/agents/bot/bootstrap":
            return ok(#"{"agent":\#(agent),"pending":[],"slashCommands":[]}"#)
        case "/v0/agents/bot/messages":
            return ok(#"{"hasMore":false,"hasMoreBefore":false,"hasMoreAfter":false,"runs":[]}"#)
        case "/v0/spaces/\(Self.space)/versions/latest":
            return ok(#"{"space":{"id":"\#(Self.space)","title":"Board","type":"html","ownerUserId":"ann","version":"42a9e04d-42be-4c15-88ed-dc466cb11ccc","publishedVersion":2,"draftVersion":null,"joined":false,"sharing":{"kind":"users","userIds":[]}},"version":{"number":2,"title":"Board","spaceId":"\#(Self.space)","entryPath":"index.html","files":[{"path":"index.html","mimeType":"text/html","size":5}]}}"#)
        default:
            return missing
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }

    func reset() async {}
    func close() async { streams.forEach { $0.finish() } }
}

/// A tapped share (`AppCoordinator.openShare(fromNotification:)`) in the
/// app's own window: what was shared opens as its sidebar row opens it, on
/// its own member's connection, and home stands in for what can't.
@MainActor
final class HostedSharePushTests: XCTestCase {
    private static let acme = "k3x9q2m7p0a4b8c1d5e6f7g2", globex = "z3x9q2m7p0a4b8c1d5e6f7g2"
    private static let gone = "spacegone00000000000000a"

    private struct App {
        var account: AccountController
        var coordinator: AppCoordinator
        var window: UIWindow
        var servers: [String: ShareServer]
        @MainActor var shell: ShellViewController { window.rootViewController as! ShellViewController }
        @MainActor var chat: ChatViewController? { shell.topViewController as? ChatViewController }
        @MainActor var space: SpaceViewController? { shell.presentedViewController as? SpaceViewController }
        @MainActor var atHome: Bool { shell.agentHome != nil && shell.stack.count == 1 && shell.presentedViewController == nil && shell.stackTransition == nil }
        @MainActor var shown: String? { account.agentConnections.accounts.first { $0.id == account.agentConnections.activeID }?.instanceId }
        func server(_ name: String = "acme") -> ShareServer { servers[HappyCloud.server(named: name)]! }
    }

    private func share(_ target: CloudShareNotification.Target, user: String = "me", instance: String = acme) -> CloudShareNotification {
        .init(instanceId: instance, userId: user, target: target)
    }

    private func until(_ what: String, seconds: Double = 8, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        let held = await condition()
        XCTAssertTrue(held, "never: \(what)", file: file, line: line)
    }

    /// As `HostedMentionPushTests.app`: signed in to Acme, shown, and
    /// Globex, or to nothing. `tapped`: a tap that launched the app.
    private func app(signedIn: Bool = true, spaces: Bool = true, tapped: CloudShareNotification? = nil) async throws -> App {
        let servers = [HappyCloud.server(named: "acme"): ShareServer(instanceId: Self.acme, spaces: spaces),
                       HappyCloud.server(named: "globex"): ShareServer(instanceId: Self.globex, spaces: spaces)]
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            agentTransport: { servers[$0.publicUrl ?? ""] ?? ShareServer(instanceId: "", spaces: false) },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: NoSockets())
        if signedIn {
            var ids: [String] = []
            for (name, instance) in [("acme", Self.acme), ("globex", Self.globex)] {
                let origin = HappyCloud.server(named: name)
                ids.append(try await account.agentConnections.addServer(AgentOrigin(origin),
                    signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "test"), userId: "me"),
                    access: OAuthAccess(token: "test", expiresAt: nil), name: name, instanceId: instance).id)
            }
            try await account.switchAccount(to: ids[0])
            let made = ids
            addTeardownBlock { @MainActor in made.forEach { Session.forget($0) } }
        }
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: AppContext(account: account, variant: .preview, version: "test"))
        coordinator.start()
        if let tapped { coordinator.openShare(fromNotification: tapped) }
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let app = App(account: account, coordinator: coordinator, window: window, servers: servers)
        if tapped == nil {
            try await until("the first screen") { signedIn ? app.shell.agentHome != nil : app.shell.topViewController != nil }
            try await Task.sleep(for: .milliseconds(600))
        }
        return app
    }

    private func home(_ app: App) -> HomeSnapshot? {
        app.account.agentConnections.activeID.flatMap { Session.session(for: $0, context: AppContext(account: app.account, variant: .preview, version: "test")) }?.home
    }

    /// Home, and it stays there. `over`: a conversation was open, which
    /// beside the sidebar (an iPad) stays in the main panel.
    private func settledHome(_ app: App, over: Bool = false, file: StaticString = #filePath, line: UInt = #line) async throws {
        if over, app.shell.isExpanded {
            try await Task.sleep(for: .milliseconds(700))
            XCTAssertTrue(app.shell.agentHome?.viewIfLoaded?.window != nil && app.shell.presentedViewController == nil && app.shell.stack.count == 2, "\(app.shell.stack)", file: file, line: line)
            return
        }
        try await until("home", file: file, line: line) { app.atHome }
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertTrue(app.atHome, "it stays on home: \(app.shell.stack), \(String(describing: app.shell.presentedViewController))", file: file, line: line)
    }

    func testASpaceOpensAndIsNotOpenedTwice() async throws {
        let app = try await app()
        app.coordinator.openShare(fromNotification: share(.space(ShareServer.space)))
        try await until("the Space") { app.space?.title == "Board" }
        let space = app.space
        try await until("marked seen") { await app.server().seen == ["space:" + ShareServer.space] }
        app.coordinator.openShare(fromNotification: share(.space(ShareServer.space)))
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(app.space === space)
    }

    func testATapThatLaunchedTheAppWaitsForTheAccounts() async throws {
        let app = try await app(tapped: share(.space(ShareServer.space)))
        try await until("the Space") { app.space?.title == "Board" }
    }

    func testAnAutomatonOpensItsConversation() async throws {
        let app = try await app()
        app.coordinator.openShare(fromNotification: share(.automaton("auto", agentId: "bot")))
        try await until("its conversation") { app.chat?.shownAgentId == "bot" }
        try await until("marked seen") { await app.server().seen == ["automaton:auto"] }
        let chat = app.chat
        app.coordinator.openShare(fromNotification: share(.automaton("auto", agentId: "bot")))
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(app.chat === chat)
        XCTAssertEqual(app.shell.stack.count, 2, "no second copy")
    }

    func testAFolderShowsHomeWithItUnfoldedAndSeen() async throws {
        let app = try await app()
        try await until("the sidebar") { self.home(app)?.arrangement?.folders.first?.id == "plans" }
        let session = try XCTUnwrap(app.account.agentConnections.activeID.flatMap { Session.session(for: $0, context: AppContext(account: app.account, variant: .preview, version: "test")) })
        await session.engine.arrangement.folderFold("plans", collapsed: true)
        // Over a conversation: home comes back.
        app.coordinator.openShare(fromNotification: share(.automaton("auto", agentId: "bot")))
        try await until("a conversation") { app.chat != nil && app.shell.stackTransition == nil }
        app.coordinator.openShare(fromNotification: share(.folder("plans")))
        try await settledHome(app, over: true)
        try await until("unfolded") { self.home(app)?.arrangement?.collapsed == [] }
        try await until("marked seen") { await app.server().seen.contains("folder:plans") }
        let opens = await app.server().opens
        XCTAssertEqual(opens, [], "it stands there already")
    }

    func testAFoldersTapThatLaunchedTheApp() async throws {
        let app = try await app(tapped: share(.folder("plans")))
        try await settledHome(app)
        try await until("marked seen") { await app.server().seen == ["folder:plans"] }
    }

    func testWhatIsGoneOrUnknownIsHome() async throws {
        let app = try await app()
        app.coordinator.openShare(fromNotification: share(.space(Self.gone)))
        try await until("asked for") { await app.server().reads.contains { $0.contains(Self.gone) } }
        try await settledHome(app)
        app.coordinator.openShare(fromNotification: share(.automaton("lost", agentId: "lost")))
        try await until("asked for") { await app.server().reads.contains { $0.contains("/agents/lost") } }
        try await settledHome(app)
        app.coordinator.openShare(fromNotification: share(.folder("lost")))
        try await until("asked for") { await app.server().opens == ["folder:lost"] }
        try await settledHome(app)
        let opens = await app.server().opens, asked = await app.server().reads.filter { $0.contains(Self.gone) }.count
        XCTAssertEqual(opens, ["folder:lost"], "asked once")
        XCTAssertLessThanOrEqual(asked, 2)
        // Over a conversation, a kind of item this app doesn't know.
        app.coordinator.openShare(fromNotification: share(.automaton("auto", agentId: "bot")))
        try await until("a conversation") { app.chat != nil && app.shell.stackTransition == nil }
        app.coordinator.openShare(fromNotification: share(.home))
        try await settledHome(app, over: true)
        let seen = await app.server().seen
        XCTAssertEqual(seen, ["automaton:auto"], "nothing that didn't open is seen")
    }

    func testAServerWithoutSpacesIsHome() async throws {
        let app = try await app(spaces: false, tapped: share(.space(ShareServer.space)))
        try await until("live") { self.home(app)?.live == true }
        try await Task.sleep(for: .seconds(1))
        try await settledHome(app)
    }

    func testAnotherServersShareSwitchesToIt() async throws {
        let app = try await app()
        app.coordinator.openShare(fromNotification: share(.folder("plans"), instance: Self.globex))
        try await until("marked seen there") { await app.server("globex").seen == ["folder:plans"] }
        XCTAssertEqual(app.shown, Self.globex)
        app.coordinator.openShare(fromNotification: share(.space(ShareServer.space)))
        try await until("the Space") { app.space?.title == "Board" }
        XCTAssertEqual(app.shown, Self.acme)
        app.coordinator.openShare(fromNotification: share(.home, instance: Self.globex))
        try await until("the other home") { app.shown == Self.globex }
        try await settledHome(app)
        let seen = await app.server().seen
        XCTAssertFalse(seen.contains("folder:plans"), "never said to another login")
    }

    func testNoMatchingConnectionOpensNothing() async throws {
        let app = try await app()
        let page = UIViewController()
        app.shell.present(page, animated: false)
        app.coordinator.openShare(fromNotification: share(.folder("plans"), user: "someone-else"))
        app.coordinator.openShare(fromNotification: share(.home, instance: "y3x9q2m7p0a4b8c1d5e6f7g2"))
        try await Task.sleep(for: .seconds(1))
        XCTAssertTrue(app.shell.presentedViewController === page, "what is shown stays")
        XCTAssertEqual(app.shown, Self.acme)
    }

    func testSignedOutOpensNothing() async throws {
        let app = try await app(signedIn: false)
        let first = app.shell.topViewController
        app.coordinator.openShare(fromNotification: share(.space(ShareServer.space)))
        try await Task.sleep(for: .seconds(1))
        XCTAssertTrue(app.shell.topViewController === first)
        XCTAssertNil(app.shell.presentedViewController)
    }
}
#endif
