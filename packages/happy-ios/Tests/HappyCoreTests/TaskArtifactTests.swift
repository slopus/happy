import Foundation
import HappyTestSupport
@testable import HappyCore
import HappyWire
import XCTest

/// The artifact a task holds (`TaskArtifact`): its kind and flag, the routes
/// it is read from, that nothing of it is ever taken for the catalog's
/// artifact of the same ID, and what a phone hears of it while it is open.
final class TaskArtifactTests: XCTestCase {
    private static let both: [ArtifactSource] = [.catalog("same"), .task("same")]

    /// happy-cluster's own answers (`ServerDocumentTests.Cloud`), with task artifacts.
    private actor Server: AgentTransport {
        let cloud = ServerDocumentTests.Cloud()
        private var on = true
        private(set) var paths: [String] = []
        func set(on: Bool) { self.on = on }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            paths.append(path)
            if path == "/v0/config" { return HTTP1Response(status: 200, body: Data((on ? #"{"featureFlags":["task_artifacts"]}"# : #"{"featureFlags":[]}"#).utf8)) }
            return try await cloud.request(method: method, path: path, credential: credential, body: body, headers: headers)
        }
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
            try await (cloud as any AgentTransport).stream(path: path, credential: credential, headers: headers)
        }
        func browserConnection() async throws -> any BrowserStream { throw PairingError.unavailable }
        func close() async {}
    }

    /// Answers every request with one body, and says what was asked.
    private actor Recorder: AgentTransport {
        private(set) var asked: [String] = []
        private(set) var bodies: [JSONValue?] = []
        let body: String
        init(_ body: String) { self.body = body }
        func request(method: String, path: String, credential: String, body sent: Data?, headers: [String: String]) async throws -> HTTP1Response {
            asked.append("\(method) \(path)")
            bodies.append(try sent.map { try JSONValue.decode($0) })
            return HTTP1Response(status: 200, body: Data(body.utf8))
        }
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw PairingError.unavailable }
        func browserConnection() async throws -> any BrowserStream { throw PairingError.unavailable }
        func close() async {}
    }

    // MARK: The kind

    func testItIsAKindOfItsOwnFlagAndNeverMadeHere() throws {
        let ref = ServerDocument.Ref(.artifact, "a1")
        let agent = try JSONDecoder().decode(AgentWire.Agent.self, from: Data(#"{"id":"a1","status":"idle","version":"1","about":{"kind":"artifact","id":"a1","format":1}}"#.utf8))
        XCTAssertEqual(agent.about?.document, ref)
        XCTAssertEqual(agent.applying(["status": .string("working")], version: "2")?.about?.document, ref)
        for odd in [#"{"kind":"artifact","id":"a1","format":2}"#, #"{"kind":"artifact","id":"a1"}"#, #"{"kind":"artifacts","id":"a1","format":1}"#] {
            let plain = try JSONDecoder().decode(AgentWire.Agent.self, from: Data(#"{"id":"a1","status":"idle","about":\#(odd)}"#.utf8))
            XCTAssertNil(plain.about?.document, odd)
        }
        XCTAssertFalse(ServerDocument.Kind.artifact.isMade, "agents make them")
        XCTAssertEqual(ref.path, "/v0/task-artifacts/a1")
        XCTAssertEqual(ServerDocument.Ref(ref.key), ref)
        XCTAssertNil(ServerDocument.Ref("artifact:a1"), "the catalog's")

        func offer(_ json: String) throws -> ServerDocument.Offer { ServerDocument.Offer(config: try JSONValue.decode(Data(json.utf8))) }
        XCTAssertEqual(try offer(#"{"featureFlags":["task_artifacts"]}"#), .init(shown: [.artifact]))
        XCTAssertEqual(try offer(#"{"featureFlags":["task_artifacts"],"taskContentKinds":[{"kind":"artifact","format":1}]}"#).kinds, [], "even a server that named it")
        XCTAssertFalse(try offer(#"{"featureFlags":["documents","quests"]}"#).shown.contains(.artifact))
    }

    /// A name that is still its placeholder's, and an unshown one's row.
    func testSearchSaysWhatItIsAndOpensTheTask() throws {
        let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"task","key":"task:t1","rank":1,"id":"t1","agentId":"a1","title":"Sales","about":{"kind":"artifact","id":"a1","format":1}}"#.utf8))
        let shown = try XCTUnwrap(Search.shown(result, names: .init(v2: true, kinds: [.artifact])))
        XCTAssertEqual(shown.title, "Sales")
        XCTAssertEqual(shown.detail, ServerDocument.Kind.artifact.label)
        XCTAssertEqual(try XCTUnwrap(Search.shown(result, names: .init(v2: true))).glyph, "agents", "with its flag off")
    }

    // MARK: Routes

    func testEveryReadAndWriteAsksItsOwnRoutes() async throws {
        let recorder = Recorder(#"{"artifact":{"id":"other"},"change":"owner"}"#)
        let client = AgentClient(transport: recorder, token: "t"), source = ArtifactSource.task("a1")
        _ = try await client.artifact(source)
        _ = try? await client.artifactVersion(source, version: nil)
        _ = try? await client.artifactVersion(source, version: 3)
        _ = try await client.artifactFile(source, version: 3, path: "nested/a b.png")
        _ = try await client.artifactAPI(source, path: "client.js")
        _ = try await client.clusterSecretOwnerOnly(source, version: 3)
        let asked = await recorder.asked
        XCTAssertEqual(asked, [
            "GET /v0/task-artifacts/a1", "GET /v0/task-artifacts/a1/versions/latest", "GET /v0/task-artifacts/a1/versions/3",
            "GET /v0/task-artifacts/a1/versions/3/files/nested/a%20b.png", "GET /v0/task-artifacts/a1/api/v1/client.js",
            "GET /v0/task-artifacts/a1/versions/3/files/secret-request.json",
        ])
        XCTAssertEqual(GenUICard.version(source, version: 3).actionsPath, "/v0/task-artifacts/a1/versions/3/actions")
        XCTAssertEqual(MeteredAgentTransport.channel(path: "/v0/task-artifacts/a1/versions/3/files/a.mp4"), .media)
        XCTAssertEqual(MeteredAgentTransport.channel(path: "/v0/task-artifacts/a1"), .tailcat)
    }

    /// Another task's agent may write it, one its readers may not see: the
    /// server gives no `source` and no bot, only that agent's ID. It reads
    /// as any version does, and that agent is never asked for.
    func testOneWrittenByAnAgentItsReadersMayNotSeeReadsTheSame() async throws {
        let by = #"{"kind":"agent","agentId":"elsewhere","botId":null}"#
        let recorder = Recorder(#"{"artifact":{"id":"a1","type":"gen_ui","latestVersion":2,"title":"Q3","source":null,"updatedSource":null,"createdBy":\#(by),"updatedBy":\#(by)},"version":{"artifactId":"a1","number":2,"title":"Q3","source":null,"createdBy":\#(by),"entry":null,"files":[]},"agent":{"id":"a1","status":"idle","workspaceId":"w1"}}"#)
        let client = AgentClient(transport: recorder, token: "t"), source = ArtifactSource.task("a1")
        let artifact = try await client.artifact(source)
        XCTAssertEqual(artifact["type"]?.stringValue, "gen_ui")
        let version = try await client.artifactVersion(source, version: nil)
        XCTAssertEqual(version.number, 2)
        XCTAssertEqual(version.createdBy, .init(kind: "agent", agentId: "elsewhere"))
        let network = try await client.browserWorkspace(of: source)
        XCTAssertEqual(network, "w1", "its task's, never its author's")
        let asked = await recorder.asked
        XCTAssertEqual(asked, ["GET /v0/task-artifacts/a1", "GET /v0/task-artifacts/a1/versions/latest", "GET /v0/agents/a1"])
    }

    /// A page reaches its own version's files and its page API, and nothing
    /// else of the server: not the catalog's, another task's or another route.
    func testAPageReachesItsFilesAndItsPageAPIAlone() throws {
        let files = BrowserFiles.artifact(.task("same"), version: 2)
        XCTAssertEqual(try BrowserPolicy.path(target: "/nested/app.js?x=1", files: files), "/v0/task-artifacts/same/versions/2/files/nested/app.js?x=1")
        XCTAssertEqual(try BrowserPolicy.path(target: "/api/v1/kv?prefix=a", files: files), "/v0/task-artifacts/same/api/v1/kv?prefix=a")
        for target in ["/", "/api", "/api/", "/api/v2/kv", "/api/proxy/443/x", "/../other/versions/1/files/x", "/api/v1/../../memory-access", "/%2e%2e/memory-access", "//evil.example/x"] {
            XCTAssertThrowsError(try BrowserPolicy.path(target: target, files: files), target)
        }
    }

    // MARK: Apart from the catalog's of the same ID

    func testNothingOfOneIsTakenForTheOthers() async throws {
        XCTAssertNotEqual(Self.both[0], Self.both[1])
        for name in [\ArtifactSource.key, \.path] { XCTAssertEqual(Set(Self.both.map { $0[keyPath: name] }).count, 2) }
        XCTAssertEqual(Set(Self.both.map { GenUICard.version($0, version: 1).answersKey }).count, 2)
        XCTAssertEqual(Set(Self.both.map { GenUICard.version($0, version: 1) }).count, 2)
        XCTAssertNotEqual(BrowserFiles.artifact(Self.both[0], version: 1), .artifact(Self.both[1], version: 1))
        XCTAssertEqual(MediaStore.Owner("task-artifact/same/1/a.png"), .taskArtifact("same"))
        XCTAssertNil(MediaStore.Owner("artifact/same/1/a.png"))

        let modes = ArtifactPageModes()
        modes.remember(.task("same"), version: 1, path: "index.html", declared: .init(mode: .app), isEntry: true)
        XCTAssertNil(modes.app(.catalog("same"), version: 1, opensLatest: true))
        modes.remember(.catalog("same"), version: 1, path: "index.html", declared: .init(mode: .app), isEntry: true)
        modes.forget(.task("same"))
        XCTAssertNil(modes.app(.task("same"), version: 1, opensLatest: true))
        XCTAssertNil(modes.known(.task("same"), version: 1, path: "index.html"))
        XCTAssertNotNil(modes.app(.catalog("same"), version: 1, opensLatest: true), "the catalog's stays")
    }

    func testAnActionResultNamesExactlyOneCard() throws {
        func decode(_ card: String) throws -> GenUIActionResult {
            try JSONDecoder().decode(GenUIActionResult.self, from: Data(#"{\#(card)"element":"save","kind":"cluster_secret","at":5,"outcome":{"type":"success"}}"#.utf8))
        }
        let task = try decode(#""taskArtifactId":"same","version":2,"#), catalog = try decode(#""artifactId":"same","version":2,"#)
        XCTAssertEqual(task.card, .version(.task("same"), version: 2))
        XCTAssertEqual(catalog.card, .version(.catalog("same"), version: 2))
        for result in [task, catalog] { XCTAssertEqual(try JSONDecoder().decode(GenUIActionResult.self, from: JSONEncoder().encode(result)), result) }
        XCTAssertEqual(try decode(#""artifactId":null,"taskArtifactId":"same","version":2,"#), task)
        XCTAssertTrue(task.card.isTold(by: "same"))
        XCTAssertFalse(task.card.isTold(by: "writer"), "only its own task's chat")
        XCTAssertTrue(catalog.card.isTold(by: "writer"))
        for odd in ["", #""version":2,"#, #""taskArtifactId":"same","#, #""artifactId":"same","taskArtifactId":"same","version":2,"#,
                    #""taskArtifactId":"same","version":2,"toolCall":{"agentId":"a","callId":"c"},"#, #""artifactId":"same","version":2,"toolCall":{"agentId":"a","callId":"c"},"#] {
            XCTAssertThrowsError(try decode(odd), odd)
        }
    }

    // MARK: Live

    private func home(_ engine: SyncEngine, _ what: String, file: StaticString = #filePath, line: UInt = #line, _ met: @escaping @Sendable (HomeSnapshot) -> Bool) async {
        let held = await DocumentSyncTests.eventually(.seconds(12)) {
            for await home in await engine.snapshots() { return met(home) }
            return false
        }
        XCTAssertTrue(held, what, file: file, line: line)
    }

    private func with(_ server: Server, _ body: (SyncEngine) async throws -> Void) async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t", signsIn: true, cluster: true), directory: directory, cloud: true, connectionID: "task-artifacts")
        await engine.start()
        do { try await body(engine) } catch { await engine.stop(); throw error }
        await engine.stop()
    }

    private static let ref = ServerDocument.Ref(.artifact, "a1")

    /// A plain task becomes one while it is known here, each event enough
    /// alone, and is the plain task again as the flag goes.
    func testATaskBecomesOneInPlace() async throws {
        let ref = Self.ref, about = ServerDocumentTests.Cloud.about("artifact", "a1")
        for type in ["task.updated", "agent.updated"] {
            let server = Server()
            await server.cloud.hold(plain: "a1")
            try await with(server) { engine in
                await home(engine, "the plain task") { $0.live && $0.documents?.shown == [.artifact] && $0.allRows.contains { $0.agentId == "a1" && $0.about == nil } }
                let named = type == "task.updated" ? ["taskId": JSONValue.string("task-a1")] : ["agentId": JSONValue.string("a1")]
                try await server.cloud.emit(type, named.merging(["previousVersion": .string("1"), "version": .string("2"), "changes": .object(["about": about])]) { $1 })
                await home(engine, "\(type): the same task, an artifact") { $0.shows($0.content("a1")?.about) == ref && $0.content("a1")?.targetId == "task-a1" }
                await server.set(on: false)
                try await server.cloud.emit(AccountFeatures.updated)
                await home(engine, "\(type): plain with the flag off") { $0.isPlain(ref) && $0.shows(ref) == nil }
            }
        }
    }

    func testAVersionMadeIsToldToThoseWithItOpen() async throws {
        let server = Server()
        await server.cloud.hold(Self.ref)
        try await with(server) { engine in
            await home(engine, "open") { $0.live }
            let news = await TaskArtifact.news(of: "a1", in: engine.spaces)
            let heard = HeardCount()
            let following = Task { for await _ in news { await heard.more() } }
            defer { following.cancel() }
            func made(_ id: String) async throws {
                try await server.cloud.emit(TaskArtifact.event, ["taskArtifactId": .string(id), "previousVersion": .string("1"), "version": .string("2"), "changes": .object(["latestVersion": .number(2), "updatedSource": .null, "updatedBy": .object(["kind": .string("agent"), "agentId": .string("elsewhere"), "botId": .null])])])
            }
            try await server.cloud.emit("artifact.updated", ["artifactId": .string("a1"), "changes": .object(["latestVersion": .number(9)])])
            try await made("a2")
            try await Task.sleep(for: .milliseconds(300))
            let others = await heard.count
            XCTAssertEqual(others, 0, "another's, and the catalog's of the same ID")
            try await made("a1")
            let told = await DocumentSyncTests.eventually(.seconds(12)) { await heard.count == 1 }
            XCTAssertTrue(told)
        }
    }

    private actor HeardCount {
        private(set) var count = 0
        func more() { count += 1 }
    }

    /// Something of a type made after this app: the task is the plain one.
    func testOneOfAnUnknownTypeIsThePlainTask() async throws {
        XCTAssertFalse(TaskArtifact.types.contains("todo"))
        let server = Server(), ref = Self.ref
        await server.cloud.hold(ref)
        await server.cloud.hold(.init(.artifact, "a2"))
        try await with(server) { engine in
            await home(engine, "an artifact") { $0.shows($0.content("a1")?.about) == ref }
            await engine.contentUnknown(ref)
            await home(engine, "plain, and still there") { $0.shows($0.content("a1")?.about) == nil && $0.isPlain(ref) && $0.content("a1") != nil && $0.shows(.init(.artifact, "a2")) != nil }
        }
    }

    /// Losing the task drops what the phone kept of its artifact, and
    /// nothing of the catalog's of the same ID.
    func testLosingTheTaskDropsWhatWasKept() async throws {
        let server = Server(), ref = Self.ref
        await server.cloud.hold(ref)
        try await with(server) { engine in
            await home(engine, "an artifact") { $0.live && $0.shows($0.content("a1")?.about) == ref }
            let media = try XCTUnwrap(engine.media)
            let mine = "task-artifact/a1/1/a.png", others = ["artifact/a1/1/a.png", "task-artifact/a10/1/a.png"]
            for id in [mine] + others { try media.keep(id, data: Data("cat".utf8)) }
            for source in [ArtifactSource.task("a1"), .catalog("a1")] {
                engine.client.pageModes.remember(source, version: 1, path: "index.html", declared: .init(mode: .app), isEntry: true)
            }
            await engine.contentOpened(ref)
            await server.cloud.drop(ref)
            try await server.cloud.emit("task.deleted", ["taskId": .string("task-a1")])
            await home(engine, "said to be lost") { $0.lostContent == ["a1"] }
            let dropped = await DocumentSyncTests.eventually(.seconds(12)) { !media.isComplete(mine) }
            XCTAssertTrue(dropped)
            for id in others { XCTAssertTrue(media.isComplete(id), id) }
            XCTAssertNil(engine.client.pageModes.app(.task("a1"), version: 1, opensLatest: true))
            XCTAssertNotNil(engine.client.pageModes.app(.catalog("a1"), version: 1, opensLatest: true))
        }
    }
}
