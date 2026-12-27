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

/// A server with a plain task ("plain"), a document's ("doc") and one whose
/// conversation the person may no longer read ("lost"). A conversation is
/// 60 runs, of which a page holds the newest 20: "a5" is only in its window.
private actor MentionServer: AgentTransport {
    let instanceId: String
    private(set) var reads: [String] = []
    init(instanceId: String) { self.instanceId = instanceId }
    /// The reads of the newest runs wait until let go.
    private var holding = false
    private(set) var waiting = 0
    func holdNewest(_ holding: Bool) { self.holding = holding }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        reads.append(path)
        func ok(_ text: String, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8))
        }
        let missing = ok(#"{"code":"not_found","error":"Not found"}"#, 404)
        let about = #""about":{"kind":"document","id":"doc","format":1}"#
        func agent(_ id: String) -> String { #"{"id":"\#(id)","status":"idle","version":"1"\#(id == "doc" ? "," + about : "")}"# }
        let parts = path.split(separator: "?")[0].split(separator: "/").map(String.init)
        if path == "/v0/bootstrap/desktop" {
            let tasks = ["plain", "doc"].map { #"{"id":"task-\#($0)","name":"\#($0)","ownerUserId":"me","status":"active","version":"1","agent":\#(agent($0))\#($0 == "doc" ? "," + about : "")}"# }
            return ok(#"{"cursor":"c1","profile":{"userId":"me","name":"Me","photo":null},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"surfaces":[],"tasks":[\#(tasks.joined(separator: ","))],"taskMemberships":[{"taskId":"task-plain"},{"taskId":"task-doc"}],"health":{"ready":true,"instanceId":"\#(instanceId)","version":{"protocol":40},"capabilities":{"taskDrafts":true}}}"#)
        }
        if path == "/v0/config" {
            return ok(#"{"config":{"taskContentKinds":[{"kind":"document","format":1}],"featureFlags":["\#(ServerDocument.featureFlag)"]}}"#)
        }
        guard parts.count >= 3, parts[1] == "agents", ["plain", "doc", "other"].contains(parts[2]) else { return missing }
        let id = parts[2]
        if parts.count == 3 { return ok(#"{"agent":\#(agent(id))}"#) }
        if parts[3] == "bootstrap" { return ok(#"{"agent":\#(agent(id)),"pending":[],"slashCommands":[]}"#) }
        guard method == "GET", parts[3] == "messages", parts.count == 4 else { return missing }
        let query = Dictionary(uniqueKeysWithValues: (URLComponents(string: "http://x" + path)?.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        if query["around"] == nil, query["before"] == nil, query["after"] == nil, holding {
            waiting += 1
            defer { waiting -= 1 }
            while holding { try await Task.sleep(for: .milliseconds(5)) }
        }
        var range = 40..<60
        if let around = query["around"] {
            guard around.first == "a", let n = Int(around.dropFirst()), (0..<60).contains(n) else { return missing }
            range = max(0, n - 10)..<min(60, n + 11)
        } else if let before = query["before"].flatMap({ Int($0.dropFirst()) }) {
            range = max(0, before - 20)..<before
        } else if let after = query["after"].flatMap({ Int($0.dropFirst()) }) {
            range = min(60, after + 1)..<min(60, after + 21)
        }
        let runs = range.map { n in
            #"{"id":"r\#(n)","status":"completed","startedAt":\#(n * 1000),"endedAt":\#(n * 1000 + 500),"reason":"completed","messages":[{"id":"a\#(n)","role":"agent","createdAt":\#(n * 1000),"metadata":{},"content":[{"type":"text","text":"Message \#(n), with a few words to it."}]}]}"#
        }
        return ok(#"{"hasMore":\#(range.lowerBound > 0),"hasMoreBefore":\#(range.lowerBound > 0),"hasMoreAfter":\#(range.upperBound < 60),"runs":[\#(runs.joined(separator: ","))]}"#)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

/// A tapped mention (`AppCoordinator.openMention(fromNotification:)`) in the
/// app's own window: its conversation opens at the message, on its own
/// member's connection, from a closed app and over any screen.
@MainActor
final class HostedMentionPushTests: XCTestCase {
    private static let acme = "k3x9q2m7p0a4b8c1d5e6f7g2", globex = "z3x9q2m7p0a4b8c1d5e6f7g2"

    private struct App {
        var account: AccountController
        var coordinator: AppCoordinator
        var window: UIWindow
        var servers: [String: MentionServer]
        @MainActor var shell: ShellViewController { window.rootViewController as! ShellViewController }
        @MainActor var top: UIViewController? { shell.topViewController }
        @MainActor var chat: ChatViewController? { shell.topViewController as? ChatViewController }
    }

    private func mention(_ agent: String, _ message: String, user: String = "me", instance: String = acme) -> CloudMentionNotification {
        .init(instanceId: instance, userId: user, agentId: agent, messageId: message, notificationId: "n")
    }

    private func until(_ what: String, seconds: Double = 8, file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), "never: \(what)", file: file, line: line)
    }

    /// Signed in to Acme, shown, and Globex, or to nothing. `tapped`: a tap
    /// that launched the app, handed over before the accounts are read.
    private func app(signedIn: Bool = true, tapped: CloudMentionNotification? = nil) async throws -> App {
        let servers = [HappyCloud.server(named: "acme"): MentionServer(instanceId: Self.acme), HappyCloud.server(named: "globex"): MentionServer(instanceId: Self.globex)]
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            agentTransport: { servers[$0.publicUrl ?? ""] ?? MentionServer(instanceId: "") },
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
        if let tapped { coordinator.openMention(fromNotification: tapped) }
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let app = App(account: account, coordinator: coordinator, window: window, servers: servers)
        if tapped == nil {
            if signedIn {
                try await until("home") { app.shell.agentHome != nil }
            } else {
                try await until("the first screen") { app.top != nil }
            }
            try await Task.sleep(for: .milliseconds(600))
        }
        return app
    }

    /// `message`'s row stands whole within the transcript on screen.
    private func shows(_ message: String, in chat: ChatViewController) -> Bool {
        chat.loadViewIfNeeded()
        func rows(_ view: UIView) -> [AgentChatRowView] { (view as? AgentChatRowView).map { [$0] } ?? view.subviews.flatMap(rows) }
        return rows(chat.view).contains { row in
            let identity = "chat:row:\(message)"
            guard row.row.identity == identity || row.row.identity.hasPrefix(identity + ":"), row.window != nil else { return false }
            let frame = row.convert(row.bounds, to: chat.view)
            return frame.minY >= chat.view.safeAreaInsets.top - 1 && frame.maxY <= chat.view.bounds.maxY
        }
    }

    private func opened(_ app: App, _ agent: String, _ message: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        try await until("\(agent)'s conversation", file: file, line: line) { app.chat?.shownAgentId == agent }
        try await until("\(message) on screen", file: file, line: line) { app.chat.map { self.shows(message, in: $0) } == true }
    }

    func testATapThatLaunchedTheAppWaitsForTheAccounts() async throws {
        let app = try await app(tapped: mention("plain", "a5"))
        try await opened(app, "plain", "a5")
        XCTAssertTrue(app.shell.stack.first === app.shell.agentHome)
        XCTAssertEqual(app.shell.stack.count, 2)
    }

    func testATapOnHomeAndThenInThatConversation() async throws {
        let app = try await app()
        app.coordinator.openMention(fromNotification: mention("plain", "a55"))
        try await opened(app, "plain", "a55")
        // The conversation on screen moves to the next one's message, however far back.
        let chat = app.chat
        app.coordinator.openMention(fromNotification: mention("plain", "a5"))
        try await opened(app, "plain", "a5")
        XCTAssertTrue(app.chat === chat)
        XCTAssertEqual(app.shell.stack.count, 2, "no second copy")
        // Another conversation's opens over it.
        app.coordinator.openMention(fromNotification: mention("other", "a50"))
        try await opened(app, "other", "a50")
    }

    /// Coming to the front, the app asks for the newest runs again; here
    /// they land once the mention shows, which stays where it is. On an iPad
    /// the messages around it hardly fill the screen, so the list rests on
    /// its foot, and used to follow the newest away from the mention.
    func testTheNewestRunsLandingAfterwardsLeaveTheMentionOnScreen() async throws {
        let app = try await app()
        let server = app.servers[HappyCloud.server(named: "acme")]!
        app.coordinator.openMention(fromNotification: mention("plain", "a55"))
        try await opened(app, "plain", "a55")
        await server.holdNewest(true)
        app.coordinator.openMention(fromNotification: mention("plain", "a5"))
        try await opened(app, "plain", "a5")
        let id = try XCTUnwrap(app.account.agentConnections.activeID)
        let session = try XCTUnwrap(Session.session(for: id, context: AppContext(account: app.account, variant: .preview, version: "test")))
        await session.engine.spaces.externalResync(loadSidebar: false)
        let deadline = ContinuousClock.now + .seconds(5)
        while await server.waiting == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
        let waiting = await server.waiting
        XCTAssertGreaterThan(waiting, 0, "the newest runs are on their way")
        await server.holdNewest(false)
        try await Task.sleep(for: .seconds(1))
        XCTAssertTrue(app.chat.map { shows("a5", in: $0) } == true, "the mention left the screen")
    }

    func testAMessageGoneOpensTheConversationAtItsNewest() async throws {
        let app = try await app()
        app.coordinator.openMention(fromNotification: mention("plain", "gone"))
        try await opened(app, "plain", "a59")
        let reads = await app.servers[HappyCloud.server(named: "acme")]?.reads ?? []
        XCTAssertTrue(reads.contains { $0.contains("around=gone") })
    }

    func testAnotherServersMentionSwitchesToIt() async throws {
        let app = try await app()
        app.coordinator.openMention(fromNotification: mention("plain", "a5", instance: Self.globex))
        try await opened(app, "plain", "a5")
        let connections = app.account.agentConnections
        XCTAssertEqual(connections.accounts.first { $0.id == connections.activeID }?.instanceId, Self.globex)
        let reads = await app.servers[HappyCloud.server(named: "acme")]?.reads ?? []
        XCTAssertFalse(reads.contains { $0.hasPrefix("/v0/agents/plain/messages") }, "never asked of another login")
    }

    func testNoMatchingConnectionOpensNothing() async throws {
        let app = try await app()
        let active = app.account.agentConnections.activeID
        let page = UIViewController()
        app.shell.present(page, animated: false)
        app.coordinator.openMention(fromNotification: mention("plain", "a5", user: "someone-else"))
        app.coordinator.openMention(fromNotification: mention("plain", "a5", instance: "y3x9q2m7p0a4b8c1d5e6f7g2"))
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(app.shell.stack.count, 1)
        XCTAssertTrue(app.shell.presentedViewController === page, "what is shown stays")
        XCTAssertEqual(app.account.agentConnections.activeID, active)
    }

    func testSignedOutOpensNothing() async throws {
        let app = try await app(signedIn: false)
        let first = app.top
        app.coordinator.openMention(fromNotification: mention("plain", "a5"))
        try await Task.sleep(for: .seconds(1))
        XCTAssertTrue(app.top === first, "\(String(describing: app.top))")
        XCTAssertEqual(app.shell.stack.count, 1)
    }

    func testAConversationNoLongerReadableSaysSo() async throws {
        let app = try await app()
        app.coordinator.openMention(fromNotification: mention("lost", "a5"))
        try await until("the conversation") { app.chat?.shownAgentId == "lost" }
        func placeholder(_ view: UIView) -> UIView? { view.accessibilityIdentifier == "chat-not-found" ? view : view.subviews.lazy.compactMap(placeholder).first }
        try await until("that it could not be loaded") { app.chat.flatMap { placeholder($0.view) }?.isHidden == false }
    }

    /// The document stays under its chat, which opens at the message.
    func testADocumentsMentionOpensItsChatAtTheMessage() async throws {
        let app = try await app()
        app.coordinator.openMention(fromNotification: mention("doc", "a5"))
        try await opened(app, "doc", "a5")
        try await until("the document under it") { app.shell.stack.count == 3 && (app.shell.stack[1] as? any ServerDocumentShowing)?.server?.ref.id == "doc" }
        let chat = app.chat
        app.coordinator.openMention(fromNotification: mention("doc", "a55"))
        try await opened(app, "doc", "a55")
        XCTAssertTrue(app.chat === chat)
        XCTAssertEqual(app.shell.stack.count, 3)
    }
}
#endif
