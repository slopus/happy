#if canImport(UIKit)
import Foundation
import HappyCore
import HappyStore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A `gen_ui` artifact a task holds, its version written by another task's
/// agent (`writer`): what its button is pressed into, what comes of it and
/// what marks it are the task's own agent's (`holder`), wherever the version
/// came from. A catalog artifact's are its writer's, as they always were.
@MainActor
final class HostedTaskCardTests: XCTestCase {
    /// Two chats, and the same card in the catalog (`shared`) and in a task (`holder`).
    private actor Server: AgentTransport {
        /// Which chat says what of which card.
        private var told: [String: [String]] = [:]
        private(set) var posted: [String] = []
        private(set) var asked: [String] = []
        private var installed = false

        func tell(_ agent: String, _ card: String, at: Int, failed: Bool = false) {
            let outcome = failed ? #"{"type":"failure","code":"no"}"# : #"{"type":"success","plugin":{"id":"linear","installationIds":["i1"]}}"#
            let id = "told-\(agent)-\(at)"
            told[agent, default: []].append(#"{"id":"\#(id)","role":"user","createdAt":\#(at),"status":"accepted","delivery":"queue","mode":null,"runId":"r1","content":[{"type":"text","text":"Linear is set up"}],"metadata":{"userId":"me","genUiAction":{\#(card),"version":1,"element":"plug","kind":"plugin","title":"Linear","userId":"me","at":\#(at),"messageId":"\#(id)","outcome":\#(outcome)}}}"#)
        }
        func install() { installed = true }
        /// Chats answer only once let: what is said in them comes after the card shows.
        private var held = false
        func hold(_ on: Bool) { held = on }

        private static let health = #"{"ready":true,"capabilities":{"plugins":true,"artifactSecretActions":true,"artifactActionResults":true}}"#
        private static let render = #"{"genuiRender":1,"compiler":"1.0.0","fallback":"Linear","root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["plug"]},"plug":{"type":"button","props":{"label":"Set up Linear","variant":"primary","action":{"type":"plugin","plugin":{"id":"linear"}}}}}}"#
        private static func task(_ id: String, _ about: String = "") -> String {
            #"{"id":"task-\#(id)","name":"\#(id)","status":"active","canEdit":true,"ownerUserId":"me"\#(about),"agent":{"id":"\#(id)","status":"idle","version":"1"\#(about)}}"#
        }
        private static let tasks = [task("writer"), task("holder", #","about":{"kind":"artifact","id":"holder","format":1}"#)].joined(separator: ",")
        private static let members = #"[{"taskId":"task-writer","orderKey":"a"},{"taskId":"task-holder","orderKey":"b"}]"#

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            let route = path.split(separator: "?").first.map(String.init) ?? path
            func ok(_ text: String, _ status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
            asked.append("\(method) \(route)")
            switch route {
            case "/v0/health": return ok(Self.health)
            case "/v0/config": return ok(#"{"config":{"featureFlags":["task_artifacts"]}}"#)
            case "/v0/bootstrap/desktop":
                return ok(#"{"cursor":"c1","profile":{"userId":"me","name":"Robin"},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"surfaces":[],"health":\#(Self.health),"tasks":[\#(Self.tasks)],"taskMemberships":\#(Self.members)}"#)
            case "/v0/tasks": return ok(#"{"tasks":[\#(Self.tasks)],"memberships":\#(Self.members)}"#)
            case "/v0/plugins":
                return ok(#"{"plugins":[{"id":"linear","name":"Linear","kind":"integration","description":"Issues.","version":"1.0.0","tools":[],"auth":{"required":false,"methods":[]}}]}"#)
            case "/v0/plugins/installations":
                return ok(#"{"canManage":true,"installations":[\#(installed ? #"{"id":"i1","plugin":"linear","pluginName":"Linear","ordinal":1,"label":null,"status":"active","reason":null,"authMethod":null,"toolPrefix":"plugin_linear_","available":true}"# : "")]}"#)
            default: break
            }
            for (base, card, id) in [("/v0/task-artifacts/holder", #""taskArtifactId":"holder""#, "holder"), ("/v0/artifacts/shared", #""artifactId":"shared""#, "shared")] where route.hasPrefix(base) {
                // As a real server's (`Fixtures/TaskArtifacts` of the core tests): no source is named.
                let by = #""source":null,"createdBy":{"kind":"agent","agentId":"writer","botId":null}"#
                switch route.dropFirst(base.count) {
                case "": return ok(#"{"artifact":{"id":"\#(id)","type":"gen_ui","title":"Linear","status":"active","latestVersion":1,"latestMajor":1,"latestMinor":0,"live":null,"canEdit":true,\#(by)}}"#)
                case "/versions/1", "/versions/latest":
                    let entry = #"{"path":"index.genui.json","mimeType":"application/json","size":2}"#
                    return ok(#"{"version":{"artifactId":"\#(id)","number":1,"major":1,"minor":0,"live":null,"title":"Linear","entry":\#(entry),"files":[\#(entry)],\#(by)}}"#)
                case "/versions/1/files/.genui/render.json": return ok(Self.render)
                case "/versions/1/actions" where method == "POST":
                    let sent = try body.map { try JSONValue.decode($0) }
                    posted.append(route)
                    return ok(#"{"action":{\#(card),"version":1,"element":"plug","kind":"plugin","title":"Linear","userId":"me","at":9000000000000,"messageId":"\#(sent?["messageId"]?.stringValue ?? "")","outcome":{"type":"success","plugin":{"id":"linear","installationIds":["i1"]}}}}"#, 201)
                default: return ok(#"{"error":"No such agent.","code":"not_found"}"#, 404)
                }
            }
            for agent in ["holder", "writer"] {
                if route == "/v0/agents/\(agent)" { return ok(#"{"agent":{"id":"\#(agent)","status":"idle","version":"1"}}"#) }
                if route == "/v0/agents/\(agent)/bootstrap" {
                    return ok(#"{"cursor":"c1","agent":{"id":"\#(agent)","status":"idle","version":"1"},"mode":{"providerId":"claude-code","modelId":"m","effort":"high","serviceTier":null,"permissionMode":"auto"},"pending":[],"slashCommands":[]}"#)
                }
                if route == "/v0/agents/\(agent)/messages" {
                    while held { try await Task.sleep(for: .milliseconds(20)) }
                    let said = told[agent] ?? []
                    return ok(#"{"hasMore":false,"runs":[\#(said.isEmpty ? "" : #"{"id":"r1","status":"completed","startedAt":1,"endedAt":2,"reason":"completed","messages":[\#(said.joined(separator: ","))]}"#)]}"#)
                }
            }
            return ok(#"{"code":"not_found"}"#, 404)
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
            let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
            open.append(continuation)
            return HTTP1Stream(status: 200, body: body)
        }
        private var open: [AsyncThrowingStream<Data, Error>.Continuation] = []
        func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
        func close() async { open.forEach { $0.finish() }; open = [] }
    }

    private struct Rig { let session: Session, navigation: UINavigationController }

    private func rig(_ server: Server) async throws -> Rig {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "task-card", credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
                                        agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let address = HappyCloud.server(named: "card-\(UUID().uuidString.prefix(8).lowercased())")
        let connection = try await account.agentConnections.addServer(AgentOrigin(address), signIn: ServerSignInRecord(method: HappyCloud.method(server: address), grant: OAuthGrant(clientId: "test"), userId: "me"),
                                                                      access: OAuthAccess(token: "test", expiresAt: nil), name: "Studio")
        NetworkPath.shared.force(true)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let navigation = UINavigationController(rootViewController: UIViewController())
        let scene = try await hostedActiveScene(), previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor [context] in
            _ = context
            window.isHidden = true
            previous?.makeKey()
            await session.engine.stop()
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        // Home is read while something shows it.
        let watch = session.watchHome { _ in }
        addTeardownBlock { @MainActor in watch.invalidate() }
        await session.engine.start()
        try await wait("home") { session.home.live && session.home.shows(.init(.artifact, "holder")) != nil }
        return Rig(session: session, navigation: navigation)
    }

    private func wait(_ what: String, line: UInt = #line, _ done: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(15)
        while await !done() {
            guard ContinuousClock.now < deadline else {
                XCTFail("timed out waiting for \(what)", line: line)
                throw CancellationError()
            }
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    private func openTask(_ rig: Rig) async throws -> GenUIBlockView {
        rig.navigation.pushViewController(ServerDocumentScreens.make(session: rig.session, ref: .init(.artifact, "holder"), name: "Linear"), animated: false)
        return try await block(rig)
    }

    private func block(_ rig: Rig) async throws -> GenUIBlockView {
        func find(_ view: UIView) -> GenUIBlockView? { (view as? GenUIBlockView) ?? view.subviews.lazy.compactMap(find).first }
        var found: GenUIBlockView?
        try await wait("the card") {
            found = rig.navigation.topViewController.flatMap { find($0.view) }
            return found?.built != nil && found?.runs?.host.submitsPlugins == true
        }
        return try XCTUnwrap(found)
    }

    /// `agent`'s chat, read as a screen of it reads it.
    private func read(_ agent: String, _ rig: Rig) async throws -> WarmChats.Chat {
        let held = rig.session.warm.hold(agent)
        addTeardownBlock { @MainActor in rig.session.warm.release(held.chat, token: held.token, opened: false) }
        try await wait("\(agent)'s chat") { held.chat.snapshot.loaded && held.chat.snapshot.synced }
        return held.chat
    }

    private static let task = #""taskArtifactId":"holder""#, catalog = #""artifactId":"shared""#

    func testAPressAndItsResultAreTheTasksOwnAgents() async throws {
        let server = Server()
        await server.install()
        let rig = try await rig(server)
        let writer = try await read("writer", rig), holder = try await read("holder", rig)
        let card = try await openTask(rig)
        XCTAssertEqual(card.interaction.answers.state("plug"), .none)
        card.interaction.activate("plug", .plugin(id: "linear"), group: nil)
        try await wait("the result") { card.interaction.answers.state("plug") == .done && !holder.snapshot.actionResults.isEmpty }
        let posted = await server.posted
        XCTAssertEqual(posted, ["/v0/task-artifacts/holder/versions/1/actions"])
        XCTAssertEqual(holder.snapshot.actionResults.map(\.card), [.version(.task("holder"), version: 1)])
        XCTAssertEqual(writer.snapshot.actionResults, [], "nothing is said in the writer's chat")
    }

    /// Opened with no chat read yet, as every phone opens it: the task's chat says what was done.
    func testItsButtonIsMarkedFromTheTasksChatWithoutOpeningIt() async throws {
        let server = Server()
        await server.tell("holder", Self.task, at: 5)
        let rig = try await rig(server)
        let card = try await openTask(rig)
        try await wait("the mark") { card.interaction.answers.state("plug") == .done }
        let asked = await server.asked
        XCTAssertFalse(asked.contains { $0.contains("/v0/agents/writer") }, "the writer is never asked for: \(asked)")
        XCTAssertNotNil(rig.session.warm.loaded("holder"))
    }

    /// On an iPad the card and its chat are side by side: one reading of the
    /// chat serves both, and a mark that comes late moves nothing.
    func testBesideItsChatTheyReadItOnceAndTheMarkMovesNothing() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "side by side")
        let server = Server()
        await server.install()
        await server.tell("holder", Self.task, at: 5)
        await server.hold(true)
        let rig = try await rig(server)
        let card = try await openTask(rig)
        let screen = try XCTUnwrap(rig.navigation.topViewController as? any ServerDocumentShowing), page = try XCTUnwrap(screen.server)
        page.openSidebar()
        XCTAssertTrue(page.isBeside)
        try await Task.sleep(for: .milliseconds(800))
        func frames(_ view: UIView) -> [CGRect] { [view.convert(view.bounds, to: nil)] + view.subviews.flatMap(frames) }
        let before = frames(card), size = card.built?.plan.size, panel = page.contentFrame(rig.navigation.view.bounds)
        XCTAssertEqual(card.interaction.answers.state("plug"), .none)

        await server.hold(false)
        try await wait("the mark") { card.interaction.answers.state("plug") == .done }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(frames(card), before)
        XCTAssertEqual(card.built?.plan.size, size)
        XCTAssertEqual(page.contentFrame(rig.navigation.view.bounds), panel)

        let asked = await server.asked
        for read in ["GET /v0/agents/holder/bootstrap", "GET /v0/agents/holder/messages"] {
            XCTAssertEqual(asked.filter { $0 == read }.count, 1, "\(read) of \(asked)")
        }
        let chat = rig.session.warm.hold("holder")
        defer { rig.session.warm.release(chat.chat, token: chat.token, opened: false) }
        XCTAssertEqual(chat.chat.snapshot.actionResults.count, 1)
        let ids = chat.chat.snapshot.items.map(\.id)
        XCTAssertEqual(ids.count, Set(ids).count, "nothing said twice")

        // Closed, the card still hears its chat.
        page.closeBeside()
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertEqual(card.interaction.answers.state("plug"), .done)
    }

    /// Every change of the panels is seen on its way: opened, drawn wider,
    /// closed; and a window too narrow for both dissolves from one to the other.
    func testThePanelsNeverJump() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "side by side")
        let rig = try await rig(Server())
        let card = try await openTask(rig)
        let page = try XCTUnwrap((rig.navigation.topViewController as? any ServerDocumentShowing)?.server)
        let before = PanelWidth.conversation.wanted
        PanelWidth.conversation.wanted = nil
        addTeardownBlock { @MainActor in PanelWidth.conversation.wanted = before }
        var content: UIView = card
        while let next = content.superview, next !== rig.navigation.topViewController?.view { content = next }

        /// The content's widths on screen as `change` is made.
        func widths(_ change: () -> Void) async throws -> (from: CGFloat, seen: [CGFloat], to: CGFloat) {
            let from = content.frame.width
            change()
            var seen: [CGFloat] = []
            let end = ContinuousClock.now + .milliseconds(700)
            while ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(12))
                seen.append(content.layer.presentation()?.frame.width ?? content.frame.width)
            }
            return (from, seen, content.frame.width)
        }
        func moved(_ what: String, _ change: () -> Void) async throws {
            let (from, seen, to) = try await widths(change)
            XCTAssertNotEqual(from, to, accuracy: 10, what)
            let between = seen.filter { $0 > min(from, to) + 1 && $0 < max(from, to) - 1 }
            XCTAssertGreaterThan(between.count, 3, "\(what): \(from) to \(to) by \(seen)")
            XCTAssertEqual(try XCTUnwrap(seen.last), to, accuracy: 0.5, what)
        }
        try await moved("opened") { page.openSidebar() }
        func find(_ view: UIView) -> UIView? { view.accessibilityIdentifier == "conversation-divider" ? view : view.subviews.lazy.compactMap(find).first }
        let line = try XCTUnwrap(find(rig.navigation.view))
        try await moved("wider") { line.accessibilityIncrement() }
        try await moved("closed") { page.closeBeside() }

        page.openSidebar()
        try await Task.sleep(for: .milliseconds(500))
        let window = try XCTUnwrap(rig.navigation.view.window), whole = window.frame
        func fades(_ what: String, width: CGFloat) async throws {
            window.frame.size.width = width
            try await wait(what) { rig.navigation.view.layer.animation(forKey: kCATransition) != nil }
            try await Task.sleep(for: .milliseconds(600))
        }
        try await fades("over it", width: 500)
        XCTAssertFalse(page.isBeside)
        try await fades("beside it", width: whole.width)
        XCTAssertTrue(page.isBeside)
    }

    /// The writer's chat marks nothing of the task's card, however new.
    func testTheWritersChatNeverMarksIt() async throws {
        let server = Server()
        await server.tell("holder", Self.task, at: 5)
        await server.tell("writer", Self.task, at: 9, failed: true)
        let rig = try await rig(server)
        _ = try await read("writer", rig)
        let card = try await openTask(rig)
        _ = try await read("holder", rig)
        try await wait("the mark") { card.interaction.answers.state("plug") == .done }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(card.interaction.answers.state("plug"), .done)
    }

    func testACatalogArtifactsStayItsWriters() async throws {
        let server = Server()
        await server.install()
        let rig = try await rig(server)
        let writer = try await read("writer", rig), holder = try await read("holder", rig)
        rig.navigation.pushViewController(ArtifactViewController(session: rig.session, artifact: Artifact(id: "shared", version: 1, type: "gen_ui", title: "Linear", followsLatest: true)), animated: false)
        let card = try await block(rig)
        card.interaction.activate("plug", .plugin(id: "linear"), group: nil)
        try await wait("the result") { card.interaction.answers.state("plug") == .done && !writer.snapshot.actionResults.isEmpty }
        let posted = await server.posted
        XCTAssertEqual(posted, ["/v0/artifacts/shared/versions/1/actions"])
        XCTAssertEqual(writer.snapshot.actionResults.map(\.card), [.version(.catalog("shared"), version: 1)])
        XCTAssertEqual(holder.snapshot.actionResults, [])
    }

    func testTheWritersChatMarksACatalogArtifact() async throws {
        let server = Server()
        await server.tell("writer", Self.catalog, at: 5)
        let rig = try await rig(server)
        _ = try await read("writer", rig)
        rig.navigation.pushViewController(ArtifactViewController(session: rig.session, artifact: Artifact(id: "shared", version: 1, type: "gen_ui", title: "Linear", followsLatest: true)), animated: false)
        let card = try await block(rig)
        try await wait("the mark") { card.interaction.answers.state("plug") == .done }
    }
}
#endif
