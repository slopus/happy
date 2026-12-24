import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// A server that names people (`GET /v0/users?ids=…`) and answers agents
/// by ID (`GET /v0/agents/:id`). A people read can be made to fail, the
/// first `failing` of them; each read's IDs and whether it answered are kept.
private actor PeopleServer: AgentTransport {
    var people: [String: String] = [:]
    /// By agent ID: a title, or the status and code it is refused with.
    var agents: [String: Result<String, Refusal>] = [:]
    var failing = 0
    private(set) var userReads: [(ids: [String], answered: Bool)] = []
    private(set) var agentReads: [String] = []

    struct Refusal: Error { let status: Int; let code: String? }

    func set(people: [String: String]) { self.people = people }
    func set(agent id: String, _ answer: Result<String, Refusal>) { agents[id] = answer }
    func fail(_ reads: Int) { failing = reads }

    nonisolated func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await respond(path)
    }

    private func respond(_ path: String) throws -> HTTP1Response {
        if path.hasPrefix("/v0/users?ids=") {
            let ids = path.dropFirst("/v0/users?ids=".count).split(separator: ",").map(String.init)
            if failing > 0 {
                failing -= 1
                userReads.append((ids, false))
                return HTTP1Response(status: 500, body: Data(#"{"error":"down"}"#.utf8))
            }
            userReads.append((ids, true))
            let users = ids.compactMap { id in people[id].map { JSONValue.object(["id": .string(id), "name": .string($0)]) } }
            return HTTP1Response(status: 200, body: try JSONEncoder().encode(JSONValue.object(["users": .array(users)])))
        }
        if path.hasPrefix("/v0/agents/") {
            let id = String(path.dropFirst("/v0/agents/".count))
            agentReads.append(id)
            switch agents[id] {
            case .success(let title)?:
                let agent: JSONValue = .object(["id": .string(id), "workspaceId": .string("w-" + id), "title": .string(title), "status": .string("idle")])
                return HTTP1Response(status: 200, body: try JSONEncoder().encode(JSONValue.object(["agent": agent])))
            case .failure(let refusal)?:
                let body: JSONValue = .object(["error": .string("refused"), "code": refusal.code.map(JSONValue.string) ?? .null])
                return HTTP1Response(status: refusal.status, body: try JSONEncoder().encode(body))
            case nil:
                return HTTP1Response(status: 404, body: Data(#"{"error":"not found"}"#.utf8))
            }
        }
        return HTTP1Response(status: 404, body: Data("{}".utf8))
    }

    nonisolated func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    nonisolated func close() async {}
}

/// The references the store last published.
private actor Published {
    private(set) var references = References()
    func set(_ references: References) { self.references = references }
}

/// People and agents messages name, read by ID: a person who exists reads
/// as "@" and their name; only one the server answered without reads as
/// not there, and a read that failed is asked again. An agent private to
/// the reader reads as "an agent you don't have access to", one not there
/// as before.
final class ReferenceReadsTests: XCTestCase {
    private var server: PeopleServer!
    private var store: Store!
    private var published: Published!
    private var watching: Task<Void, Never>?

    override func setUp() async throws {
        server = PeopleServer()
        store = Store(client: AgentClient(transport: server, token: "t"))
        let published = Published()
        self.published = published
        let store = store!
        watching = Task { for await snapshot in store.updates { await published.set(snapshot.references) } }
    }

    override func tearDown() async throws {
        watching?.cancel()
        await store.stop()
    }

    private func eventually(_ what: String, _ condition: @escaping @Sendable (References) -> Bool) async throws {
        for _ in 0..<200 {
            if condition(await published.references) { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("not in time: \(what)")
    }

    private func view(_ kind: String, _ id: String) async -> References.View {
        await published.references.view(.init(kind: kind, id: id))
    }

    func testAMemberTheReaderSharesNothingWithReadsAsTheirName() async throws {
        // No task, bot or Surface holds them: the server names them anyway.
        await server.set(people: ["u-stranger": "Dana"])
        let text = "Thanks, <happy-user id=\"u-stranger\"/>, and [you](happy://users/u-stranger)."
        let unknown = await published.references.unknownUsers(in: text)
        XCTAssertEqual(unknown, ["u-stranger"])
        await store.readUsers(unknown)
        try await eventually("the name") { $0.users["u-stranger"] != nil }
        let references = await published.references
        XCTAssertEqual(references.view(.init(kind: "user", id: "u-stranger")), .mention("@Dana", me: false))
        XCTAssertEqual(HappyReferences.markdown(text, instanceId: nil, view: references.view),
                       "Thanks, [@Dana](happy://users/u-stranger), and [@Dana](happy://users/u-stranger).")
        XCTAssertTrue(references.missingUsers.isEmpty)
    }

    func testAMentionInTheReadersOwnBotConversationReadsAsTheirName() async throws {
        // The reader's Chief of Staff names a member and a guest who have no
        // part in it; the lists hold the bot, and no task or team names them.
        await store.externalDirectory(owners: [.object([
            "id": .string("b1"), "name": .string("Chief of Staff"),
            "agent": .object(["id": .string("a-cos"), "workspaceId": .string("w-cos")]),
        ])], surfaces: [])
        await server.set(people: ["u-kirill": "Kirill", "ext_9f2": "Guest Pat"])
        let reply = "Ask <happy-user id=\"u-kirill\"/> or [Pat](happy://users/ext_9f2) in <happy-agent id=\"a-cos\"/>."
        try await eventually("the bot") { $0.agents["a-cos"] != nil }
        let unknown = await published.references.unknownUsers(in: reply)
        XCTAssertEqual(unknown, ["u-kirill", "ext_9f2"])
        await store.readUsers(unknown)
        try await eventually("the names") { $0.users.count == 2 }
        // The guest's ID is asked in the same batch, as written.
        let reads = await server.userReads
        XCTAssertEqual(reads.count, 1)
        XCTAssertEqual(Set(reads[0].ids), ["u-kirill", "ext_9f2"])
        let references = await published.references
        XCTAssertEqual(HappyReferences.markdown(reply, instanceId: nil, view: references.view),
                       "Ask [@Kirill](happy://users/u-kirill) or [@Guest Pat](happy://users/ext_9f2) in [Chief of Staff](happy://agents/a-cos).")
        XCTAssertTrue(references.missingUsers.isEmpty)
    }

    func testAPersonTheServerAnsweredWithoutReadsAsUnavailable() async throws {
        await server.set(people: ["u-steve": "Steve"])
        await store.readUsers(["u-steve", "u-gone"])
        try await eventually("the answer") { $0.users["u-steve"] != nil }
        let references = await published.references
        XCTAssertEqual(references.view(.init(kind: "user", id: "u-gone")), .text("an unavailable user"))
        XCTAssertEqual(references.missingUsers, ["u-gone"])
        // Not there is final: it isn't asked again.
        await store.readUsers(["u-gone"])
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.userReads.count
        XCTAssertEqual(reads, 1)
    }

    func testABatchThatFailsMarksNoneOfItsIDsMissing() async throws {
        // 150 people read in two batches of at most 100; the first fails.
        let ids = (0..<150).map { "u-\($0)" }
        await server.set(people: Dictionary(uniqueKeysWithValues: ids.filter { $0 != "u-7" }.map { ($0, "Name \($0)") }))
        await server.fail(1)
        await store.readUsers(ids)
        try await eventually("the answered batch") { !$0.users.isEmpty }
        let reads = await server.userReads
        XCTAssertEqual(reads.map(\.answered), [false, true])
        let failed = reads[0].ids
        let answered = reads[1].ids
        XCTAssertEqual(Set(failed + answered), Set(ids))
        let references = await published.references
        // Only the answered batch's unnamed ID is missing, if it was in it.
        XCTAssertEqual(references.missingUsers, answered.contains("u-7") ? ["u-7"] : [])
        for id in failed {
            XCTAssertNil(references.users[id])
            XCTAssertFalse(references.missingUsers.contains(id))
            XCTAssertEqual(references.view(.init(kind: "user", id: id)), .mention("@…", me: false))
        }
        for id in answered where id != "u-7" {
            XCTAssertEqual(references.view(.init(kind: "user", id: id)), .mention("@Name \(id)", me: false))
        }
        // The failed batch is asked again when the stream opens, and named.
        await store.externalOpened(missedBefore: nil)
        try await eventually("the failed batch read again") { references in failed.allSatisfy { $0 == "u-7" || references.users[$0] != nil } }
        let missing = await published.references.missingUsers
        XCTAssertEqual(missing, ["u-7"])
    }

    func testAComputerWithoutPeopleMarksNoOneMissing() async throws {
        // Standalone, `/v0/users` names only guests: an answer naming no one says nothing.
        await store.readUsers(["u-owner"])
        for _ in 0..<50 where await server.userReads.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.userReads.map(\.answered)
        XCTAssertEqual(reads, [true])
        let references = await published.references
        XCTAssertTrue(references.missingUsers.isEmpty)
        XCTAssertEqual(references.view(.init(kind: "user", id: "u-owner")), .mention("@…", me: false))
    }

    func testADirectMessageNamesItsPeopleAndAFailedReadIsAskedAgain() async throws {
        // DMs with 150 people, none in a team list the bootstrap named; the
        // first batch of the read fails.
        let ids = (0..<150).map { "u-\($0)" } + ["ext_guest"]
        await server.set(people: Dictionary(uniqueKeysWithValues: ids.map { ($0, "Name \($0)") }))
        await server.fail(1)
        let library = MessagingLibrary(routes: AgentClient(transport: server, token: "t"), keep: nil)
        await library.identify("me", people: [:])
        await library.requestPeople(ids)
        for _ in 0..<200 where await server.userReads.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.userReads
        XCTAssertEqual(reads.map(\.answered), [false, true])
        var people = await library.current.people
        XCTAssertEqual(Set(people.keys), Set(reads[1].ids))
        // A failed one is "Someone" for now, never for good: asked again, it is named.
        let failed = reads[0].ids[0]
        let dm = try JSONDecoder().decode(MessagingWire.Channel.self, from: Data(#"{"id":"d","kind":"dm","dmUserIds":["me","\#(failed)"]}"#.utf8))
        XCTAssertEqual(MessagingRules.title(dm, me: "me", names: people.mapValues(\.name)), "Someone")
        await library.requestPeople(ids)
        for _ in 0..<200 where await library.current.people.count < ids.count { try await Task.sleep(for: .milliseconds(10)) }
        people = await library.current.people
        XCTAssertEqual(people.count, ids.count)
        XCTAssertEqual(MessagingRules.title(dm, me: "me", names: people.mapValues(\.name)), "Name \(failed)")
        // Those answered aren't asked again.
        let asked = await server.userReads.dropFirst(2).flatMap(\.ids)
        XCTAssertEqual(Set(asked), Set(reads[0].ids))
    }

    func testAnAgentPrivateToTheReaderSaysTheReaderHasNoAccess() async throws {
        await server.set(agent: "a-private", .failure(.init(status: 403, code: "no_access")))
        await server.set(agent: "a-open", .success("Quarterly plan"))
        let text = "See <happy-agent id=\"a-private\"/>, [this](happy://agents/a-open) and <happy-agent id=\"a-gone\"/>."
        let unread = await published.references.unreadAgents(in: text)
        XCTAssertEqual(unread, ["a-private", "a-gone", "a-open"])
        await store.readAgents(unread)
        try await eventually("the agents") { $0.agentsRead.count == 3 }
        let references = await published.references
        XCTAssertEqual(references.agentsRead, ["a-private": .private, "a-open": .ready(title: "Quarterly plan"), "a-gone": .missing])
        XCTAssertEqual(HappyReferences.markdown(text, instanceId: nil, view: references.view),
                       "See [an agent you don't have access to](happy://agents/a-private), [Quarterly plan](happy://agents/a-open) and an unavailable agent.")
        // One it may see opens like any other; a private one is a link whose
        // tap says so and opens nothing; a missing one is words.
        XCTAssertEqual(references.entity(.init(kind: "agent", id: "a-open")), .init(label: "Quarterly plan", agentId: "a-open"))
        XCTAssertNil(references.entity(.init(kind: "agent", id: "a-private")))
        XCTAssertTrue(references.isPrivate(.init(kind: "agent", id: "a-private")))
        XCTAssertNil(references.entity(.init(kind: "agent", id: "a-gone")))
        XCTAssertFalse(references.isPrivate(.init(kind: "agent", id: "a-gone")))
        XCTAssertEqual(ChatLinks.kind("happy://agents/a-private", references: references), .here(HappyLink("happy://agents/a-private")!, busy: false))
        XCTAssertEqual(ChatLinks.kind("happy://agents/a-gone", references: references), .words)
        // Each is asked once.
        XCTAssertEqual(references.unreadAgents(in: text), [])
        await store.readAgents(unread)
        try await Task.sleep(for: .milliseconds(100))
        let asked = await server.agentReads
        XCTAssertEqual(asked.sorted(), ["a-gone", "a-open", "a-private"])
    }

    func testAnAgentRefusedOtherwiseIsAskedAgainNotMarkedMissing() async throws {
        await server.set(agent: "a1", .failure(.init(status: 403, code: "forbidden")))
        await server.set(agent: "a2", .failure(.init(status: 500, code: nil)))
        await store.readAgents(["a1", "a2"])
        for _ in 0..<100 where await server.agentReads.count < 2 { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
        let references = await published.references
        XCTAssertTrue(references.agentsRead.isEmpty)
        XCTAssertEqual(references.unreadAgents(in: "<happy-agent id=\"a1\"/> <happy-agent id=\"a2\"/>"), ["a1", "a2"])
        // Asked again when the stream opens.
        await server.set(agent: "a1", .failure(.init(status: 403, code: "no_access")))
        await server.set(agent: "a2", .success("Back"))
        await store.externalOpened(missedBefore: nil)
        try await eventually("read again") { $0.agentsRead.count == 2 }
        let private1 = await view("agent", "a1")
        let open2 = await view("agent", "a2")
        XCTAssertEqual(private1, .link("an agent you don't have access to"))
        XCTAssertEqual(open2, .link("Back"))
    }
}
