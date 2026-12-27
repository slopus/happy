@testable import HappyCore
import HappyWire
import XCTest

/// Search narrowed to one kind of thing (`Search.Scope`), as desktop's
/// palette narrows it.
final class SearchScopeTests: XCTestCase {
    private func result(_ json: String) throws -> Search.Result {
        try JSONDecoder().decode(Search.Result.self, from: Data(json.utf8))
    }

    private func types(_ scope: Search.Scope) -> [String]? {
        Search.request("launch", v2: true, scope: scope)["types"]?.arrayValue?.compactMap(\.stringValue)
    }

    func testEachScopeAsksForItsOwnTypes() {
        XCTAssertEqual(types(.channels), ["channel", "message"])
        XCTAssertEqual(types(.people), ["user"])
        XCTAssertEqual(types(.agents), ["agent", "task", "bot", "automaton", "message"])
        XCTAssertEqual(types(.artifacts), ["artifact", "document", "todo", "calendar_event"])
        XCTAssertEqual(Search.request("launch", v2: true, scope: .everything), Search.request("launch", v2: true), "everything asks as before")
        for scope in Search.Scope.allCases {
            XCTAssertEqual(Search.request("launch", v2: true, scope: scope)["limit"], .number(scope == .everything ? 20 : 50))
            XCTAssertNil(Search.request("launch", scope: scope)["types"], "a server without searchV2 is sent none")
        }
    }

    func testTheyAreOfferedInDesktopsOrderByItsWords() {
        XCTAssertEqual(Search.Scope.allCases.map(\.label), ["Everything", "Channels", "People", "Agents", "Artifacts"])
    }

    func testAResultBelongsToOneKind() throws {
        func scope(_ type: String, _ more: String = "") throws -> Search.Scope? {
            Search.scope(try result(#"{"type":"\#(type)","key":"k","rank":1\#(more)}"#))
        }
        XCTAssertEqual(try scope("channel"), .channels)
        XCTAssertEqual(try scope("message", #","channelId":"c1","messageId":"m1""#), .channels)
        XCTAssertEqual(try scope("message", #","agentId":"a1","messageId":"m1""#), .agents)
        XCTAssertNil(try scope("message"))
        XCTAssertEqual(try scope("user"), .people)
        for type in ["agent", "task", "bot", "automaton"] { XCTAssertEqual(try scope(type), .agents) }
        for type in ["artifact", "document", "todo", "calendar_event"] { XCTAssertEqual(try scope(type), .artifacts) }
        for type in ["page", "space", "vault_file", "project"] { XCTAssertNil(try scope(type), type) }
    }

    /// Answers every search with one thing of each kind, whatever is asked,
    /// as a server without `searchV2` does.
    private actor Everything: AgentTransport {
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            HTTP1Response(status: 200, body: Data(#"""
            {"results":[{"type":"agent","key":"agent:a1","rank":1,"agentId":"a1","title":"Launch","kind":"task"},
                        {"type":"user","key":"user:u1","rank":2,"userId":"u1","name":"Ada"},
                        {"type":"document","key":"document:d1","rank":3,"artifactId":"d1","name":"Launch FAQ"},
                        {"type":"message","key":"message:m1","rank":4,"agentId":"a1","messageId":"m1","snippet":"launch"},
                        {"type":"message","key":"message:m2","rank":5,"channelId":"c1","messageId":"m2","snippet":"launch"},
                        {"type":"page","key":"page:activity","rank":6,"pageId":"activity","name":"Activity"}],"truncated":false,"partial":false}
            """#.utf8))
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }

    func testAnAnswerOfEveryKindIsNarrowedOnThePhone() async throws {
        let client = AgentClient(transport: Everything(), token: "test")
        func keys(_ scope: Search.Scope) async throws -> [String] { try await client.search("launch", scope: scope).results.map(\.key) }
        let channels = try await keys(.channels), people = try await keys(.people), agents = try await keys(.agents)
        let artifacts = try await keys(.artifacts), everything = try await keys(.everything)
        XCTAssertEqual(channels, ["message:m2"])
        XCTAssertEqual(people, ["user:u1"])
        XCTAssertEqual(agents, ["agent:a1", "message:m1"])
        XCTAssertEqual(artifacts, ["document:d1"])
        XCTAssertEqual(everything.count, 6)
    }

    // MARK: The phone's half

    private var rows: [Row] {
        var task = Row(id: "space:s1", nodeId: "n1", kind: .space, label: "Launch week", agentId: "a1", spaceId: "s1", targetKind: "task")
        task.activityTime = 10
        var chat = Row(id: "session:a2", nodeId: "n2", kind: .session, label: "Ask about lunch", agentId: "a2")
        chat.activityTime = 30
        var channel = Row(id: "channel:c1", nodeId: "n3", kind: .space, label: "launch", targetKind: MessagingRows.channelKind)
        channel.targetId = "c1"
        return [task, chat, channel, PlaceRows.activity()]
    }

    private let site = ArtifactSummary(id: "r1", type: "html", title: "Launch site", latestVersion: 1, entry: nil, createdAt: 1, updatedAt: 25)

    private func local(_ query: String, _ scope: Search.Scope) -> [Search.Found] {
        Search.local(rows: rows, artifacts: [site], query: query, scope: scope).map(\.found)
    }

    func testANarrowedScopeFindsOnlyItsKind() {
        XCTAssertEqual(local("launch", .channels).map(\.label), ["launch"])
        XCTAssertEqual(local("launch", .agents).map(\.label), ["Launch week"])
        XCTAssertEqual(local("launch", .artifacts).map(\.label), ["Launch site"])
        XCTAssertEqual(local("launch", .people).count, 0)
        XCTAssertEqual(local("launch", .everything).count, 3)
    }

    func testWithNothingTypedItListsAllOfItsKindLatestFirst() {
        XCTAssertEqual(local("", .agents).map(\.label), ["Ask about lunch", "Launch week"])
        XCTAssertEqual(local("  ", .channels).map(\.label), ["launch"])
        XCTAssertEqual(local("", .artifacts).map(\.label), ["Launch site"])
    }

    func testPeopleAreTheTeamByNameThenByMatch() {
        let team = [TeamUser(id: "u3", name: "Noor Kadan", photo: nil), TeamUser(id: "u1", name: "Ada Lovelace", photo: nil),
                    TeamUser(id: "u2", name: "Hannah Ada", photo: nil), TeamUser(id: "u4", name: "", photo: nil)]
        XCTAssertEqual(Search.teammates(team, query: "").map(\.id), ["u1", "u2", "u3"])
        XCTAssertEqual(Search.teammates(team, query: "ada").map(\.id), ["u1", "u2", "u3"], "it starts a name, a word, then is inside one")
        XCTAssertEqual(Search.teammates(team, query: "noor").map(\.id), ["u3"])
    }

    func testANarrowedListHoldsFifty() {
        let remote = (1...80).map { (key: "document:r\($0)", rank: $0) }
        XCTAssertEqual(Search.found(local: (1...80).map { "artifact:l\($0)" }, remote: remote, limit: Search.Scope.artifacts.foundLimit).count, 50)
        XCTAssertEqual(Search.Scope.everything.foundLimit, Search.foundLimit)
    }

    // MARK: A channel's message

    func testAChannelsMessageIsItsWordsUnderItsChannelAndOpensOnIt() throws {
        let hit = try result(#"""
        {"type":"message","key":"message:m1","rank":1,"agentId":null,"channelId":"c1","messageId":"m1","authorUserId":"u1","role":null,
         "snippet":"Friday’s launch","createdAt":1794614400000}
        """#)
        XCTAssertEqual(hit.authorUserId, "u1")
        var row = Row(id: "channel:c1", nodeId: "n3", kind: .space, label: "design", targetKind: MessagingRows.channelKind)
        row.targetId = "c1"
        let title = MessagingRows.screenTitle(row)
        let names = Search.Names(channels: ["c1": row], people: ["u1": "Ada"], timeZone: TimeZone(identifier: "UTC")!, locale: Locale(identifier: "en_US"), v2: true)
        let shown = try XCTUnwrap(Search.shown(hit, names: names))
        XCTAssertEqual([shown.title, shown.detail], ["Friday’s launch", "\(title) · Ada · Nov 14"])
        XCTAssertEqual(shown.opens, .channelMessage(channelId: "c1", messageId: "m1", title: title))
        // One the phone doesn't list still opens.
        let unknown = try XCTUnwrap(Search.shown(hit, names: Search.Names(timeZone: TimeZone(identifier: "UTC")!, locale: Locale(identifier: "en_US"), v2: true)))
        XCTAssertEqual(unknown.detail, "Channel · Nov 14")
        XCTAssertEqual(unknown.opens, .channelMessage(channelId: "c1", messageId: "m1", title: ""))
    }
}
