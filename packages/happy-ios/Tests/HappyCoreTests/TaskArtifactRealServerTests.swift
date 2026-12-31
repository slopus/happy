import Foundation
import HappyTestSupport
@testable import HappyCore
import HappyWire
import XCTest

/// Task artifacts as a real happy-cluster answered them: what one saved
/// while desktop ran against it (`Fixtures/TaskArtifacts`, each a request
/// with its response, or an event as it came down the stream), read by the
/// code the app reads it with.
final class TaskArtifactRealServerTests: XCTestCase {
    private static let page = "h5wqay2se39ut9fxr62b3t1s", card = "zck8ko5e2e7qz0pno1ae4yj6"

    struct Saved: Sendable {
        var name: String, method: String, path: String, sent: JSONValue?, status: Int, headers: [String: String], body: JSONValue
        /// What came over the wire: a file's text, or JSON.
        var bytes: Data { body == .null ? Data() : body.stringValue.map { Data($0.utf8) } ?? (try! JSONEncoder().encode(body)) }
        var response: HTTP1Response { HTTP1Response(status: status, headers: headers, body: bytes) }
        /// The answer's head, as a page's proxy reads it.
        var head: Data { Data("HTTP/1.1 \(status) Status\r\n\(headers.map { "\($0): \($1)\r\n" }.joined())\r\n".utf8) }
    }

    private static func json(_ name: String) throws -> JSONValue {
        let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures/TaskArtifacts"), name)
        return try JSONValue.decode(Data(contentsOf: url))
    }

    private static func saved(_ name: String) throws -> Saved {
        let file = try json(name), request = try XCTUnwrap(file["request"]), response = try XCTUnwrap(file["response"])
        return Saved(name: name, method: try XCTUnwrap(request["method"]?.stringValue), path: try XCTUnwrap(request["path"]?.stringValue), sent: request["body"],
                     status: Int(try XCTUnwrap(response["status"]?.numberValue)), headers: (response["headers"]?.objectValue ?? [:]).compactMapValues(\.stringValue), body: response["body"] ?? .null)
    }

    /// Gives back what was saved for a request, and nothing for one the server never got.
    private actor Server: AgentTransport {
        private let answers: [String: Saved]
        private let more: [String: JSONValue]
        private(set) var asked: [String] = []
        private(set) var sent: JSONValue?
        private var stream: AsyncThrowingStream<Data, Error>.Continuation?

        init(_ names: [String] = [], more: [String: JSONValue] = [:]) throws {
            answers = Dictionary(try names.map(TaskArtifactRealServerTests.saved).map { ("\($0.method) \($0.path)", $0) }) { $1 }
            self.more = more
        }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            asked.append("\(method) \(path)")
            if method == "POST" { sent = try body.map { try JSONValue.decode($0) } }
            if let saved = answers["\(method) \(path)"] { return saved.response }
            let route = path.split(separator: "?").first.map(String.init) ?? path
            if let value = more[route] { return HTTP1Response(status: 200, body: try JSONEncoder().encode(value)) }
            return HTTP1Response(status: 404, body: Data(#"{"error":"No such route.","code":"not_found"}"#.utf8))
        }
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
            let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
            stream = continuation
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"\(TaskArtifactRealServerTests.start)\",\"streamId\":\"s1\",\"resumed\":true,\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8))
            return .init(status: 200, body: body)
        }
        func emit(_ event: JSONValue) throws {
            stream?.yield(Data("id: \(event["cursor"]?.stringValue ?? "")\nevent: message\ndata: ".utf8) + (try JSONEncoder().encode(event)) + Data("\n\n".utf8))
        }
        func browserConnection() async throws -> any BrowserStream { throw PairingError.unavailable }
        func close() async {}
    }

    /// Before the first event saved, in the server's own order.
    private static let start = "01a2c73f-d000-7000-8000-000000000000"

    private static func client(_ server: Server) -> AgentClient { AgentClient(transport: server, token: "t", signsIn: true, cluster: true) }

    private static func source(_ saved: Saved) -> ArtifactSource { .task(String(saved.path.split(separator: "/")[2])) }

    // MARK: What it is, and its versions

    func testEveryTypesArtifactIsRead() async throws {
        for type in ["document", "gen_ui", "html", "image", "image_series", "markdown"] {
            let name = "artifact-\(type)", saved = try Self.saved(name), client = Self.client(try Server([name]))
            let artifact = try await client.artifact(Self.source(saved))
            XCTAssertEqual(artifact["type"]?.stringValue, type)
            XCTAssertTrue(TaskArtifact.types.contains(type), "shown, not a plain task")
            XCTAssertEqual(artifact["latestVersion"]?.numberValue.flatMap(Int.init(exactly:)), type == "image_series" ? 1 : 2, type)
        }
    }

    func testEveryVersionIsRead() async throws {
        let entries = ["document": "", "gen_ui": "index.genui.json", "html": "index.html", "image": "poster.png", "image_series": "chart.png", "markdown": "index.md"]
        for name in entries.keys.sorted().flatMap({ $0 == "image_series" ? ["version-latest-\($0)"] : ["version-1-\($0)", "version-latest-\($0)"] }) {
            let saved = try Self.saved(name), source = Self.source(saved), latest = name.contains("latest"), type = String(name.split(separator: "-").last!)
            let version = try await Self.client(try Server([name])).artifactVersion(source, version: latest ? nil : 1)
            XCTAssertEqual(version.number, latest && type != "image_series" ? 2 : 1, name)
            let entry = try XCTUnwrap(version.entry, name)
            if let path = entries[type], !path.isEmpty { XCTAssertEqual(entry.path, path, name) }
            XCTAssertTrue(version.files.contains(entry), name)
            XCTAssertNil(version.live, name)
            XCTAssertEqual(version.createdBy?.kind, "agent", name)
            XCTAssertFalse(version.files.contains { $0.path == GenUIRenderDocument.path }, "not listed; read by its path")
            if type.hasPrefix("image") {
                XCTAssertFalse(version.files.isEmpty, name)
                for file in version.files {
                    XCTAssertGreaterThan(file.preview?.width ?? 0, 0, name)
                    XCTAssertNotNil(try XCTUnwrap(file.thumbhash.flatMap(StickerPlaceholder.image)), name)
                }
            }
        }
        // Written by another task's agent: said by its ID, and never the card's own.
        let version = try await Self.client(try Server(["version-latest-gen_ui"])).artifactVersion(.task(Self.card), version: nil)
        XCTAssertNotEqual(version.origin, Self.card)
    }

    func testItsFilesAreRead() async throws {
        let file = try Self.saved("file")
        let text = try await Self.client(try Server(["file"])).artifactFile(Self.source(file), version: 2, path: "index.md")
        XCTAssertEqual(String(decoding: text.body, as: UTF8.self), "# Launch plan\n\nVersion two.\n\n- Shipped\n")
        XCTAssertEqual(ArtifactPageDeclaration.declared(in: text.body).mode, .page)
        // Nothing here sends a condition; were it answered, it is no failure.
        let same = try await Self.client(try Server(["file-304"])).artifactFile(Self.source(file), version: 2, path: "index.md")
        XCTAssertEqual(same.status, 304)

        // The picture's bytes were not saved: where it is asked for is.
        for name in ["preview", "preview-304"] {
            let saved = try Self.saved(name)
            XCTAssertEqual(ArtifactSummary.served(Self.source(saved), version: 1, route: "previews", file: "chart.png"), saved.path)
            _ = try await Self.client(try Server([name])).image(saved.path)
        }
    }

    // MARK: A card and its button

    /// Its document, what its button sends, and what came of that: the
    /// answer, the event and the message the task's chat keeps.
    func testItsCardsButtonFromPressToMark() async throws {
        let answered = try Self.saved("action-cluster-secret"), sent = try XCTUnwrap(answered.sent)
        let server = try Server(["file-gen_ui-render", "action-cluster-secret"]), client = Self.client(server)
        let render = try await client.genUIRender(.task(Self.card), version: 2)
        let document = try XCTUnwrap(GenUIRenderDocument.parse(render))
        XCTAssertEqual(document.fallback, "Launch card 2")
        let buttons = Self.buttons(try XCTUnwrap(document.tree()))
        XCTAssertEqual(buttons["ask"]?.action, .message("Tell me more about version 2"))
        guard case .clusterSecret(let prefill) = try XCTUnwrap(buttons["add"]?.action) else { return XCTFail("\(String(describing: buttons["add"]))") }

        var draft = GenUIClusterSecretDraft(prefill)
        draft.headers[0].value = "made-up-value-0001"
        XCTAssertEqual(draft.problems, [])
        XCTAssertEqual(draft.body(), sent["secret"], "what the form sends is what the server took")
        let card = GenUICard.version(.task(Self.card), version: 2)
        let messageId = try XCTUnwrap(sent["messageId"]?.stringValue)
        let saved = try await client.saveClusterSecretAction(card: card, element: "add", id: try XCTUnwrap(sent["id"]?.stringValue), secret: draft.body(), messageId: messageId)
        let asked = await server.sent
        XCTAssertEqual(asked, sent)
        XCTAssertTrue(saved.granted)
        XCTAssertEqual(saved.secret?.id, saved.secretId)
        let action = try XCTUnwrap(saved.action)
        XCTAssertEqual(action.card, card)
        XCTAssertEqual(action.secretId, saved.secretId)
        XCTAssertEqual(action.messageId, messageId)

        // The message, as the event brings it and as the chat's history keeps it.
        let event = try Self.json("events/message.created-with-genUiAction"), kept = try Self.json("message-with-genUiAction")
        let run: JSONValue = .object(["id": kept["runId"]!, "status": .string("completed"), "startedAt": kept["createdAt"]!, "messages": .array([kept])])
        for (runs, events, what) in [([], [event], "told"), ([run], [], "read"), ([run], [event], "both")] as [([JSONValue], [JSONValue], String)] {
            let base = "/v0/agents/\(Self.card)"
            let chat = Self.client(try Server(more: [
                base + "/bootstrap": .object(["agent": .object(["id": .string(Self.card), "status": .string("idle")]), "pending": .array([]), "cursor": .string("0")]),
                base + "/messages": .object(["hasMore": .bool(false), "runs": .array(runs)]),
            ]))
            let engine = SyncEngine(client: chat, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
            let conversation = Conversation(client: chat, store: engine.spaces, agentId: Self.card), latest = Latest(), updates = conversation.updates
            let watching = Task { for await snapshot in updates where snapshot.loaded { await latest.set(snapshot.actionResults) } }
            defer { watching.cancel() }
            await conversation.start()
            await conversation.setVisible(true)
            let loaded = await DocumentSyncTests.eventually(.seconds(12)) { await latest.results != nil }
            XCTAssertTrue(loaded, what)
            for event in events { await engine.spaces.externalEvent(event) }
            let marked = await DocumentSyncTests.eventually(.seconds(12)) { await latest.results == [action] }
            let heard = await latest.results
            XCTAssertTrue(marked, "\(what): \(String(describing: heard))")
            var board = GenUIActionBoard()
            board.join((heard ?? []).filter { $0.card == card && card.isTold(by: Self.card) })
            XCTAssertEqual(board.result("add"), action, what)
            await conversation.stop()
        }
    }

    private actor Latest {
        private(set) var results: [GenUIActionResult]?
        func set(_ value: [GenUIActionResult]) { results = value }
    }

    private static func buttons(_ node: GenUINode) -> [String: GenUIButton] {
        switch node.kind {
        case .button(let button): [node.key: button]
        case .box(_, let children), .grid(_, let children), .scroll(_, _, let children), .press(_, let children):
            children.map(buttons).reduce(into: [:]) { $0.merge($1) { $1 } }
        default: [:]
        }
    }

    // MARK: Its task

    /// Home holding one real task, with the flag as given.
    private func with(_ task: JSONValue, membership: JSONValue, flag: Bool = true, names: [String] = [], _ body: (SyncEngine, Server) async throws -> Void) async throws {
        let health = JSONValue.object(["ready": .bool(true), "capabilities": .object(["taskDrafts": .bool(true)])])
        let server = try Server(names, more: [
            "/v0/config": .object(["featureFlags": .array(flag ? [.string(TaskArtifact.featureFlag)] : [])]), "/v0/health": health, "/v0/bots": .object(["bots": .array([])]),
            "/v0/tasks": .object(["tasks": .array([task]), "memberships": .array([membership])]),
            "/v0/bootstrap/desktop": .object(["cursor": .string(Self.start), "profile": .object(["userId": membership["userId"]!]), "userSettings": .array([]), "projects": .array([]), "workspaces": .array([]),
                                              "bots": .array([]), "surfaces": .array([]), "health": health, "tasks": .array([task]), "taskMemberships": .array([membership])]),
        ])
        let directory = TestScratch.directory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let engine = SyncEngine(client: Self.client(server), directory: directory, cloud: true, connectionID: "real-task-artifacts")
        await engine.start()
        do { try await body(engine, server) } catch { await engine.stop(); throw error }
        await engine.stop()
    }

    private func home(_ engine: SyncEngine, _ what: String, line: UInt = #line, _ met: @escaping @Sendable (HomeSnapshot) -> Bool) async {
        let held = await DocumentSyncTests.eventually(.seconds(12)) {
            for await home in await engine.snapshots() { return met(home) }
            return false
        }
        XCTAssertTrue(held, what, line: line)
    }

    func testATaskWithOneAndATaskWithTheFlagOff() async throws {
        let ref = ServerDocument.Ref(.artifact, Self.page), held = try Self.saved("task-with-about").body
        let task = try XCTUnwrap(held["task"]), membership = try XCTUnwrap(held["membership"])
        try await with(task, membership: membership) { engine, _ in
            await home(engine, "an artifact") { $0.live && $0.shows($0.content(ref.id)?.about) == ref && $0.content(ref.id)?.label == "Status page" && $0.content(ref.id)?.canEdit == true }
        }
        try await with(task, membership: membership, flag: false) { engine, _ in
            await home(engine, "plain with the flag off, were it said") { $0.live && $0.isPlain(ref) && $0.allRows.contains { $0.agentId == ref.id } }
        }
        // The server says nothing of it then.
        let off = try Self.saved("flag-off-task").body, plain = try XCTUnwrap(off["task"]), agent = try XCTUnwrap(plain["agent"]?["id"]?.stringValue)
        XCTAssertNil(plain["about"])
        let joined = JSONValue.object(["taskId": plain["id"]!, "userId": plain["ownerUserId"]!, "orderKey": .string("a")])
        try await with(plain, membership: joined, flag: false) { engine, _ in
            await home(engine, "the plain task") { $0.live && $0.content(agent) == nil && $0.allRows.contains { $0.agentId == agent && $0.label == "Launch markdown" && $0.about == nil } }
        }
    }

    /// The events in the order they came: the task becomes one, by either
    /// event alone too, and then its new version is told.
    func testItsEventsAsTheyCame() async throws {
        let ref = ServerDocument.Ref(.artifact, Self.page), held = try Self.saved("task-with-about").body, membership = try XCTUnwrap(held["membership"])
        let becoming = try ["events/task.updated-becoming-an-artifact", "events/agent.updated-becoming-an-artifact"].map(Self.json), made = try Self.json("events/taskArtifact.updated")
        // As it was before them.
        var before = try XCTUnwrap(held["task"]?.objectValue), agent = try XCTUnwrap(before["agent"]?.objectValue)
        before["about"] = nil
        agent["about"] = nil
        before["version"] = becoming[0]["payload"]?["previousVersion"]
        agent["version"] = becoming[1]["payload"]?["previousVersion"]
        before["agent"] = .object(agent)
        for events in [becoming, [becoming[0]], [becoming[1]]] {
            try await with(.object(before), membership: membership, names: ["artifact-html"]) { engine, server in
                await home(engine, "the plain task") { $0.live && $0.documents?.shown == [.artifact] && $0.content(ref.id) == nil && $0.allRows.contains { $0.agentId == ref.id } }
                for event in events { try await server.emit(event) }
                await home(engine, "the same task, an artifact") { $0.shows($0.content(ref.id)?.about) == ref && $0.content(ref.id)?.label == "Status page" }
                let news = await TaskArtifact.news(of: ref.id, in: engine.spaces), other = await TaskArtifact.news(of: Self.card, in: engine.spaces)
                let latest = Task { () -> Int? in
                    for await _ in news { return try? await engine.client.artifact(.task(ref.id))["latestVersion"]?.numberValue.flatMap(Int.init(exactly:)) }
                    return nil
                }
                let others = Task { for await _ in other { return true }; return false }
                try await server.emit(made)
                let version = await latest.value
                XCTAssertEqual(version, 2, "told, and read again")
                try await Task.sleep(for: .milliseconds(200))
                others.cancel()
                let heard = await others.value
                XCTAssertFalse(heard, "another task's hears nothing")
            }
        }
    }

    // MARK: Refusals

    func testRefusalsAreAnswersNotFailures() async throws {
        for (name, source) in [("404-not-a-reader", ArtifactSource.task("tlk8dkvv08yo70sbmzmzbacq")), ("flag-off-route-404", .task("kiv15cv5dt1391p8wtsebiip")), ("404-catalog-route", .catalog(Self.page))] {
            do {
                _ = try await Self.client(try Server([name])).artifact(source)
                XCTFail(name)
            } catch {
                XCTAssertEqual(error as? AgentClientError, .status(404, code: "not_found", message: source.isTask ? "No such agent." : "No such artifact."), name)
                XCTAssertFalse(PageAnswer.passes(error), "said to be unavailable, not tried for ever")
            }
        }
        // Someone who may only read still does.
        let read = try await Self.client(try Server(["403-artifact-can-still-be-read"])).artifact(.task(Self.page))
        XCTAssertEqual(read["latestVersion"], .number(2))
        XCTAssertEqual(read["canEdit"], .bool(false))
    }

    // MARK: A page's own requests

    /// Everything a page asked of its page API: let through to the route the
    /// server knows, its answer's head and status as they were. What is in
    /// them is the page's `client.js`'s to read, never the app's.
    func testAPagesRequestsAndAnswersGoThroughItsProxy() throws {
        let files = BrowserFiles.artifact(.task(Self.page), version: 2), base = ArtifactSource.task(Self.page).path
        let names = ["403-debug-log", "403-kv-put", "403-topics-publish", "page-chat", "page-chat-messages", "page-client-js", "page-debug-log", "page-kv-changes", "page-kv-delete", "page-kv-get", "page-kv-list",
                     "page-kv-put", "page-me", "page-memory-access", "page-memory-classes", "page-memory-entities", "page-memory-records", "page-style-css", "page-tools", "page-tools-call-undeclared", "page-topics-publish", "page-users"]
        for name in names {
            let saved = try Self.saved(name), target = String(saved.path.dropFirst(base.count))
            XCTAssertTrue(saved.path.hasPrefix(base + "/api/v1/"), name)
            let (request, _) = try XCTUnwrap(BrowserHTTPHead.parse(Data("\(saved.method) \(target) HTTP/1.1\r\nHost: page.invalid\r\nCookie: a=b\r\n\r\n".utf8)))
            let passed = try request.filesRequest(files, credential: "token")
            XCTAssertEqual(passed.line, "\(saved.method) \(saved.path) HTTP/1.1", name)
            try answer(saved)
        }
        for name in ["file", "file-304"] {
            let head = try answer(try Self.saved(name)), policy = try XCTUnwrap(head.value("Content-Security-Policy"))
            XCTAssertTrue(policy.hasPrefix("sandbox allow-scripts") && policy.hasSuffix(" allow-same-origin"), policy)
            XCTAssertNotNil(head.value("etag"), name)
        }
    }

    @discardableResult private func answer(_ saved: Saved) throws -> BrowserHTTPHead {
        let (head, rest) = try XCTUnwrap(BrowserHTTPHead.parse(saved.head), saved.name)
        XCTAssertTrue(rest.isEmpty)
        let framed = try BrowserResponseBody(head: head, method: saved.method)
        XCTAssertEqual(framed.finished, saved.status == 304, saved.name)
        let passed = head.artifactResponse()
        XCTAssertTrue(passed.line.hasPrefix("HTTP/1.1 \(saved.status) "), saved.name)
        for (name, value) in saved.headers where name != "content-security-policy" { XCTAssertEqual(passed.value(name), value, saved.name) }
        return passed
    }
}
