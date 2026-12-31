import Foundation
import HappyTestSupport
@testable import HappyCore
import HappyWire
import XCTest

/// The quests home holds for the Quests page: the page there as soon as the
/// server's flag is known, a list that couldn't be read said so and read
/// again when asked, kept in the server's order, and followed on
/// `quests.changed`; all of it gone with the flag.
final class QuestListTests: XCTestCase {
    /// happy-cluster's own answers (`ServerDocumentTests.Cloud`), with quests.
    private actor Server: AgentTransport {
        let cloud = ServerDocumentTests.Cloud()
        private var on = true
        private var names: [String]? = []
        private(set) var paths: [String] = []
        func set(on: Bool) { self.on = on }
        /// nil: the list can't be read.
        func set(_ names: [String]?) { self.names = names }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            paths.append(path)
            switch path {
            case "/v0/config": return HTTP1Response(status: 200, body: Data((on ? #"{"featureFlags":["quests"]}"# : #"{"featureFlags":[]}"#).utf8))
            case "/v0/quests":
                guard let names else { return HTTP1Response(status: 500, body: Data(#"{"error":"internal"}"#.utf8)) }
                let quests = names.map { #"{"id":"\#($0)","name":"\#($0)","ownerUserId":"me"}"# }.joined(separator: ",")
                return HTTP1Response(status: 200, body: Data(#"{"quests":[\#(quests)]}"#.utf8))
            default: return try await cloud.request(method: method, path: path, credential: credential, body: body, headers: headers)
            }
        }
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
            // As the transport it is: called directly, the protocol's own async default would answer.
            try await (cloud as any AgentTransport).stream(path: path, credential: credential, headers: headers)
        }
        func browserConnection() async throws -> any BrowserStream { throw PairingError.unavailable }
        func close() async {}
    }

    private func home(_ engine: SyncEngine, _ what: String, file: StaticString = #filePath, line: UInt = #line, _ met: @escaping @Sendable (HomeSnapshot) -> Bool) async {
        let held = await DocumentSyncTests.eventually(.seconds(12)) { met(await Self.now(engine)) }
        XCTAssertTrue(held, what, file: file, line: line)
    }

    private static func now(_ engine: SyncEngine) async -> HomeSnapshot {
        for await home in await engine.snapshots() { return home }
        return HomeSnapshot()
    }

    private static func listed(_ home: HomeSnapshot) -> Bool { home.allRows.contains { $0.targetKind == Quest.pageKind } }

    func testTheListIsFollowedAndAFailureSaidAndAskedAgain() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let server = Server()
        await server.set(nil)
        let engine = SyncEngine(client: AgentClient(transport: server, token: "t", signsIn: true, cluster: true), directory: directory, cloud: true, connectionID: "quests")
        await engine.start()
        await home(engine, "the page is there though its list isn't") { $0.questsOn && $0.quests == nil && $0.questsMissed && Self.listed($0) }

        await server.set(["new", "old"])
        await engine.retryQuests()
        await home(engine, "in the server's order, the stream open") { $0.live && $0.quests?.map(\.id) == ["new", "old"] && !$0.questsMissed }

        await server.set(["newest", "new", "old"])
        try await server.cloud.emit(Quest.event, ["questId": .string("newest")])
        await home(engine, "read again") { $0.quests?.map(\.id) == ["newest", "new", "old"] }

        // Said with no quest named: some may have joined or left the reader's list.
        await server.set(["newest", "old"])
        try await server.cloud.emit(Quest.event)
        await home(engine, "one that is gone leaves the page") { $0.quests?.map(\.id) == ["newest", "old"] && !$0.questsMissed }

        // A read that fails later keeps what was read.
        await server.set(nil)
        await engine.retryQuests()
        try await Task.sleep(for: .milliseconds(300))
        let kept = await Self.now(engine)
        XCTAssertEqual(kept.quests?.count, 2)
        XCTAssertFalse(kept.questsMissed)

        await server.set(on: false)
        try await server.cloud.emit(AccountFeatures.updated)
        await home(engine, "gone with the flag") { !$0.questsOn && $0.quests == nil && !Self.listed($0) }
        await engine.stop()
    }

    /// `quests` on and `documents` off: a plain task becomes a quest while it
    /// is known here, each event enough alone; it is opened and never asked
    /// for as content; and, made private, it leaves the page and whoever has
    /// it open is told, by the list alone.
    func testATaskBecomesAQuestAndOneOutOfReachIsLost() async throws {
        let about: JSONValue = .object(["kind": .string("quest"), "id": .string("q1"), "format": .number(1)])
        for type in ["task.updated", "agent.updated"] {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: directory) }
            let server = Server(), quest = ServerDocument.Ref(.quest, "q1")
            await server.cloud.hold(plain: "q1")
            let engine = SyncEngine(client: AgentClient(transport: server, token: "t", signsIn: true, cluster: true), directory: directory, cloud: true, connectionID: "quests")
            await engine.start()
            await home(engine, "the plain task") { $0.live && $0.questsOn && $0.documents?.shown == [.quest] && $0.allRows.contains { $0.agentId == "q1" && $0.about == nil } }

            let named = type == "task.updated" ? ["taskId": JSONValue.string("task-q1")] : ["agentId": JSONValue.string("q1")]
            try await server.cloud.emit(type, named.merging(["previousVersion": .string("1"), "version": .string("2"), "changes": .object(["about": about])]) { $1 })
            await home(engine, "\(type): a quest, the same task") { $0.shows($0.content("q1")?.about) == quest && $0.content("q1")?.targetId == "task-q1" }

            await server.set(["q1"])
            try await server.cloud.emit(Quest.event, ["questId": .string("q1")])
            await home(engine, "on the page") { $0.quests?.map(\.id) == ["q1"] }
            await engine.contentOpened(quest)

            await server.cloud.drop(quest)
            await server.set([])
            try await server.cloud.emit(Quest.event)
            await home(engine, "off the page, and lost where it is open") { $0.quests == [] && $0.lostContent == ["q1"] && $0.content("q1") == nil }
            let paths = await server.paths
            XCTAssertFalse(paths.contains { $0.hasPrefix("/v0/quests/") || $0.hasPrefix("/v0/documents") || $0.hasPrefix("/v0/todo-lists") || $0.contains("quest:") }, "\(paths)")
            await engine.stop()
        }
    }

    /// Before quests were tasks a server named no task, and may name no owner.
    func testAQuestWithoutATaskIsListedAndOpensNothing() throws {
        let quests = try JSONDecoder().decode([Quest].self, from: Data(#"""
        [{"id":"q1","name":"Relaunch","avatar":null,"ownerUserId":null,"creatorAgentId":null,"createdAt":1,"updatedAt":2,"version":1798000000123,
          "taskId":"t1","agentId":"q1","private":true,"taskVersion":"0000abc"},
         {"id":"q2","name":"Hiring","avatar":{"kind":"image","thumbhash":"x"},"ownerUserId":"me","creatorAgentId":"a1","createdAt":1,"updatedAt":2,"version":3}]
        """#.utf8))
        XCTAssertEqual(quests.map(\.name), ["Relaunch", "Hiring"])
        XCTAssertEqual(quests.map(\.ownerUserId), [nil, "me"])
        XCTAssertEqual(quests.map(\.ref), [.init(.quest, "q1"), nil])
        XCTAssertEqual(quests[1].mark, .placeholder(seed: "q2"), "nowhere to read its picture")
    }
}
