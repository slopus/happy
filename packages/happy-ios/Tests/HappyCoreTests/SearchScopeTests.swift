@testable import HappyCore
import HappyWire
import XCTest

/// Search narrowed to one kind of thing, as desktop's ⌘K palette's scope
/// tabs narrow it (happy-desktop `scopedSections`, `SCOPE_TYPES`): what the
/// computer is asked, which of its results each scope keeps, and what the
/// phone finds of its own under each.
final class SearchScopeTests: XCTestCase {
    private func result(_ json: String) throws -> Search.Result {
        try JSONDecoder().decode(Search.Result.self, from: Data(json.utf8))
    }

    private func types(_ body: JSONValue) -> [String]? {
        body["types"]?.arrayValue?.compactMap(\.stringValue)
    }

    func testAV2SearchAsksOnlyForItsScopesTypes() {
        XCTAssertEqual(types(Search.request("launch", v2: true, scope: .channels)), ["channel", "message"])
        XCTAssertEqual(types(Search.request("launch", v2: true, scope: .people)), ["user"])
        XCTAssertEqual(types(Search.request("launch", v2: true, scope: .agents)), ["agent", "task", "bot", "automaton", "message"])
        XCTAssertEqual(types(Search.request("launch", v2: true, scope: .artifacts)), ["artifact", "document", "todo", "calendar_event"])
        // Everything asks as it always did.
        XCTAssertEqual(Search.request("launch", v2: true, scope: .everything), Search.request("launch", v2: true))
        XCTAssertEqual(types(Search.request("launch", v2: true))?.count, 18)
        // Without searchV2 nothing is named, whatever the scope; the phone narrows what comes.
        for scope in Search.Scope.allCases {
            XCTAssertEqual(Search.request("launch", scope: scope), .object(["q": .string("launch"), "limit": .number(20)]))
        }
    }

    func testEachScopeKeepsOnlyItsKindOfResult() throws {
        let chatMessage = try result(#"{"type":"message","key":"message:m1","rank":1,"agentId":"a1","messageId":"m1"}"#)
        let channelMessage = try result(#"{"type":"message","key":"message:m2","rank":2,"agentId":null,"channelId":"c1","messageId":"m2"}"#)
        let byType = { (type: String) in Search.Result(type: type, key: "\(type):1", rank: 1) }
        func kept(_ scope: Search.Scope) -> [String] {
            ([chatMessage, channelMessage] + ["channel", "user", "agent", "task", "bot", "automaton", "artifact", "document", "todo", "calendar_event",
                                               "space", "surface", "project", "vault_file", "skill"].map(byType))
                .filter(scope.admits).map(\.key)
        }
        XCTAssertEqual(kept(.channels), ["message:m2", "channel:1"])
        XCTAssertEqual(kept(.people), ["user:1"])
        XCTAssertEqual(kept(.agents), ["message:m1", "agent:1", "task:1", "bot:1", "automaton:1"])
        XCTAssertEqual(kept(.artifacts), ["artifact:1", "document:1", "todo:1", "calendar_event:1"])
        XCTAssertEqual(kept(.everything).count, 17)
    }

    /// The sidebar holds a task, a chat, a channel, a vault and a Space; the
    /// catalog an artifact; the team two people.
    private func held() -> (rows: [Row], artifacts: [ArtifactSummary], people: [TeamUser]) {
        var task = Row(id: "space:s1", nodeId: "n1", kind: .space, label: "Launch week", agentId: "a1", spaceId: "s1", targetKind: "task")
        task.targetId = "t1"
        task.activityTime = 10
        var chat = Row(id: "session:a2", nodeId: "n2", kind: .session, label: "Ask about launch", agentId: "a2")
        chat.activityTime = 30
        var channel = Row(id: "channel:c1", nodeId: "n3", kind: .space, label: "launch", targetKind: MessagingRows.channelKind)
        channel.targetId = "c1"
        channel.activityTime = 20
        var dm = Row(id: "channel:c2", nodeId: "n4", kind: .space, label: "Ada", targetKind: MessagingRows.channelKind)
        dm.targetId = "c2"
        dm.activityTime = 40
        var space = Row(id: "space:s5", nodeId: "n5", kind: .space, label: "Launch board", targetKind: "space")
        space.targetId = "p1"
        let artifact = ArtifactSummary(id: "r1", type: "html", title: "Launch site", latestVersion: 1, entry: nil, createdAt: 1, updatedAt: 25)
        let people = [TeamUser(id: "u1", name: "Ada Launchbury", role: "designer"), TeamUser(id: "u2", name: "Grace")]
        return ([task, chat, channel, dm, space], [artifact], people)
    }

    func testANarrowedScopeFindsOnlyItsKind() {
        let (rows, artifacts, people) = held()
        func found(_ scope: Search.Scope, _ query: String) -> [String] {
            Search.local(rows: rows, artifacts: artifacts, people: people, scope: scope, query: query).map(\.key)
        }
        XCTAssertEqual(found(.channels, "launch"), ["channel:c1"])
        XCTAssertEqual(found(.agents, "launch"), ["agent:a1", "agent:a2"])
        XCTAssertEqual(found(.artifacts, "launch"), ["artifact:r1"])
        XCTAssertEqual(found(.people, "launch"), ["user:u1"])
        // Everything finds what it always did, and never the team.
        XCTAssertEqual(found(.everything, "launch"), ["artifact:r1", "channel:c1", "agent:a1", "space:p1", "agent:a2"])
        XCTAssertEqual(Search.local(rows: rows, artifacts: artifacts, people: people, query: "launch").map(\.key), found(.everything, "launch"))
    }

    func testAnEmptyQueryListsAllOfAScopesKindTheLatestFirst() {
        let (rows, artifacts, people) = held()
        func found(_ scope: Search.Scope) -> [String] {
            Search.local(rows: rows, artifacts: artifacts, people: people, scope: scope, query: "  ").map(\.key)
        }
        XCTAssertEqual(found(.channels), ["channel:c2", "channel:c1"])
        XCTAssertEqual(found(.agents), ["agent:a2", "agent:a1"])
        XCTAssertEqual(found(.artifacts), ["artifact:r1"])
        // The team in the order given, each with what they do.
        XCTAssertEqual(found(.people), ["user:u1", "user:u2"])
        XCTAssertEqual(Search.local(rows: [], people: people, scope: .people, query: "").map(\.detail), ["designer", nil])
        // Everything has nothing to find in no words.
        XCTAssertEqual(found(.everything), [])
    }

    func testAPersonFusesUnderTheirUserKey() {
        var person = Search.Result(type: "user", key: "user-result:9", rank: 1)
        person.userId = "u1"
        XCTAssertEqual(Search.fusionKey(person), "user:u1")
    }

    func testAChannelsMessageOpensItsChannelOnIt() throws {
        let message = try result(#"""
        {"type":"message","key":"message:m2","rank":1,"agentId":null,"channelId":"c1","messageId":"m2","snippet":"Launch  moves to Friday","createdAt":1794614400000}
        """#)
        let names = Search.Names(channels: ["c1": "launch"], timeZone: TimeZone(identifier: "UTC")!, locale: Locale(identifier: "en_US"), v2: true)
        let shown = try XCTUnwrap(Search.shown(message, names: names))
        XCTAssertEqual(shown.title, "Launch moves to Friday")
        XCTAssertEqual(shown.detail, "launch · Nov 14")
        XCTAssertEqual(shown.glyph, "hash")
        XCTAssertEqual(shown.opens, .channelMessage(channelId: "c1", messageId: "m2", title: "launch"))
        // A channel the phone doesn't name says it is one.
        XCTAssertEqual(Search.shown(message, names: Search.Names(timeZone: TimeZone(identifier: "UTC")!, locale: Locale(identifier: "en_US"), v2: true))?.detail, "Channel · Nov 14")
        // Only a searchV2 server's messages name their channel.
        XCTAssertNil(Search.shown(message, names: Search.Names()))
    }
}
