import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// A server's computers and repositories, each answered as last set.
private actor ListServer: AgentTransport {
    private var answers: [String: (status: Int, body: String)] = [:]
    private(set) var asked: [String] = []

    func set(_ path: String, _ status: Int, _ body: String = "{}") { answers[path] = (status, body) }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        let answer = answers[path] ?? (404, "{}")
        return HTTP1Response(status: answer.status, body: Data(answer.body.utf8))
    }

    nonisolated func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    nonisolated func close() async {}
}

private actor Published {
    private(set) var references = References()
    func set(_ references: References) { self.references = references }
}

/// The computers and repositories links and an `@` name, read on demand
/// (`Store.read(_:)`): once, again as the server says they changed, and
/// none where the server refuses or lacks them.
final class ServerListsTests: XCTestCase {
    private var server: ListServer!
    private var store: Store!
    private var published: Published!
    private var watching: Task<Void, Never>?

    private func open(cluster: Bool = true) {
        server = ListServer()
        store = Store(client: AgentClient(transport: server, token: "t", cluster: cluster))
        let (store, published) = (store!, Published())
        self.published = published
        watching = Task { for await snapshot in store.updates { await published.set(snapshot.references) } }
    }

    override func tearDown() async throws {
        watching?.cancel()
        await store?.stop()
    }

    private func eventually(_ what: String, _ condition: @escaping @Sendable (References) -> Bool) async throws {
        for _ in 0..<1000 {
            if condition(await published.references) { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("not in time: \(what)")
    }

    private static func computer(_ id: String, _ name: String, status: String = "online") -> String {
        #"{"id":"\#(id)","name":"\#(name)","status":"\#(status)","os":"linux","access":"shared","concurrency":0,"agents":[],"boundary":{"available":true,"reason":null}}"#
    }
    private static let repositories = #"{"repositories":[{"id":"r1","name":"happy","host":"github.com","path":"slopus/happy","url":"https://github.com/slopus/happy.git"},{"id":7}]}"#

    func testBothAreReadOnceAndOnlyWhenAsked() async throws {
        open()
        await server.set("/v0/computers", 200, #"{"computers":[\#(Self.computer("c1", "core")),\#(Self.computer("c2", "gone", status: "revoked"))]}"#)
        await server.set("/v0/repositories", 200, Self.repositories)
        await store.externalOpened(missedBefore: nil)
        try await eventually("nothing read yet") { $0.computers == nil && $0.repositories == nil }
        var asked = await server.asked.filter { $0.contains("computers") || $0.contains("repositories") }
        XCTAssertEqual(asked, [])

        await store.read([.computers, .repositories])
        try await eventually("both") { $0.computers != nil && $0.repositories != nil }
        let references = await published.references
        XCTAssertEqual(references.computers, ["c1": .init(name: "core", os: "linux", status: .online)], "a revoked one is gone")
        XCTAssertEqual(references.repositories, ["r1": .init(id: "r1", name: "happy", host: "github.com", path: "slopus/happy")])
        await store.read([.computers, .repositories])
        await store.read([.computers, .repositories], olderThan: .seconds(60))
        try await Task.sleep(for: .milliseconds(100))
        asked = await server.asked.filter { $0.contains("computers") || $0.contains("repositories") }
        XCTAssertEqual(asked.sorted(), ["GET /v0/computers", "GET /v0/repositories"])
    }

    func testARefusalOrAMissingRouteIsNone() async throws {
        open()
        await store.externalOpened(missedBefore: nil)
        try await eventually("nothing read yet") { $0.computers == nil && $0.repositories == nil }
        await server.set("/v0/computers", 403, #"{"error":"no","code":"forbidden"}"#)
        await store.read([.computers, .repositories])
        try await eventually("none of either") { $0.computers == [:] && $0.repositories == [:] }
        let references = await published.references
        XCTAssertEqual(references.view(.init(kind: "computer", id: "c1")), .text("an unavailable computer"))
    }

    func testAReadThatFailedIsAskedAgainWhenTheStreamOpens() async throws {
        open()
        await server.set("/v0/computers", 500)
        await store.read([.computers])
        for _ in 0..<100 where await server.asked.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
        await server.set("/v0/computers", 200, #"{"computers":[\#(Self.computer("c1", "core"))]}"#)
        await store.externalOpened(missedBefore: nil)
        try await eventually("the computer") { $0.computers?["c1"] != nil }
    }

    func testARenameIsReadAgainAndAListNobodyAskedForIsNot() async throws {
        open()
        await server.set("/v0/computers", 200, #"{"computers":[\#(Self.computer("c1", "core"))]}"#)
        await store.read([.computers])
        try await eventually("the computer") { $0.computers?["c1"]?.name == "core" }
        await server.set("/v0/computers", 200, #"{"computers":[\#(Self.computer("c1", "core-2"))]}"#)
        for type in ["runners.updated", "compute.nodes.updated", "repository.updated"] {
            await store.externalEvent(.object(["type": .string(type), "payload": .object([:])]))
        }
        try await eventually("its new name") { $0.computers?["c1"]?.name == "core-2" }
        let asked = await server.asked
        XCTAssertEqual(asked.filter { $0.hasSuffix("/v0/computers") }.count, 2, "the news came together: one read")
        XCTAssertFalse(asked.contains("GET /v0/repositories"))
    }

    private func offered() async -> [String] {
        Mentions.suggestions("@", in: [], me: nil, places: .init(rows: [], references: await published.references)).map(\.key)
    }

    func testOnHappyCloudAnAtOffersThemOnceRead() async throws {
        open()
        await server.set("/v0/computers", 200, #"{"computers":[\#(Self.computer("c1", "core"))]}"#)
        await server.set("/v0/repositories", 200, Self.repositories)
        await store.externalOpened(missedBefore: nil)
        try await eventually("nothing read yet") { $0.computers == nil && $0.repositories == nil }
        var keys = await offered()
        XCTAssertEqual(keys, [])
        await store.read([.computers, .repositories])
        try await eventually("both") { $0.computers?["c1"] != nil && $0.repositories?["r1"] != nil }
        keys = await offered()
        XCTAssertEqual(keys, ["computer-c1", "repository-r1"])
        let references = await published.references
        XCTAssertEqual(references.view(.init(kind: "computer", id: "c1")), .link("core"))
        XCTAssertEqual(ChatLinks.kind("happy://repositories/r1", references: references), .here(HappyLink("happy://repositories/r1")!, busy: false))
    }

    /// Each group is its own list's: one refused leaves the other.
    func testAListRefusedOrMissingIsAnEmptyGroup() async throws {
        for status in [403, 404] {
            open()
            await server.set("/v0/computers", status)
            await server.set("/v0/repositories", 200, Self.repositories)
            await store.read([.computers, .repositories])
            try await eventually("\(status)") { $0.computers == [:] && $0.repositories?["r1"] != nil }
            let keys = await offered()
            XCTAssertEqual(keys, ["repository-r1"], "\(status)")
            watching?.cancel()
            await store.stop()
        }
    }

    /// Even one that would answer: an `@` there offers neither.
    func testAHappyAgentHasNeitherAndIsNotAsked() async throws {
        open(cluster: false)
        await server.set("/v0/computers", 200, #"{"computers":[\#(Self.computer("c1", "core"))]}"#)
        await server.set("/v0/repositories", 200, Self.repositories)
        await store.read([.computers, .repositories])
        await store.externalOpened(missedBefore: nil)
        try await Task.sleep(for: .milliseconds(100))
        let asked = await server.asked.filter { $0.contains("computers") || $0.contains("repositories") }
        XCTAssertEqual(asked, [])
        let references = await published.references
        XCTAssertEqual(references.view(.init(kind: "repository", id: "r1")), .text("an unavailable repository"))
        let keys = await offered()
        XCTAssertEqual(keys, [])
    }
}
