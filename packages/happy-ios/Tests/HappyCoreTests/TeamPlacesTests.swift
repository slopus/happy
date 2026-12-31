import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// The Handbook, Memory and Files places: what they read from the server,
/// how the Handbook's home is sectioned, what Memory's table and graph
/// show, which vaults Files lists, and their sidebar items.
final class TeamPlacesTests: XCTestCase {
    private func json(_ text: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
    }

    // MARK: Handbook

    func testTheHandbookReadsItemsAndFoldersAndLeavesRemovedPagesOut() throws {
        let value = try json("""
        {"folders":[{"id":"f1","parentId":null,"name":"Releasing","icon":null,"order":"a","private":false}],
         "items":[{"id":"i1","folderId":"f1","title":"Ship","description":"How","alwaysInContext":true,"security":false,"order":"b",
                   "private":false,"draftSeq":4,"pending":true,"pendingUserIds":["u1"],"pendingAgentIds":["a1"],"applied":{"revision":3},
                   "removedAt":null,"updatedAt":1700000000000},
                  {"id":"i2","folderId":null,"title":"Gone","description":"","order":"a","applied":null,"removedAt":5},
                  {"id":"i3","title":"Draft","applied":null}],
         "access":{"edit":true,"organize":false,"apply":false,"security":false}}
        """)
        let handbook = try XCTUnwrap(Handbook.read(value))
        XCTAssertEqual(handbook.folders, [HandbookFolder(id: "f1", name: "Releasing", order: "a")])
        XCTAssertEqual(handbook.items.map(\.id), ["i1", "i3"])
        XCTAssertEqual(handbook.items[0], HandbookItem(id: "i1", folderId: "f1", title: "Ship", description: "How", alwaysInContext: true, order: "b",
                                                       pending: true, applied: true, draftSeq: 4,
                                                       updatedAt: 1_700_000_000_000))
        XCTAssertFalse(handbook.items[1].applied)
        XCTAssertNil(Handbook.read(try json("{\"items\":[]}")))
    }

    func testAPageSaysWhetherAgentsFollowItsLatestText() throws {
        func item(_ fields: String) throws -> HandbookItem {
            try XCTUnwrap(HandbookItem.read(try json(#"{"id":"i","title":"T","draftSeq":4\#(fields)}"#)))
        }
        let followed = #","applied":{"revision":1}"#
        XCTAssertTrue(try item(followed).isFollowed, "a server from before `publishError`")
        XCTAssertTrue(try item(followed + #","pending":false,"publishError":null"#).isFollowed)
        XCTAssertFalse(try item(followed + #","pending":true"#).isFollowed)
        XCTAssertFalse(try item("").isFollowed, "never in effect")
        let over = try item(followed + #","pending":true,"publishError":{"code":"handbook_budget","bytes":70120,"limit":65536}"#)
        XCTAssertEqual(over.publishError, HandbookPublishError(code: HandbookPublishError.handbookBudget, bytes: 70_120, limit: 65_536))
        XCTAssertFalse(over.isFollowed)
        XCTAssertEqual(try item(followed + #","publishError":{"code":"something_new"}"#).publishError, HandbookPublishError(code: "something_new"))
        XCTAssertNil(try item(followed + #","publishError":{}"#).publishError)
    }

    func testAPageReadsItsMarkdownAndRevision() throws {
        let page = try XCTUnwrap(HandbookPage.read(try json("""
        {"item":{"id":"i1","title":"Ship","applied":{"revision":2}},"markdown":"# Ship","revision":2,"seq":7}
        """)))
        XCTAssertEqual(page, HandbookPage(item: HandbookItem(id: "i1", title: "Ship"), markdown: "# Ship", revision: 2))
    }

    private let handbook = Handbook(items: [
        HandbookItem(id: "p2", folderId: "mine", title: "My notes", order: "a", isPrivate: true),
        HandbookItem(id: "r2", folderId: "rel", title: "Store review", description: "What reviewers check", order: "b"),
        HandbookItem(id: "u1", title: "Core rules", order: "b"),
        HandbookItem(id: "u0", title: "Welcome", description: "Start here", order: "a"),
        HandbookItem(id: "r1", folderId: "rel", title: "Shipping", order: "a"),
        HandbookItem(id: "s1", folderId: "ios", title: "TestFlight", order: "a"),
        HandbookItem(id: "c1", folderId: "comp", title: "Computers", order: "a"),
        HandbookItem(id: "x1", folderId: "hidden", title: "Filed where no one sees", order: "c"),
    ], folders: [
        HandbookFolder(id: "mine", name: "Private", order: "0", isPrivate: true),
        HandbookFolder(id: "rel", name: "Releasing", order: "b"),
        HandbookFolder(id: "ios", parentId: "rel", name: "iOS", order: "c"),
        HandbookFolder(id: "comp", name: "Computers", order: "a"),
        HandbookFolder(id: "empty", name: "Empty", order: "c"),
    ])

    func testTheHomeReadsUnfiledThenTheTeamsFoldersThenThePrivateOne() {
        let sections = HandbookSections.make(handbook)
        XCTAssertEqual(sections.map(\.id), ["unfiled", "folder:comp", "folder:rel", "folder:mine"])
        XCTAssertEqual(sections.map(\.kind), [.unfiled, .folder, .folder, .personal])
        XCTAssertEqual(sections.map(\.title), [nil, "Computers", "Releasing", "Private"])
        // A page in a folder the reader can't see stands with those in none.
        XCTAssertEqual(sections[0].items.map(\.id), ["u0", "u1", "x1"])
        // A subfolder's pages are in its top folder's section, after its own.
        XCTAssertEqual(sections[2].items.map(\.id), ["r1", "r2", "s1"])
        XCTAssertEqual(sections[3].items.map(\.id), ["p2"])
    }

    func testASearchKeepsPagesHoldingEveryWordInTheirSections() {
        XCTAssertEqual(HandbookSections.make(handbook, query: "review what").flatMap { $0.items.map(\.id) }, ["r2"])
        XCTAssertEqual(HandbookSections.make(handbook, query: "  START  ").map(\.id), ["unfiled"])
        XCTAssertEqual(HandbookSections.make(handbook, query: "nothing like it"), [])
    }

    // MARK: Memory

    private let graph = MemoryGraph(entities: [
        MemoryEntity(id: "class:person", baseType: "class", name: "Person"),
        MemoryEntity(id: "class:company", baseType: "class", name: "Company"),
        MemoryEntity(id: "class:session", baseType: "class", name: "Session"),
        MemoryEntity(id: "pred:email", baseType: "predicate", name: "crm/email"),
        MemoryEntity(id: "ada", classes: ["class:person"], types: ["Person"], name: "Ada"),
        MemoryEntity(id: "bob", classes: ["class:person"], types: ["Person"], name: "Bob"),
        MemoryEntity(id: "acme", classes: ["class:company"], types: ["Company"], name: "Acme"),
        MemoryEntity(id: "s1", baseType: "session", classes: ["class:session"], types: ["Session"], name: "Chat"),
        MemoryEntity(id: "loose", name: "Stray"),
    ], classes: [
        MemoryClass(id: "class:person", name: "Person", fields: [
            MemoryField(predicateId: "core:name", name: "core/name"),
            MemoryField(predicateId: "crm:email", name: "crm/email"),
            MemoryField(predicateId: "org:works_at", name: "org/works_at", valueType: .entity, many: true),
            MemoryField(predicateId: "crm:active", name: "crm/active", valueType: .boolean),
        ]),
        MemoryClass(id: "class:company", name: "Company"),
        MemoryClass(id: "class:session", name: "Session", builtIn: true),
    ], predicates: [
        MemoryPredicate(id: "crm:email", name: "crm/email", label: "Email address"),
        MemoryPredicate(id: "org:works_at", name: "org/works_at"),
    ], assertions: [
        MemoryAssertion(id: "1", subjectId: "ada", predicateId: "crm:email", value: .string("ada@acme.test")),
        MemoryAssertion(id: "2", subjectId: "ada", predicateId: "org:works_at", objectId: "acme"),
        MemoryAssertion(id: "3", subjectId: "bob", predicateId: "crm:email", value: .string("old@acme.test"), retractedAt: 9),
        MemoryAssertion(id: "4", subjectId: "bob", predicateId: "crm:active", value: .bool(true)),
        MemoryAssertion(id: "5", subjectId: "acme", predicateId: "org:employs", objectId: "ada"),
        MemoryAssertion(id: "6", subjectId: "ada", predicateId: "core:class", objectId: "class:person"),
        MemoryAssertion(id: "7", subjectId: "s1", predicateId: "core:about", objectId: "acme"),
    ])

    func testTheGraphReadsEntitiesClassesPredicatesAndAssertions() throws {
        let read = try XCTUnwrap(MemoryGraph.read(try json("""
        {"entities":[{"id":"e1","baseType":null,"classes":["c1"],"types":["Person"],"name":"Ada","createdAt":1,"updatedAt":2,"disabled":false}],
         "classes":[{"id":"c1","name":"Person","description":"A person","fields":[{"predicateId":"p1","name":"crm/email","valueType":"text",
                     "cardinality":"one","required":true}],"builtIn":false,"disabled":false}],
         "predicates":[{"id":"p1","name":"crm/email","valueType":"text","cardinality":"one","builtIn":false,"ui":{"label":"Email"}}],
         "assertions":[{"id":"a1","subjectId":"e1","predicateId":"p1","value":"ada@x.test","source":{"kind":"agent","id":"ag"},
                        "evidence":"said so","assertedAt":3,"retractedAt":null}],
         "linkFields":[],"truncated":true}
        """)))
        XCTAssertEqual(read.entities, [MemoryEntity(id: "e1", classes: ["c1"], types: ["Person"], name: "Ada", updatedAt: 2)])
        XCTAssertEqual(read.classes, [MemoryClass(id: "c1", name: "Person", description: "A person",
                                                  fields: [MemoryField(predicateId: "p1", name: "crm/email", required: true)])])
        XCTAssertEqual(read.predicates, [MemoryPredicate(id: "p1", name: "crm/email", label: "Email")])
        XCTAssertEqual(read.assertions, [MemoryAssertion(id: "a1", subjectId: "e1", predicateId: "p1", value: .string("ada@x.test"),
                                                         sourceKind: "agent", sourceId: "ag", evidence: "said so", assertedAt: 3)])
        XCTAssertTrue(read.truncated)
    }

    func testAChangeNamesItsEntitiesAndAMissingFeatureIsUnavailable() throws {
        XCTAssertEqual(Memory.changed(try json("{\"type\":\"memory.changed\",\"payload\":{\"entityIds\":[\"a\",\"b\"],\"predicateIds\":[]}}")), ["a", "b"])
        XCTAssertEqual(Memory.changed(try json("{\"entityIds\":[\"c\"]}")), ["c"])
        XCTAssertTrue(Memory.unavailable(AgentClientError.status(404, code: nil, message: nil)))
        XCTAssertTrue(Memory.unavailable(AgentClientError.status(403, code: nil, message: nil)))
        XCTAssertFalse(Memory.unavailable(AgentClientError.status(500, code: nil, message: nil)))
    }

    func testAFieldsTitleIsItsLabelElseItsNameInWords() {
        XCTAssertEqual(MemoryPredicate.title(name: "crm/billing_contact", label: nil), "Billing contact")
        XCTAssertEqual(MemoryPredicate.title(name: "crm/email", label: "Email address"), "Email address")
        XCTAssertEqual(MemoryPredicate.title(name: "plain-name", label: ""), "Plain name")
    }

    func testClassesWithRecordsAreTheTeamsFirstThenByCount() {
        let kinds = MemoryViews.kinds(graph)
        XCTAssertEqual(kinds.map(\.id), ["class:person", "class:company", "class:session"])
        XCTAssertEqual(kinds.map(\.count), [2, 1, 1])
        XCTAssertEqual(kinds.map(\.builtIn), [false, false, true])
    }

    func testAClassesTableHasANameColumnThenItsFieldsWithLinksAsChips() {
        let table = MemoryViews.table(graph, classId: "class:person") { value, _ in value.stringValue ?? (value.boolValue == true ? "yes" : "no") }
        XCTAssertEqual(table.columns.map(\.id), ["name", "crm:email", "org:works_at", "crm:active"])
        XCTAssertEqual(table.columns.dropFirst().map(\.title), ["Email address", "Works at", "Active"])
        XCTAssertEqual(table.records.map(\.id), ["ada", "bob"])
        XCTAssertEqual(table.records[0].cells, [.text("ada@acme.test"), .links([.init(id: "acme", name: "Acme", classId: "class:company")]), .empty])
        // A retracted value is gone.
        XCTAssertEqual(table.records[1].cells, [.empty, .empty, .text("yes")])
    }

    func testTheGraphsClustersAndLinks() {
        let shape = MemoryViews.shape(graph)
        XCTAssertEqual(shape.clusters.map(\.id), ["class:person", "class:company", "class:session", nil])
        XCTAssertEqual(shape.clusters.map(\.members), [["ada", "bob"], ["acme"], ["s1"], ["loose"]])
        // Each pair once, a record's link to its class left out.
        XCTAssertEqual(shape.edges, [MemoryViews.Edge(from: "acme", to: "ada"), MemoryViews.Edge(from: "acme", to: "s1")])
        XCTAssertNil(shape.names["pred:email"])
        XCTAssertEqual(shape.names["loose"], "Stray")
    }

    func testEachClassTakesTheNextColourByID() {
        let hues = MemoryViews.hues(graph, count: 2)
        XCTAssertEqual(hues, ["class:company": 0, "class:person": 1, "class:session": 0])
        XCTAssertEqual(MemoryViews.table(graph, classId: "class:person", hues: 7).hues, ["class:company": 0, "class:person": 1, "class:session": 2])
        XCTAssertEqual(MemoryViews.hues(graph, count: 0), [:])
    }

    func testAClassOutsideTheGraphKeepsItsHueEverywhere() {
        XCTAssertEqual(MemoryViews.hue("class:person", count: 7), MemoryViews.hue("class:person", count: 7))
        XCTAssertEqual(MemoryViews.hue(nil, count: 7), 0)
        XCTAssertEqual(MemoryViews.hue("anything", count: 0), 0)
        XCTAssertTrue((0..<7).contains(MemoryViews.hue("class:company", count: 7)))
    }

    // MARK: Files

    func testFilesListsTheVaultsTheReaderMayOpenByName() {
        let surfaces = [
            AgentWire.Surface(id: "p", type: "vault", name: "Instructions", access: "write"),
            AgentWire.Surface(id: "d", type: "document", name: "Notes"),
            AgentWire.Surface(id: "b", type: "vault", name: "design", access: "read"),
            AgentWire.Surface(id: "n", type: "vault", name: "Hidden", access: "none"),
            AgentWire.Surface(id: "a", type: "vault", name: "Assets", access: "write"),
        ]
        XCTAssertEqual(Files.vaults(surfaces).map(\.id), ["a", "b", "p"])
    }

    // MARK: Sidebar

    func testThePlacesAreSidebarItemsAndRows() {
        XCTAssertEqual([Handbook.navItem, Memory.navItem, Files.navItem], ["nav:handbook", "nav:memory", "nav:files"])
        for (row, kind) in [(PlaceRows.handbook(label: "Handbook"), "handbook"), (PlaceRows.memory(label: "Memory"), "memory"), (PlaceRows.files(label: "Files"), "files"),
                            (PlaceRows.quests(label: "Quests"), "quests")] {
            XCTAssertEqual(row.id, "direct:\(kind)")
            XCTAssertEqual(row.targetKind, kind)
            XCTAssertEqual(SidebarArrangementRows.item(row), "nav:\(kind)")
        }
    }
}
