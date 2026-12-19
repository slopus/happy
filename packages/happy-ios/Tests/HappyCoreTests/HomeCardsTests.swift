import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// The server's home cards (happy-cluster `GET /v0/home-cards` and
/// `POST /v0/home-cards/:id/start`): read only where health offers them,
/// read as the server writes them, and started with the composer's mode
/// under a task ID of the phone's.
final class HomeCardsTests: XCTestCase {
    private actor CardServer: AgentTransport {
        private(set) var requests: [(path: String, body: JSONValue?)] = []
        var serves = true
        var listStatus = 200
        var cards = #"""
        {"cards":[
          {"id":"audit-deps","title":"Audit a dependency","text":"Check one package for risk","emoji":"🔍","image":null,"action":{"label":"Audit the dependency"}},
          {"id":"grinder","title":"Compare grinders","text":"","emoji":null,"image":{"url":"/v0/home-cards/images/abc","digest":"abc","mime":"image/png","width":512,"height":256,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"},"action":{"label":"Build grinder comparison"}},
          {"id":"blank","title":"No icon","text":"Plain","emoji":null,"image":null,"action":{"label":"Go"}},
          {"id":"broken","title":"No action"},
          {"title":"No id","action":{"label":"x"}}]}
        """#

        func set(serves: Bool) { self.serves = serves }
        func set(listStatus: Int) { self.listStatus = listStatus }
        func set(cards: String) { self.cards = cards }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            requests.append(("\(method) \(path)", body.flatMap { try? JSONValue.decode($0) }))
            switch path {
            case "/v0/health":
                return HTTP1Response(status: 200, body: Data((serves ? #"{"capabilities":{"homeCards":true}}"# : #"{"capabilities":{}}"#).utf8))
            case "/v0/home-cards":
                guard listStatus == 200 else { return HTTP1Response(status: listStatus, body: Data(#"{"error":{"code":"internal","message":"no"}}"#.utf8)) }
                return HTTP1Response(status: 200, body: Data(cards.utf8))
            case "/v0/home-cards/audit-deps/start":
                return HTTP1Response(status: 201, body: Data(#"{"task":{"id":"t1","agent":{"id":"a-from-task"}},"membership":{},"agentId":"a1"}"#.utf8))
            case "/v0/home-cards/gone/start":
                return HTTP1Response(status: 404, body: Data(#"{"error":{"code":"not_found","message":"No such card."}}"#.utf8))
            default:
                return HTTP1Response(status: 404, body: Data())
            }
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }

    func testCardsAreReadAsTheServerWritesThemAndUnreadableOnesLeftOut() async throws {
        let cards = try await AgentClient(transport: CardServer(), token: "t").homeCards()
        XCTAssertEqual(cards, [
            HomeCard(id: "audit-deps", title: "Audit a dependency", text: "Check one package for risk", icon: .emoji("🔍"), actionLabel: "Audit the dependency"),
            HomeCard(id: "grinder", title: "Compare grinders", text: "", icon: .image(HomeCard.Image(path: "/v0/home-cards/images/abc", digest: "abc", width: 512, height: 256, thumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI")), actionLabel: "Build grinder comparison"),
            HomeCard(id: "blank", title: "No icon", text: "Plain", icon: nil, actionLabel: "Go"),
        ])
    }

    func testAPictureStandsOverAnEmojiAndOnlyAServerPathIsAPicture() {
        let picture: JSONValue = .object(["url": .string("/v0/home-cards/images/d"), "digest": .string("d"), "width": .number(64), "height": .number(64), "thumbhash": .string("")])
        XCTAssertEqual(HomeCard.Icon.read(emoji: .string("🧪"), image: picture), .image(HomeCard.Image(path: "/v0/home-cards/images/d", digest: "d", width: 64, height: 64, thumbhash: nil)))
        let elsewhere: JSONValue = .object(["url": .string("https://example.com/a.png"), "digest": .string("d")])
        XCTAssertEqual(HomeCard.Icon.read(emoji: .string("🧪"), image: elsewhere), .emoji("🧪"), "an address off the server is never fetched")
        XCTAssertEqual(HomeCard.Icon.read(emoji: .null, image: elsewhere), nil)
        XCTAssertEqual(HomeCard.Icon.read(emoji: .string("  "), image: .null), nil)
        XCTAssertEqual(HomeCard.Icon.read(emoji: nil, image: nil), nil)
    }

    func testStartingSendsTheModeAndTheTaskIdAndAnswersTheAgent() async throws {
        let server = CardServer()
        let client = AgentClient(transport: server, token: "t")
        let mode = AgentWire.Mode(providerId: "anthropic", modelId: "opus", effort: "high", serviceTier: nil, permissionMode: "auto")
        let agentId = try await client.startHomeCard("audit-deps", mode: mode, taskId: "task-1", mutationId: "m-1")
        XCTAssertEqual(agentId, "a1")
        let last = await server.requests.last
        let request = try XCTUnwrap(last)
        XCTAssertEqual(request.path, "POST /v0/home-cards/audit-deps/start")
        XCTAssertEqual(request.body?["id"]?.stringValue, "task-1")
        XCTAssertEqual(request.body?["mutationId"]?.stringValue, "m-1")
        XCTAssertEqual(request.body?["mode"]?["modelId"]?.stringValue, "opus")
        XCTAssertEqual(request.body?["mode"]?["permissionMode"]?.stringValue, "auto")
        XCTAssertNil(request.body?["prompt"], "the prompt and context stay on the server")
    }

    func testStartingACardSinceDeletedIsRefused() async {
        let client = AgentClient(transport: CardServer(), token: "t")
        let mode = AgentWire.Mode(providerId: "p", modelId: "m", effort: "medium", serviceTier: nil, permissionMode: "auto")
        do {
            _ = try await client.startHomeCard("gone", mode: mode, taskId: "t", mutationId: "m")
            XCTFail("a deleted card starts nothing")
        } catch {
            XCTAssertEqual((error as? AgentClientError)?.status, 404)
        }
    }

    @MainActor
    func testAServerWithoutHomeCardsIsNeverAskedForThem() async throws {
        let server = CardServer()
        await server.set(serves: false)
        let cards = HomeCards(client: AgentClient(transport: server, token: "t"))
        let seen = expectation(description: "read")
        seen.isInverted = true
        let cancel = cards.watch { if !$0.isEmpty { seen.fulfill() } }
        cards.load()
        await fulfillment(of: [seen], timeout: 0.3)
        cancel()
        let paths = await server.requests.map(\.path)
        XCTAssertFalse(paths.contains("GET /v0/home-cards"))
        XCTAssertEqual(cards.cards, [])
    }

    @MainActor
    func testCardsAreReadAndWatchersHearThem() async throws {
        let cards = HomeCards(client: AgentClient(transport: CardServer(), token: "t"))
        let heard = expectation(description: "cards")
        let cancel = cards.watch { if $0.count == 3 { heard.fulfill() } }
        cards.load()
        await fulfillment(of: [heard], timeout: 2)
        cancel()
        XCTAssertEqual(cards.cards.map(\.id), ["audit-deps", "grinder", "blank"])
    }

    @MainActor
    func testAFailedReadShowsNoneQuietly() async throws {
        let server = CardServer()
        let cards = HomeCards(client: AgentClient(transport: server, token: "t"))
        let first = expectation(description: "first")
        var cancel = cards.watch { if !$0.isEmpty { first.fulfill() } }
        cards.load()
        await fulfillment(of: [first], timeout: 2)
        cancel()
        await server.set(listStatus: 500)
        let cleared = expectation(description: "cleared")
        cancel = cards.watch { if $0.isEmpty { cleared.fulfill() } }
        cards.load()
        await fulfillment(of: [cleared], timeout: 2)
        cancel()
        XCTAssertEqual(cards.cards, [])
    }

    @MainActor
    func testALoadAskedForWhileReadingReadsOnceMoreAfter() async throws {
        final class Counter: @unchecked Sendable { var reads = 0; let lock = NSLock() }
        let counter = Counter()
        let cards = HomeCards {
            counter.lock.withLock { counter.reads += 1 }
            try await Task.sleep(for: .milliseconds(50))
            let reads = counter.lock.withLock { counter.reads }
            return [HomeCard(id: "\(reads)", title: "t", text: "", actionLabel: "go")]
        }
        let done = expectation(description: "second read")
        let cancel = cards.watch { if $0.first?.id == "2" { done.fulfill() } }
        cards.load(); cards.load(); cards.load()
        await fulfillment(of: [done], timeout: 2)
        cancel()
        XCTAssertEqual(counter.lock.withLock { counter.reads }, 2, "asks while reading make one more read, not one each")
    }
}
