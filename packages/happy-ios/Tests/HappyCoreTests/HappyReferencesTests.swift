import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Reference tags found exactly where the reference `parseHappyReferences`
/// finds them (`scripts/generate-reference-fixtures.ts`), settled and
/// streaming, and how a message reads with them.
final class HappyReferencesTests: XCTestCase {
    private static let vectors: JSONValue = {
        let url = Bundle.module.url(forResource: "happy-references", withExtension: "json", subdirectory: "Fixtures")!
        return try! JSONValue.decode(Data(contentsOf: url))
    }()

    private static func expected(_ segments: JSONValue) -> [String] {
        segments.arrayValue!.map { segment in
            guard segment["type"]!.stringValue! == "reference" else { return "T:" + segment["text"]!.stringValue! }
            let reference = segment["reference"]!
            let version = reference["version"]?.numberValue.map { " v\(Int($0))" } ?? ""
            let workspace = reference["workspaceId"]?.stringValue.map { " w\($0)" } ?? ""
            return "R:\(reference["kind"]!.stringValue!)/\(reference["id"]!.stringValue!)\(version)\(workspace) \(segment["source"]!.stringValue!)"
        }
    }

    private static func actual(_ segments: [HappyReferences.Segment]) -> [String] {
        segments.map { segment in
            switch segment {
            case .text(let text): "T:" + text
            case .reference(let reference, let source):
                "R:\(reference.kind)/\(reference.id)\(reference.version.map { " v\($0)" } ?? "")\(reference.workspaceId.map { " w\($0)" } ?? "") \(source)"
            }
        }
    }

    func testParsesAsTheReference() {
        let cases = Self.vectors["cases"]!.arrayValue!
        XCTAssertGreaterThan(cases.count, 400)
        for (index, entry) in cases.enumerated() {
            let text = entry["text"]!.stringValue!
            XCTAssertEqual(Self.actual(HappyReferences.parse(text)), Self.expected(entry["settled"]!), "case \(index): \(text.debugDescription)")
            XCTAssertEqual(Self.actual(HappyReferences.parse(text, streaming: true)), Self.expected(entry["streaming"]!), "case \(index) streaming: \(text.debugDescription)")
        }
    }

    /// The bots and tasks as the store holds them: a bot whose agent has a
    /// subtask with its own workspace, and a task.
    private static let owners: [JSONValue] = [
        .object(["name": .string("Chef"), "workspaceId": .string("wb"), "agent": .object([
            "id": .string("ab"), "workspaceId": .string("wb"), "title": .string("Chief of Staff chat"),
            "subtasks": .array([.object(["id": .string("as"), "workspaceId": .string("ws"), "title": .string("Guest list template"), "subtasks": .array([
                .object(["id": .string("ag"), "workspaceId": .string("ws"), "title": .string("  ")]),
            ])])]),
        ])]),
        .object(["name": .string("Birthday party for Maya"), "workspaceId": .string("wt"), "agent": .object(["id": .string("at"), "subtasks": .array([])])]),
    ]

    private func markdown(_ text: String, _ references: References) -> String {
        HappyReferences.markdown(text, view: references.view)
    }

    func testAnAgentReadsAsItsConversationsName() {
        let references = References.entities(owners: Self.owners)
        // A bot's or task's own agent by the bot's or task's name; a subtask by its title.
        XCTAssertEqual(markdown("<happy-agent id=\"ab\"/>", references), "[Chef](happy://agents/ab)")
        XCTAssertEqual(markdown("<happy-agent id=\"at\"/>", references), "[Birthday party for Maya](happy://agents/at)")
        XCTAssertEqual(markdown("Started <happy-agent id=\"as\"/> to draft it.", references), "Started [Guest list template](happy://agents/as) to draft it.")
        // A subtask without a name yet, and one the lists don't hold (archived).
        XCTAssertEqual(markdown("<happy-agent id=\"ag\"/>", references), "[Untitled agent](happy://agents/ag)")
        XCTAssertEqual(markdown("<happy-agent id=\"gone\"/>", references), "an unavailable agent")
        XCTAssertEqual(references.entity(.init(kind: "agent", id: "as")), .init(label: "Guest list template", agentId: "as"))
    }

    func testAHiddenSubagentReadsAsItsTitleAndOpensNothing() {
        var references = References.entities(owners: Self.owners)
        references.subagents = ["c1": "Find flights", "c2": " ", "as": "Not this"]
        XCTAssertEqual(markdown("Dispatched to <happy-agent id=\"c1\"/>.", references), "Dispatched to Find flights.")
        XCTAssertEqual(markdown("<happy-agent id=\"c2\"/>", references), "Subagent")
        // A subtask the lists hold still opens as itself.
        XCTAssertEqual(markdown("<happy-agent id=\"as\"/>", references), "[Guest list template](happy://agents/as)")
        XCTAssertNil(references.entity(.init(kind: "agent", id: "c1")))
    }

    func testAnAgentTheListsDontHoldReadsAsItsReadByID() {
        var references = References.entities(owners: Self.owners)
        references.agentsRead = ["x-open": .ready(title: " Plan "), "x-blank": .ready(title: ""), "x-private": .private, "x-gone": .missing, "c1": .ready(title: "Read")]
        references.subagents = ["c1": "Find flights"]
        XCTAssertEqual(markdown("<happy-agent id=\"x-open\"/>", references), "[Plan](happy://agents/x-open)")
        XCTAssertEqual(markdown("<happy-agent id=\"x-blank\"/>", references), "[Untitled agent](happy://agents/x-blank)")
        // One there but private to the reader says so as a link, whose tap opens nothing.
        XCTAssertEqual(markdown("See <happy-agent id=\"x-private\"/>.", references), "See [an agent you don't have access to](happy://agents/x-private).")
        XCTAssertTrue(references.isPrivate(.init(kind: "agent", id: "x-private")))
        XCTAssertFalse(references.isPrivate(.init(kind: "agent", id: "x-open")))
        XCTAssertFalse(references.isPrivate(.init(kind: "agent", id: "x-gone")))
        XCTAssertEqual(markdown("<happy-agent id=\"x-gone\"/> <happy-agent id=\"x-unread\"/>", references), "an unavailable agent an unavailable agent")
        XCTAssertEqual(references.entity(.init(kind: "agent", id: "x-open"))?.agentId, "x-open")
        XCTAssertNil(references.entity(.init(kind: "agent", id: "x-private")))
        // A hidden subagent stays its title, opening nothing.
        XCTAssertEqual(markdown("<happy-agent id=\"c1\"/>", references), "Find flights")
        XCTAssertNil(references.entity(.init(kind: "agent", id: "c1")))
        // Only what nothing names yet is read; a workspace never is.
        XCTAssertEqual(references.unreadAgents(in: "<happy-agent id=\"ab\"/> <happy-agent id=\"x-open\"/> <happy-agent id=\"c1\"/> <happy-agent id=\"x-new\"/> <happy-workspace id=\"w-new\"/>"), ["x-new"])
    }

    func testAWorkspaceReadsAsWhatItHolds() {
        let references = References.entities(owners: Self.owners)
        XCTAssertEqual(markdown("<happy-workspace id=\"wb\"/>", references), "[Chef](happy://workspaces/wb)")
        XCTAssertEqual(markdown("<happy-workspace id=\"wt\"/>", references), "[Birthday party for Maya](happy://workspaces/wt)")
        // A subtask's own workspace by the first subtask in it.
        XCTAssertEqual(markdown("<happy-workspace id=\"ws\"/>", references), "[Guest list template](happy://workspaces/ws)")
        XCTAssertEqual(references.entity(.init(kind: "workspace", id: "wb"))?.agentId, "ab")
        XCTAssertEqual(markdown("<happy-workspace id=\"nope\"/>", references), "an unavailable workspace")
    }

    func testAnArtifactReadsAsItsTitleOnceRead() {
        var references = References()
        let text = "See <happy-artifact id=\"r1\" version=\"2\"/>."
        XCTAssertEqual(references.unread(in: text), ["r1"])
        XCTAssertEqual(markdown(text, references), "See [artifact](happy://artifacts/r1?version=2).", "reading")
        references.artifacts["r1"] = References.artifact(.object(["title": .string("Q3 revenue report"), "status": .string("active"), "type": .string("markdown"), "latestVersion": .number(2)]))
        XCTAssertEqual(references.unread(in: text), [])
        XCTAssertEqual(markdown(text, references), "See [Q3 revenue report](happy://artifacts/r1?version=2).")
        references.artifacts["r1"] = .active(title: " ", type: "html", latestVersion: 1)
        XCTAssertEqual(markdown(text, references), "See [Untitled artifact](happy://artifacts/r1?version=2).")
        // Deleted: named, not offered. Missing: words that say so.
        references.artifacts["r1"] = References.artifact(.object(["title": .string("Old report"), "status": .string("deleted")]))
        XCTAssertEqual(markdown(text, references), "See Old report.")
        references.artifacts["r1"] = .missing
        XCTAssertEqual(markdown(text, references), "See an unavailable artifact.")
        // Found by its bytes past any other script, and only whole.
        XCTAssertEqual(References().unread(in: "Привет 👋🏽 " + text), ["r1"])
        XCTAssertEqual(References().unread(in: "<happy-artifac"), [])
    }

    func testAPersonReadsAsAMentionSetApartForTheReader() {
        var references = References()
        references.users = ["u-steve": "Steve", "u-kirill": " Kirill "]
        references.me = "u-steve"
        let text = "<happy-user id=\"u-steve\"/>, can you look? <happy-user id=\"u-kirill\"/> signed off."
        XCTAssertEqual(markdown(text, references), "[@Steve](happy://users/u-steve), can you look? [@Kirill](happy://users/u-kirill) signed off.")
        XCTAssertEqual(HappyReferences.plain(text, view: references.view), "@Steve, can you look? @Kirill signed off.")
        // Someone not read yet is a mention waiting for its name; someone
        // the daemon doesn't know reads as words that say so.
        XCTAssertEqual(references.unknownUsers(in: text + " <happy-user id=\"u-gone\"/> <happy-user id=\"u-gone\"/>"), ["u-gone"])
        XCTAssertEqual(markdown("<happy-user id=\"u-gone\"/>", references), "[@…](happy://users/u-gone)")
        references.missingUsers = ["u-gone"]
        XCTAssertEqual(markdown("<happy-user id=\"u-gone\"/>", references), "an unavailable user")
        // The link says who, and whether it is the reader; it opens nothing.
        XCTAssertEqual(ChatLinks.kind("happy://users/u-steve", references: references), .mention(me: true))
        XCTAssertEqual(ChatLinks.kind("happy://users/u-kirill", references: references), .mention(me: false))
        XCTAssertNil(references.entity(.init(kind: "user", id: "u-steve")))
    }

    func testProjectsServicesAndUnknownKindsAreInert() {
        let references = References.entities(owners: Self.owners)
        XCTAssertEqual(markdown("<happy-project id=\"p\"/> <happy-service id=\"s\" workspace=\"wb\"/> <happy-gizmo id=\"g\"/>", references),
                       "an unavailable project an unavailable service an unavailable reference")
    }

    func testNamesAreRunningWordsAndOnlyThisPhonesLinksOpen() {
        let references = References(agents: ["a1": .init(label: "Guest *list* [draft]\nnow", agentId: "a1")])
        let text = "Started <happy-agent id=\"a1\"/> to draft the [guest] list, not `<happy-agent id=\"a1\"/>`."
        XCTAssertEqual(markdown(text, references), "Started [Guest list (draft) now](happy://agents/a1) to draft the [guest] list, not `<happy-agent id=\"a1\"/>`.")
        XCTAssertEqual(HappyReferences.plain(text, view: references.view), "Started Guest *list* [draft]\nnow to draft the [guest] list, not `<happy-agent id=\"a1\"/>`.")
        XCTAssertEqual(HappyReferences.url(.init(kind: "agent", id: "a1")), "happy://agents/a1")
        // A pinned version survives the link.
        XCTAssertEqual(HappyReferences.url(.init(kind: "artifact", id: "r", version: 3)), "happy://artifacts/r?version=3")
        XCTAssertNil(HappyReferences.url(.init(kind: "gizmo", id: "g")))
    }

    func testStreamingHoldsBackATagStillArriving() {
        XCTAssertEqual(HappyReferences.droppingPartialTag("Started <happy-agent id=\"a"), "Started ")
        XCTAssertEqual(HappyReferences.droppingPartialTag("1 < 2"), "1 < 2")
        XCTAssertEqual(HappyReferences.droppingPartialTag("Done <happy-agent id=\"a\"/>"), "Done <happy-agent id=\"a\"/>")
        // A share link still arriving, as desktop holds it back.
        XCTAssertEqual(HappyReferences.droppingPartialTag("Ask [](https://link.happy.p"), "Ask ")
        XCTAssertEqual(HappyReferences.droppingPartialTag("Ask [](https://link.happy.page/#1/kaaaaaaaaaaaaaaaaaaaaaaa/agents/a"), "Ask ")
        XCTAssertEqual(HappyReferences.droppingPartialTag("Ask [](https://link.happy.page/#1/kaaaaaaaaaaaaaaaaaaaaaaa/agents/a) now"), "Ask [](https://link.happy.page/#1/kaaaaaaaaaaaaaaaaaaaaaaa/agents/a) now")
        XCTAssertEqual(HappyReferences.droppingPartialTag("See [docs](https://a.io/x"), "See [docs](https://a.io/x")
    }

    // MARK: Computers and repositories

    private static let compute: References = {
        var references = References()
        references.server = "acme"
        references.computers = ["c-1": .init(name: "core [x86]", os: "linux", status: .online)]
        references.repositories = ["r1": .init(id: "r1", name: "happy", host: "github.com", path: "slopus/happy")]
        return references
    }()

    func testAComputerAndARepositoryReadAsTheirNamesNow() {
        let text = "On [old name](happy://computers/c-1) from [x](happy://repositories/r1), <happy-computer id=\"c-1\"/>."
        XCTAssertEqual(HappyReferences.markdown(text, server: "acme", view: Self.compute.view),
                       "On [core (x86)](happy://computers/c-1) from [happy](happy://repositories/r1), [core (x86)](happy://computers/c-1).")
        XCTAssertEqual(HappyReferences.plain("[x](happy://repositories/r1)", server: "acme", view: Self.compute.view), "happy")
        for url in ["happy://computers/c-1", "happy://repositories/r1", "https://acme.\(HappyCloud.web)/repositories/r1"] {
            guard case .here(let link, busy: false) = ChatLinks.kind(url, references: Self.compute) else { XCTFail(url); continue }
            XCTAssertEqual(link.target, ChatLinks.happyLink(url)?.target)
        }
    }

    /// Hidden and missing read alike, and the written name isn't shown.
    func testOneTheServerDoesNotListIsUnavailable() {
        let text = "On [secret-box](happy://computers/c-9) from [secret](happy://repositories/r9)"
        XCTAssertEqual(HappyReferences.markdown(text, server: "acme", view: Self.compute.view),
                       "On [an unavailable computer](happy://computers/c-9) from [an unavailable repository](happy://repositories/r9)")
        for url in ["happy://computers/c-9", "happy://repositories/r9"] {
            XCTAssertEqual(ChatLinks.kind(url, references: Self.compute), .words)
            // And on a connection without them (Happy Agent).
            XCTAssertEqual(ChatLinks.kind(url, references: References()), .words)
        }
    }

    func testUntilItsListIsReadALinkKeepsItsWordsAndAsksForThatListOnly() {
        var references = Self.compute
        references.computers = nil
        let text = "On [core](happy://computers/c-1) from [x](happy://repositories/r1)"
        XCTAssertEqual(HappyReferences.markdown(text, server: "acme", view: references.view),
                       "On [core](happy://computers/c-1) from [happy](happy://repositories/r1)")
        XCTAssertEqual(references.unreadLists(in: text), [.computers])
        references.repositories = nil
        XCTAssertEqual(references.unreadLists(in: text), [.computers, .repositories])
        XCTAssertEqual(references.unreadLists(in: "<happy-repository id=\"r1\"/>"), [.repositories])
        XCTAssertEqual(references.unreadLists(in: "`[x](happy://computers/c-1)` and https://a.io/computers/1"), [])
        XCTAssertEqual(Self.compute.unreadLists(in: text), [])
    }

    func testTheirCardsSayWhatTheyAreAndNothingOfOneNotListed() throws {
        func card(_ path: String, _ references: References = HappyReferencesTests.compute) -> LinkPreview? {
            references.happyCard(in: "https://acme.\(HappyCloud.web)/\(path)")
        }
        let computer = try XCTUnwrap(card("computers/c-1"))
        XCTAssertEqual([computer.siteName, computer.title, computer.description], ["Computer", "core [x86]", "Linux · Online"])
        let repository = try XCTUnwrap(card("repositories/r1"))
        XCTAssertEqual([repository.siteName, repository.title, repository.description], ["Repository", "happy", "github.com/slopus/happy"])
        XCTAssertEqual(card("computers/c-9")?.title, "No access")
        XCTAssertEqual(card("repositories/r9")?.title, "No access")
        var unread = Self.compute
        unread.computers = nil
        XCTAssertEqual(card("computers/c-1", unread)?.title, "Loading…")
    }

    func testTheServersPreviewsOfThemAreNamed() throws {
        func read(_ json: String) throws -> LinkPreview? { LinkPreview.read("u", try JSONValue.decode(Data(json.utf8))) }
        let computer = try read(#"{"kind":"happy","happy":{"type":"computer","access":true,"title":"core","subtitle":"Linux · Online"}}"#)
        XCTAssertEqual([computer?.siteName, computer?.title, computer?.description], ["Computer", "core", "Linux · Online"])
        let hidden = try read(#"{"kind":"happy","happy":{"type":"repository","access":false}}"#)
        XCTAssertEqual([hidden?.siteName, hidden?.title], ["Repository", "No access"])
    }
}
