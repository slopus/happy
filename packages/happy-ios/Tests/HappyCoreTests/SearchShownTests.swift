@testable import HappyCore
import HappyWire
import XCTest

/// Search as desktop's ⌘K palette shows it (happy-desktop
/// `commandPaletteResults.ts`): what the phone asks the computer, how each
/// result reads and where it goes, and how many are listed.
final class SearchShownTests: XCTestCase {
    private let names = Search.Names(
        surfaces: ["v1": AgentWire.Surface(id: "v1", type: "vault", name: "Company Drive")],
        artifacts: ["t1": "Launch checklist", "c1": "Team"],
        conversations: ["a1": "Research Assistant"],
        timeZone: TimeZone(identifier: "UTC")!, locale: Locale(identifier: "en_US")
    )

    private func result(_ json: String) throws -> Search.Result {
        try JSONDecoder().decode(Search.Result.self, from: Data(json.utf8))
    }

    func testThePhoneAsksAsDesktopDoesForEveryType() throws {
        XCTAssertEqual(Search.request("launch"), .object(["q": .string("launch"), "limit": .number(20)]))
        XCTAssertNil(Search.request("launch")["types"], "every type is searched, as on desktop")
        XCTAssertEqual(Search.resultTypes.count, 15)
        XCTAssertEqual(Search.resultTypes.first, "page", "the computer's provider order")
    }

    func testAVaultFileSaysWhereItIsOrTheWordsItMatched() throws {
        try XCTSkipUnless(SurfaceKinds.vaultsEnabled, "vaults are hidden")
        let named = try XCTUnwrap(Search.shown(result(#"""
        {"type":"vault_file","key":"vault_file:f1","rank":1,"surfaceId":"v1","fileId":"f1","name":"Site.artifact","path":"/Launch materials/Site.artifact",
         "kind":"artifact","match":"name","innerPath":null,"line":null,"snippet":null}
        """#), names: names))
        XCTAssertEqual(named.title, "Site")
        XCTAssertEqual(named.detail, "Company Drive · /Launch materials/Site")
        XCTAssertEqual(named.glyph, "globe-outline")
        XCTAssertEqual(named.opens, .vaultItem(surfaceId: "v1", itemId: "f1", folder: false, vaultName: "Company Drive"))
        var cluster = names
        cluster.cluster = true
        let plain = try XCTUnwrap(Search.shown(result(#"""
        {"type":"vault_file","key":"vault_file:f1","rank":1,"surfaceId":"v1","vaultId":"v1","fileId":"f1","name":"Site.artifact","path":"/Launch materials/Site.artifact","kind":"artifact","match":"name"}
        """#), names: cluster))
        XCTAssertEqual(plain.title, "Site.artifact", "a cluster's vaults have no apps")
        XCTAssertEqual(plain.detail, "Company Drive · /Launch materials/Site.artifact")
        XCTAssertEqual(plain.glyph, "doc")
        XCTAssertEqual(plain.opens, named.opens)
        let content = try XCTUnwrap(Search.shown(result(#"""
        {"type":"vault_file","key":"vault_file:f2","rank":2,"surfaceId":"v1","fileId":"f2","name":"Budget.md","path":"/Budget.md",
         "kind":"file","match":"content","innerPath":null,"line":3,"snippet":"Marketing spend for the  launch\nweek"}
        """#), names: names))
        XCTAssertEqual(content.detail, "Marketing spend for the launch week")
        XCTAssertEqual(content.snippet, "Marketing spend for the launch week")
        let folder = try XCTUnwrap(Search.shown(result(#"""
        {"type":"vault_folder","key":"vault_folder:d1","rank":3,"surfaceId":"v9","folderId":"d1","name":"Launch materials","path":"/Launch materials","match":"name"}
        """#), names: names))
        XCTAssertEqual(folder.detail, "/Launch materials", "a vault the phone can't name: the path alone")
        XCTAssertEqual(folder.opens, .vaultItem(surfaceId: "v9", itemId: "d1", folder: true, vaultName: nil))
    }

    /// Documents, todos and events are in artifacts, and open them; a
    /// Surface of a kind that became an artifact isn't offered.
    func testDocumentsTodosAndEventsSayWhatAndWhereTheyAre() throws {
        let document = try XCTUnwrap(Search.shown(result(#"""
        {"type":"document","key":"document:s1","rank":1,"artifactId":"s1","surfaceId":"s1","name":"Launch FAQ","match":"name","line":null,"snippet":null}
        """#), names: names))
        XCTAssertEqual([document.title, document.detail], ["Launch FAQ", "Document"])
        XCTAssertEqual(document.opens, .artifact(id: "s1", type: "rich_document", title: "Launch FAQ"))
        let todo = try XCTUnwrap(Search.shown(result(#"""
        {"type":"todo","key":"todo:x1","rank":2,"artifactId":"t1","surfaceId":"t1","todoId":"x1","text":"Book the venue","status":"completed"}
        """#), names: names))
        XCTAssertEqual([todo.title, todo.detail], ["Book the venue", "Done · Launch checklist"])
        XCTAssertEqual(todo.opens, .artifact(id: "t1", type: "todo", title: "Launch checklist"))
        let open = try XCTUnwrap(Search.shown(result(#"""
        {"type":"todo","key":"todo:x2","rank":2,"artifactId":"t9","todoId":"x2","text":"Freeze","status":"active"}
        """#), names: names))
        XCTAssertNil(open.detail, "an open todo in a list the phone can't name says nothing more")
        let event = try XCTUnwrap(Search.shown(result(#"""
        {"type":"calendar_event","key":"calendar_event:e1","rank":3,"artifactId":"c1","eventId":"e1","title":"Release v1.1.0","allDay":true,
         "start":1794787200000,"match":"name","snippet":null}
        """#), names: names))
        XCTAssertEqual([event.title, event.detail], ["Release v1.1.0", "Team · Nov 16"])
        XCTAssertNil(Search.shown(try result(#"""
        {"type":"surface","key":"surface:t1","rank":4,"surfaceId":"t1","surfaceType":"todo","name":"Launch checklist"}
        """#), names: names), "a todo list is an artifact")
        let unknown = try XCTUnwrap(Search.shown(result(#"""
        {"type":"surface","key":"surface:z1","rank":5,"surfaceId":"z1","surfaceType":"whiteboard","name":"Sketches"}
        """#), names: names))
        XCTAssertEqual(unknown.detail, "Shared")
    }

    func testAMessageIsItsWordsUnderItsConversation() throws {
        let message = try XCTUnwrap(Search.shown(result(#"""
        {"type":"message","key":"message:m1","rank":1,"agentId":"a1","messageId":"m1","role":"agent","snippet":"The launch moves to Friday",
         "createdAt":1794614400000,"workspaceId":"w1","projectId":null}
        """#), names: names))
        XCTAssertEqual([message.title, message.detail], ["The launch moves to Friday", "Research Assistant · Agent · Nov 14"])
        XCTAssertEqual(message.opens, .conversation(agentId: "a1", title: "Research Assistant"))
        let theirs = try XCTUnwrap(Search.shown(result(#"""
        {"type":"message","key":"message:m2","rank":2,"agentId":"a7","messageId":"m2","role":"user","snippet":"launch?","createdAt":1794614400000,
         "workspaceId":"w1","projectId":null}
        """#), names: names))
        XCTAssertEqual(theirs.detail, "Chat · Nov 14")
        XCTAssertNil(try Search.shown(result(#"""
        {"type":"message","key":"message:m3","rank":3,"agentId":"a1","messageId":"m3","role":"user","snippet":"launch","createdAt":1,"workspaceId":null,"projectId":null}
        """#), names: names), "a message in no workspace isn't offered, as on desktop")
    }

    func testWhatThePhoneCantOpenIsLeftOut() throws {
        let agent = try XCTUnwrap(Search.shown(result(#"""
        {"type":"agent","key":"agent:a2","rank":1,"agentId":"a2","title":"Write release notes","kind":"task","archived":false,"workspaceId":"w2","projectId":null}
        """#), names: names))
        XCTAssertEqual([agent.title, agent.detail], ["Write release notes", "Task"])
        XCTAssertNil(try Search.shown(result(#"""
        {"type":"agent","key":"agent:a3","rank":1,"agentId":"a3","title":"Old","kind":"chat","archived":true,"workspaceId":"w2","projectId":null}
        """#), names: names), "archived")
        for json in [
            #"{"type":"project","key":"project:p1","rank":1,"projectId":"p1","name":"demo-app","archived":false}"#,
            #"{"type":"workspace","key":"workspace:w1","rank":1,"workspaceId":"w1","projectId":"p1","name":"fix","archived":false}"#,
            #"{"type":"user","key":"user:u1","rank":1,"userId":"u1","name":"Sam"}"#,
            #"{"type":"skill","key":"skill:k1","rank":1,"skillId":"k1","name":"release","description":"Ship it"}"#,
        ] {
            XCTAssertNil(Search.shown(try result(json), names: names), json)
        }
    }

    func testTheListHoldsTwelveFusedAsEveryPlatformFusesThem() {
        let local = (1...20).map { "agent:l\($0)" }
        let remote = (1...20).map { (key: "document:r\($0)", rank: $0) }
        let found = Search.found(local: local, remote: remote)
        XCTAssertEqual(found.count, Search.foundLimit)
        XCTAssertEqual(Array(found.prefix(2).map(\.key)), ["document:r1", "agent:l1"])
        XCTAssertFalse(found.contains { $0.key == "agent:l13" }, "the phone offers its best twelve")
        let both = Search.found(local: ["agent:a1"], remote: [("agent:a1", 3)])
        XCTAssertEqual(both, [Search.Placed(key: "agent:a1", local: 0, remote: 0)])
        XCTAssertEqual(Search.foundBest(localRanks: [2, 1], answered: false), 1)
        XCTAssertEqual(Search.foundBest(localRanks: [], answered: false), .max)
        XCTAssertEqual(Search.foundBest(localRanks: [2], answered: true), .min)
    }

    func testRankingFindsWordsInAnyOrderAndAKindsName() {
        XCTAssertEqual(Search.rank("Change agent avatar", "avatar agent"), 1)
        XCTAssertNil(Search.rank("Change agent avatar", "avatar name"))
        XCTAssertEqual(Search.rank("Groceries", "todo", secondary: ["Todo list"]), 3)
        XCTAssertEqual(Search.rank("Groceries", "groceries todo", secondary: ["Todo list"]), 4)
        XCTAssertEqual(Search.rank("Groceries", "gro", secondary: ["Todo list"]), 0)
        let list = ArtifactSummary(id: "t1", type: "todo", title: "Groceries", latestVersion: 1, entry: nil, createdAt: 1, updatedAt: 1)
        XCTAssertEqual(Search.local(rows: [], artifacts: [list], query: "todo").map(\.key), ["artifact:t1"])
        XCTAssertEqual(Search.local(rows: [], artifacts: [list], query: "todo").map(\.detail), ["Todo list"])
    }

    /// One of the app's own pages (`page`): its name in the person's
    /// language and its sidebar glyph, opening as a New Tab's Go to does;
    /// the sidebar's row for it is the same result, and a page this build
    /// doesn't know, or a cluster's old page of an artifact, isn't shown.
    func testAPageIsTheAppsOwnPlaceAndFusesWithItsRow() throws {
        let activity = try result(#"""
        {"type":"page","key":"page:activity","rank":1,"pageId":"activity","name":"Activity"}
        """#)
        XCTAssertEqual(activity.pageId, "activity")
        let shown = try XCTUnwrap(Search.shown(activity, names: names))
        XCTAssertEqual(shown.title, AppLocalization.text.native_sidebarRows_activity)
        XCTAssertNil(shown.detail)
        XCTAssertEqual(shown.glyph, "feed")
        XCTAssertEqual(shown.opens, .page(id: "activity"))
        let spaces = try XCTUnwrap(Search.shown(result(#"{"type":"page","key":"page:spaces","rank":2,"pageId":"spaces","name":"Spaces"}"#), names: names))
        XCTAssertEqual([spaces.title, spaces.glyph], [AppLocalization.text.native_newTab_spaces, "layers"])
        XCTAssertNil(Search.shown(try result(#"{"type":"page","key":"page:garden","rank":3,"pageId":"garden","name":"Garden"}"#), names: names))
        XCTAssertNil(Search.shown(try result(#"{"type":"page","key":"page:a1","rank":4,"artifactId":"a1","title":"Plan","parentId":null}"#), names: names))
        for id in PlaceRows.pageIds {
            let row = try XCTUnwrap(PlaceRows.page(id), id)
            XCTAssertEqual(PlaceRows.pageId(row), id)
            XCTAssertEqual(Search.key(row), "page:\(id)")
        }
        // Home's Activity row and the computer's page are one result, the phone's row.
        let rows = [PlaceRows.activity(), PlaceRows.artifacts()]
        let local = Search.local(rows: rows, query: "activ")
        XCTAssertEqual(local.map(\.key), ["page:activity"])
        let fused = Search.found(local: local.map(\.key), remote: [(Search.fusionKey(activity), activity.rank)])
        XCTAssertEqual(fused, [Search.Placed(key: "page:activity", local: 0, remote: 0)])
        // The inbox is no page a New Tab offers: it stays the phone's own.
        var inbox = PlaceRows.activity()
        inbox.targetKind = "inbox"
        inbox.id = "direct:inbox"
        XCTAssertEqual(Search.key(inbox), "direct:inbox")
    }

    // MARK: searchV2 (sidebar-folders-mentions-presence 4)

    private var v2: Search.Names {
        var names = names
        names.v2 = true
        return names
    }

    func testAServerWithSearchV2IsAskedForEveryTypeByName() throws {
        let body = Search.request("launch", v2: true)
        let types = try XCTUnwrap(body["types"]?.arrayValue?.compactMap(\.stringValue))
        XCTAssertEqual(Set(types), Set(Search.resultTypes + ["task", "bot", "automaton", "channel", "quest"]))
    }

    func testTasksBotsChannelsAndFoldersOpenWhereTheyLive() throws {
        let task = try XCTUnwrap(Search.shown(result(#"""
        {"type":"task","key":"task:t1","rank":1,"taskId":"t1","agentId":"a9","title":"Launch plan","joined":false,"left":false,"archived":false,"draft":false,"inFolder":false}
        """#), names: v2))
        XCTAssertEqual(task.detail, "Task · Not joined")
        XCTAssertEqual(task.opens, .conversation(agentId: "a9", title: "Launch plan"))

        let bot = try XCTUnwrap(Search.shown(result(#"""
        {"type":"bot","key":"bot:b1","rank":1,"botId":"b1","name":"Chief of Staff","username":"chief","avatar":null,"archived":false,"agentId":"a2"}
        """#), names: v2))
        XCTAssertEqual(bot.detail, "Bot · @chief")
        XCTAssertNil(Search.shown(try result(#"{"type":"bot","key":"bot:b2","rank":1,"botId":"b2","name":"Scout","username":"scout","archived":false,"agentId":null}"#), names: v2),
                     "a bot the reader has no conversation with has nowhere to open")

        let channel = try XCTUnwrap(Search.shown(result(#"""
        {"type":"channel","key":"channel:c1","rank":1,"channelId":"c1","kind":"channel","name":"design","joined":true,"archived":false}
        """#), names: v2))
        XCTAssertEqual(channel.title, "design")
        XCTAssertEqual(channel.glyph, "hash")
        XCTAssertEqual(channel.opens, .channel(id: "c1", title: "# design"))
        let dm = try XCTUnwrap(Search.shown(result(#"""
        {"type":"channel","key":"channel:d1","rank":1,"channelId":"d1","kind":"dm","name":"Alex, Mia","joined":true,"archived":false}
        """#), names: v2))
        XCTAssertEqual(dm.detail, "Direct message")
        XCTAssertEqual(dm.opens, .channel(id: "d1", title: "Alex, Mia"))
        XCTAssertNil(Search.shown(try result(#"{"type":"channel","key":"channel:c2","rank":1,"channelId":"c2","kind":"channel","name":"old","joined":false,"archived":true}"#), names: v2))

        XCTAssertNil(Search.shown(try result(#"{"type":"folder","key":"folder:f1","rank":1,"folderId":"f1","name":"Launch","audience":{"kind":"private"}}"#), names: v2),
                     "folders are gone: one an older server sends shows nothing")

    }

    func testAMessageOnACloudServerOpensOnTheMessage() throws {
        let message = try result(#"""
        {"type":"message","key":"message:m1","rank":1,"agentId":"a1","messageId":"m1","role":"user","snippet":"ship it","createdAt":1700000000000,"projectId":null}
        """#)
        XCTAssertNil(Search.shown(message, names: names), "a computer's message in no workspace has nowhere to open")
        XCTAssertEqual(try XCTUnwrap(Search.shown(message, names: v2)).opens, .message(agentId: "a1", messageId: "m1", title: "Research Assistant"))
    }

    func testATaskOrBotFusesWithItsConversation() throws {
        XCTAssertEqual(Search.fusionKey(try result(#"{"type":"task","key":"task:t1","rank":1,"taskId":"t1","agentId":"a9"}"#)), "agent:a9")
        XCTAssertEqual(Search.fusionKey(try result(#"{"type":"bot","key":"bot:b1","rank":1,"botId":"b1","agentId":"a2"}"#)), "agent:a2")
        XCTAssertEqual(Search.fusionKey(try result(#"{"type":"channel","key":"channel:c1","rank":1,"channelId":"c1"}"#)), "channel:c1")
        // A channel's own row is the computer's channel result.
        var listed = Row(id: MessagingRows.rowId("c1"), nodeId: "c1", kind: .space, label: "design", mark: .glyph("hash"), targetKind: MessagingRows.channelKind)
        listed.targetId = "c1"
        XCTAssertEqual(Search.key(listed), "channel:c1")
        // The bot and its conversation, both found, are one row.
        let fused = Search.found(local: [], remote: [("agent:a2", 1), ("agent:a2", 2)])
        XCTAssertEqual(fused.map(\.key), ["agent:a2"])
    }
}
