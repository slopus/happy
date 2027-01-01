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
        XCTAssertEqual(Shares.Item("folder:f1"), .folder("f1"))
        XCTAssertEqual(Shares.Item.folder("f1").key, "folder:f1")
        XCTAssertNil(Shares.Item.folder("f1").viewerTarget, "a folder is never on a screen of its own")
    }

    func testAFolderIsSharedByItsItemAndNeverListedInTheOldSidebar() throws {
        XCTAssertEqual(Shares.request(.folder("f1"), userIds: ["u1"], message: "Here", mutationId: "m1"),
                       .object(["item": .string("folder:f1"), "userIds": .array([.string("u1")]), "message": .string("Here"), "mutationId": .string("m1")]))
        let answer = try JSONValue.decode(Data(#"{"shares":[{"item":"folder:f1","title":"Launch","byUserId":"anna","at":1000,"new":true}]}"#.utf8))
        XCTAssertEqual(Shares.entries(answer), [], "the new sidebar draws it where it stands")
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

    // MARK: Folders and private documents

    func testADocumentIsSharedByItsTaskAndNeverListed() throws {
        XCTAssertEqual(Shares.request(.document("t1"), userIds: ["u1"], message: nil, mutationId: "m1"),
                       .object(["item": .string("task:t1"), "userIds": .array([.string("u1")]), "mutationId": .string("m1")]))
        let answer = try JSONValue.decode(Data(#"{"shares":[{"item":"task:t1","title":"Plan","byUserId":"anna","at":1000,"new":true}]}"#.utf8))
        XCTAssertEqual(Shares.entries(answer), [], "it comes home as the task it is")
        XCTAssertEqual(Shares.Failure(AgentClientError.status(409, code: "not_private_document", message: nil)), .notAllowed)
    }

    func testWhoHasItIsReadEachOnce() throws {
        let answer = try JSONValue.decode(Data(#"""
        {"item":"folder:f1","ownerUserId":"me","canShare":true,"canRemove":false,"people":[
          {"userId":"anna","sharedAt":1000,"byUserId":"me"},{"userId":"me","sharedAt":null,"byUserId":null},{"userId":"anna","sharedAt":null,"byUserId":null},{"name":"?"}]}
        """#.utf8))
        let people = try XCTUnwrap(Shares.People(answer))
        XCTAssertEqual(people, Shares.People(ownerUserId: "me", people: [.init(userId: "anna", sharedAt: 1000, byUserId: "me"), .init(userId: "me")], canShare: true))
        XCTAssertEqual(people.holders(of: .folder("f1")), ["anna", "me"])
        XCTAssertEqual(Shares.People(ownerUserId: "me", people: [.init(userId: "anna")]).holders(of: .document("t1")), ["me", "anna"])
        XCTAssertNil(Shares.People(.object([:])))
    }

    private static let document = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],"bots":[],
     "tasks":[{"id":"t1","name":"Plan","ownerUserId":"OWNER","private":true,"about":{"kind":"document","id":"a1","format":1},"agent":{"id":"a1","status":"idle"}}],
     "taskMemberships":[{"taskId":"t1","orderKey":"a"}]}
    """#

    private func desktop(owner: String) throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.document.replacingOccurrences(of: "OWNER", with: owner).utf8))
    }

    func testAPrivateDocumentReadsAsSharedOnceSomeoneElseHasIt() throws {
        var desktop = try desktop(owner: "me")
        func row() throws -> Row { try XCTUnwrap(SidebarRows.make(desktop, settings: [:], users: [:]).first { $0.id == "task:t1" }) }
        XCTAssertFalse(try row().isShared)
        func share(_ people: String) throws -> JSONValue {
            try JSONValue.decode(Data(#"{"type":"task.updated","payload":{"taskId":"t1","changes":{"sharedWith":\#(people)}}}"#.utf8))
        }
        XCTAssertEqual(HomeEvent.apply(try share(#"["anna"]"#), to: &desktop), .applied)
        XCTAssertEqual(try row().sharedWith, ["anna"])
        XCTAssertTrue(try row().isShared)
        XCTAssertTrue(try row().isPrivate)
        XCTAssertEqual(HomeEvent.apply(try share("[]"), to: &desktop), .applied)
        XCTAssertFalse(try row().isShared)
    }

    func testAPrivateDocumentNoLongerSharedLeavesHome() throws {
        let left = try JSONValue.decode(Data(#"{"type":"task.left","payload":{"membership":{"taskId":"t1"}}}"#.utf8))
        var theirs = try desktop(owner: "anna"), mine = try desktop(owner: "me")
        XCTAssertEqual(HomeEvent.apply(left, to: &theirs), .applied)
        XCTAssertEqual(theirs.tasks?.count, 0)
        XCTAssertEqual(HomeEvent.apply(left, to: &mine), .applied)
        XCTAssertEqual(mine.tasks?.count, 1)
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

/// The new sidebar (`GET /v0/sidebar`): what was shared is said by its own
/// entries, and marks the rows that draw them.
final class SharedArrangementTests: XCTestCase {
    private let space = "spaceboard0000000000000a"

    func testEntriesSayWhatWasShared() throws {
        let value = try JSONValue.decode(Data(#"""
        {"revision":3,
         "spaces":[{"id":"home","name":"Home","orderKey":"a","widgets":[]}],
         "entries":[
           {"spaceId":"home","item":"space:\#(space)","widgetId":null,"orderKey":"a","shared":{"byUserId":"anna","at":3000,"message":"Look","new":true,"title":"Board"}},
           {"spaceId":"home","item":"automaton:a1","widgetId":null,"orderKey":"b","shared":{"byUserId":"max","at":1000,"message":null,"new":false,"title":"Nightly"}},
           {"spaceId":"home","item":"task:t1","widgetId":null,"orderKey":"c"}
         ]}
        """#.utf8))
        let read = try XCTUnwrap(SidebarArrangement.read(value))
        XCTAssertEqual(read.spaces[0].recents, ["space:\(space)", "automaton:a1", "task:t1"])
        XCTAssertEqual(read.shared?["space:\(space)"], SidebarArrangement.Shared(byUserId: "anna", at: 3000, message: "Look", new: true, title: "Board"))
        XCTAssertEqual(read.shared?["automaton:a1"]?.new, false)
        XCTAssertNil(read.shared?["task:t1"])
    }

    func testSharedItemsGetRowsTheLayoutPlacesAndAreMarked() {
        let shared = [
            "space:\(space)": SidebarArrangement.Shared(byUserId: "anna", at: 3000, new: true, title: "Board"),
            "automaton:a1": SidebarArrangement.Shared(byUserId: "max", at: 1000, new: true, title: "Nightly"),
            "automaton:a2": SidebarArrangement.Shared(byUserId: "max", at: 1000, new: true, title: "Unknown conversation"),
        ]
        let projects = Row(id: "direct:projects", nodeId: "direct:projects", kind: .section, label: "Projects")
        let users = ["anna": TeamUser(id: "anna", name: "Anna", photo: nil)]
        let automata = ["agent-a1": Automaton(id: "a1", name: "Nightly", agentId: "agent-a1", canShare: true)]
        let rows = SidebarArrangementRows.sharing([projects], shared: shared, users: users, automata: automata, seen: ["automaton:a1"])
        XCTAssertEqual(rows.map(\.id), ["shared:automaton:a1", "shared:space:\(space)", "direct:projects"])
        XCTAssertEqual(rows.compactMap(SidebarArrangementRows.item), ["automaton:a1", "space:\(space)"])
        XCTAssertEqual(rows[1].isNew, true)
        XCTAssertEqual(rows[1].sharedByName, "Anna")
        XCTAssertEqual(rows[0].isNew, false, "opened here: seen")
        XCTAssertEqual(rows[0].share?.canShare, true)
        let space = SidebarArrangement.Space(id: "home", name: "Home", recents: ["space:\(self.space)", "automaton:a1"])
        let made = SidebarArrangementRows.make(rows, space: space)
        XCTAssertEqual(made.filter { $0.arranged != nil }.map(\.id), ["shared:space:\(self.space)", "shared:automaton:a1"])
    }

    func testARowHomeAlreadyDrawsIsMarkedInPlace() {
        var opened = Row(id: "open-space:\(space)", nodeId: "open-space:\(space)", kind: .space, label: "Board", targetKind: "openSpace")
        opened.openSpace = SpaceApp.Opened(id: space, title: "Board", preview: false)
        let rows = SidebarArrangementRows.sharing([opened], shared: ["space:\(space)": .init(byUserId: "anna", at: 1, new: true)])
        XCTAssertEqual(rows.map(\.id), ["open-space:\(space)"])
        XCTAssertEqual(rows[0].isNew, true)
        XCTAssertEqual(rows[0].share?.item, .space(space))
    }
}
