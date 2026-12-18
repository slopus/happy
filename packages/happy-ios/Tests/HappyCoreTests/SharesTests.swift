import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Sharing a Space or an automaton (`Shares`): the wire's items, lists and
/// refusals, and what was shared with the person merged into Recent.
final class SharesTests: XCTestCase {
    private let space = "spaceboard0000000000000a"

    func testItemsAreTheWiresKeys() {
        XCTAssertEqual(Shares.Item("space:s1"), .space("s1"))
        XCTAssertEqual(Shares.Item("automaton:a1"), .automaton("a1"))
        XCTAssertNil(Shares.Item("task:t1"))
        XCTAssertNil(Shares.Item("space:"))
        XCTAssertEqual(Shares.Item.automaton("a1").key, "automaton:a1")
        XCTAssertEqual(Shares.Item.space("s1").viewerTarget, .space("s1"))
    }

    func testTheListKeepsWhatOpensNewestFirstAndPassesOverTheRest() throws {
        let answer = try JSONValue.decode(Data(#"""
        {"shares":[
          {"item":"automaton:a1","title":"Nightly","byUserId":"anna","at":1000,"message":null,"new":true,"agentId":"agent-a1","canShare":true},
          {"item":"space:\#(space)","title":"Board","byUserId":"max","at":3000,"message":"Look","new":false},
          {"item":"automaton:a2","title":"No conversation","byUserId":"max","at":4000,"message":null,"new":true},
          {"item":"whiteboard:w1","title":"Unknown","byUserId":"max","at":5000,"message":null,"new":true},
          {"item":"space:\#(space)","byUserId":"max"}
        ]}
        """#.utf8))
        let entries = Shares.entries(answer)
        XCTAssertEqual(entries.map(\.item), [.space(space), .automaton("a1")])
        XCTAssertEqual(entries[0].message, "Look")
        XCTAssertFalse(entries[0].canShare, "missing is no")
        XCTAssertTrue(entries[1].canShare)
        XCTAssertEqual(entries[1].agentId, "agent-a1")
        XCTAssertEqual(Shares.seen(.automaton("a1"), in: entries).map(\.new), [false, false])
    }

    func testTheRequestNamesEachPersonOnceAndOnlyAMessageWithWords() {
        let body = Shares.request(.space("s1"), userIds: ["u1", "u2", "u1", ""], message: "  \n ", mutationId: "m1")
        XCTAssertEqual(body, .object(["item": .string("space:s1"), "userIds": .array([.string("u1"), .string("u2")]), "mutationId": .string("m1")]))
        let long = Shares.request(.automaton("a1"), userIds: ["u1"], message: " " + String(repeating: "x", count: 600), mutationId: "m2")
        XCTAssertEqual(long["message"]?.stringValue?.count, Shares.maxMessage)
    }

    func testRefusalsSayWhy() {
        XCTAssertEqual(Shares.Failure(AgentClientError.status(403, code: nil, message: nil)), .notAllowed)
        XCTAssertEqual(Shares.Failure(AgentClientError.status(404, code: nil, message: nil)), .notVisible)
        XCTAssertEqual(Shares.Failure(AgentClientError.status(400, code: "bad_users", message: nil)), .badPeople)
        XCTAssertEqual(Shares.Failure(AgentClientError.status(409, code: "too_many", message: nil)), .tooMany)
        XCTAssertEqual(Shares.Failure(AgentClientError.status(500, code: nil, message: nil)), .other)
        XCTAssertEqual(Shares.Failure(URLError(.timedOut)), .other)
    }

    func testAutomataAreKeptByTheirConversation() throws {
        let listed = try JSONValue.decode(Data(#"""
        {"automata":[
          {"id":"a1","name":"Nightly","username":"nightly","agentId":"agent-a1","canShare":true},
          {"id":"a2","name":"Gone","agentId":"agent-a2","archivedAt":5},
          {"id":"a3","name":"Headless"}
        ]}
        """#.utf8))
        let found = Automaton.byAgent(listed)
        XCTAssertEqual(Array(found.keys), ["agent-a1"])
        XCTAssertEqual(found["agent-a1"]?.canShare, true)
        // A server that names the list `automaton` is read the same.
        let named = try JSONValue.decode(Data(#"{"automaton":[{"id":"a1","name":"Nightly","agentId":"agent-a1"}]}"#.utf8))
        XCTAssertEqual(Automaton.byAgent(named)["agent-a1"]?.canShare, false)
    }

    // MARK: Recent

    private static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],"bots":[],
     "tasks":[
       {"id":"t1","name":"Newest","agent":{"id":"t1-agent","workspaceId":"w1","status":"idle","lastActivityAt":5000}},
       {"id":"t2","name":"Oldest","agent":{"id":"t2-agent","workspaceId":"w2","status":"idle","lastActivityAt":1000}}],
     "taskMemberships":[{"taskId":"t1","orderKey":"a"},{"taskId":"t2","orderKey":"b"}],
     "taskPins":{"revision":1,"groups":[]}}
    """#

    func testSharedThingsMergeIntoRecentByWhenTheyWereShared() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
        let shares = [
            Shares.Entry(item: .space(space), title: "Board", byUserId: "anna", at: 3000, new: true),
            Shares.Entry(item: .automaton("a1"), title: "Nightly", byUserId: "max", at: 500, new: false, agentId: "agent-a1", canShare: true),
        ]
        let users = ["anna": TeamUser(id: "anna", name: "Anna", photo: nil)]
        let rows = SidebarRows.make(desktop, settings: [:], users: users, shares: shares)
        let recent = rows.drop { $0.id != "direct:tasks" }.dropFirst()
        XCTAssertEqual(recent.map(\.id), ["task:t1", "shared:space:\(space)", "task:t2", "shared:automaton:a1"])
        let board = try XCTUnwrap(rows.first { $0.id == "shared:space:\(space)" })
        XCTAssertTrue(board.isNew)
        XCTAssertEqual(board.sharedByName, "Anna")
        XCTAssertEqual(board.targetKind, "space")
        XCTAssertEqual(board.targetId, space)
        XCTAssertEqual(Search.key(board), "space:\(space)")
        let nightly = try XCTUnwrap(rows.first { $0.id == "shared:automaton:a1" })
        XCTAssertFalse(nightly.isNew)
        XCTAssertEqual(nightly.agentId, "agent-a1")
        XCTAssertEqual(Search.key(nightly), "agent:agent-a1")
    }

    func testAServerWithoutTasksListsThemUnderRecent() throws {
        let text = Self.fixture.replacingOccurrences(of: #""tasks":["#, with: #""tasksGone":["#)
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(text.utf8))
        let rows = SidebarRows.make(desktop, settings: [:], shares: [Shares.Entry(item: .space(space), title: "Board", byUserId: "anna", at: 3000, new: true)])
        XCTAssertEqual(rows.filter { $0.kind == .section }.map(\.label), ["Bots", "Recent"])
        XCTAssertEqual(rows.last?.id, "shared:space:\(space)")
    }

    func testAnOpenedSpaceIsListedOnceUnlessItIsNew() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
        let opened = [SpaceApp.Opened(id: space, title: "Board", preview: false)]
        let seen = Shares.Entry(item: .space(space), title: "Board", byUserId: "anna", at: 3000, new: false)
        XCTAssertFalse(SidebarRows.make(desktop, settings: [:], openedSpaces: opened, shares: [seen]).contains { $0.id.hasPrefix("shared:") })
        var new = seen
        new.new = true
        XCTAssertTrue(SidebarRows.make(desktop, settings: [:], openedSpaces: opened, shares: [new]).contains { $0.id.hasPrefix("shared:") })
    }

    // MARK: Search

    func testSearchFindsJoinedSpacesAndAutomataUnderTheKeysTheComputerUses() throws {
        let joined = try JSONDecoder().decode(SpaceApp.self, from: Data(#"""
        {"id":"\#(space)","type":"html","title":"Roadmap board","ownerUserId":"anna","version":"0193d9a4-7f00-7000-8000-0000000000aa","publishedVersion":2,"joined":true,"canShare":true}
        """#.utf8))
        XCTAssertEqual(joined.canShare, true)
        let automaton = Automaton(id: "a1", name: "Roadmap digest", username: "digest", agentId: "agent-a1")
        let found = Search.local(rows: [], spaces: [joined], automata: [automaton], query: "roadmap")
        XCTAssertEqual(found.map(\.key), ["space:\(space)", "agent:agent-a1"])
        XCTAssertEqual(found.map(\.detail), ["Space · Joined", "Automaton · @digest"])
        var remote = Search.Result(type: "space", key: "space-result", rank: 0)
        remote.spaceId = space
        XCTAssertEqual(Search.fusionKey(remote), "space:\(space)")
        var automatonResult = Search.Result(type: "automaton", key: "automaton:a1", rank: 1)
        automatonResult.agentId = "agent-a1"
        automatonResult.name = "Roadmap digest"
        XCTAssertEqual(Search.fusionKey(automatonResult), "agent:agent-a1")
        XCTAssertEqual(Search.shown(automatonResult, names: .init(v2: true))?.glyph, Rows.automatonGlyph)
    }

    func testViewerTargetsSayASpaceAndAnAutomaton() throws {
        let encoded = String(decoding: try JSONEncoder().encode(ViewerTarget.automaton("a1")), as: UTF8.self)
        XCTAssertTrue(encoded.contains(#""type":"automaton""#))
        let decoded = try JSONDecoder().decode(ViewerTarget.self, from: Data(#"{"type":"space","id":"s1"}"#.utf8))
        XCTAssertEqual(decoded, .space("s1"))
    }
}
