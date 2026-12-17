import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Folders (happy-cluster `docs/sidebar-folders-mentions-presence.md` §1):
/// the folders as the server sends them, the changes as the routes take
/// them and as this phone lays them over what it holds, and home's rows.
final class FoldersTests: XCTestCase {
    /// Launch (shared with everyone) holds t2, the bot and #general; Someday
    /// (folded, private) holds t3 and t2 again, an automaton and a Space the
    /// phone doesn't list. t1 is in none. Alex mentioned the person twice in
    /// t2's conversation and once in a subtask of it.
    static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],
     "health":{"capabilities":{"folders":true,"conversationMentions":true}},
     "bots":[{"id":"cos","name":"Chief","systemKey":"chief_of_staff","status":"active","agent":{"id":"cos-agent","workspaceId":"w","status":"idle"}},
             {"id":"helper","name":"Helper","status":"active","agent":{"id":"helper-agent","workspaceId":"w","status":"idle","unread":{"since":1}}}],
     "tasks":[
       {"id":"t1","name":"One","agent":{"id":"t1-agent","workspaceId":"w","status":"idle","lastActivityAt":1000}},
       {"id":"t2","name":"Two","agent":{"id":"t2-agent","workspaceId":"w","status":"idle","lastActivityAt":2000}},
       {"id":"t3","name":"Three","agent":{"id":"t3-agent","workspaceId":"w","status":"idle","lastActivityAt":3000,"unread":{"since":1}}}],
     "taskMemberships":[{"taskId":"t1","orderKey":"a"},{"taskId":"t2","orderKey":"b"},{"taskId":"t3","orderKey":"c"}],
     "taskPins":{"revision":1,"groups":[{"id":"old","name":"Old","collapsed":false,"tasks":[{"taskId":"t1","pinnedAt":1}]}]},
     "folders":[
       {"id":"launch","name":"Launch","icon":null,"ownerUserId":"me","audience":{"kind":"everyone"},"collapsed":false,"canManage":true,"version":"1000000001",
        "createdAt":1,"updatedAt":1,"items":[{"kind":"task","id":"t2","addedBy":"me","addedAt":1},{"kind":"bot","id":"helper","addedBy":null,"addedAt":1},
        {"kind":"channel","id":"general","addedBy":"me","addedAt":1}]},
       {"id":"someday","name":"Someday","icon":{"kind":"glyph","name":"moon"},"ownerUserId":null,"audience":{"kind":"private"},"collapsed":true,"canManage":false,"version":"1000000002",
        "createdAt":2,"updatedAt":2,"items":[{"kind":"task","id":"t3","addedAt":2},{"kind":"task","id":"t2","addedAt":2},{"kind":"automaton","id":"a1","addedAt":2},
        {"kind":"space","id":"s1","addedAt":2},{"kind":"widget","addedAt":2}]}],
     "conversationReads":[{"agentId":"t2-agent","taskId":"t2","userId":"me","mentions":2,"firstMentionId":"m1"},
                          {"agentId":"t2-sub","taskId":"t2","userId":"me","mentions":1,"firstMentionId":"m9"}]}
    """#

    private func desktop(_ text: String = fixture) throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(text.utf8))
    }

    private func labels(_ rows: [Row]) -> [String] { rows.map { $0.kind == .section ? "# \($0.label)" : $0.label } }

    private static let general: Row = {
        var row = Row(id: MessagingRows.rowId("general"), nodeId: "general", kind: .space, label: "general", targetKind: MessagingRows.channelKind)
        row.targetId = "general"
        row.badge = .count(3, mentions: false)
        return row
    }()

    private func rows(_ desktop: DesktopSnapshot) -> [Row] {
        let messaging = [Row(id: MessagingRows.channelsSection, nodeId: "c", kind: .section, label: "Channels"), Self.general]
        return SidebarRows.make(desktop, settings: [:], messaging: messaging)
    }

    // MARK: Reading

    func testTheBootstrapCarriesFoldersTheirVersionsAndTheReads() throws {
        let desktop = try desktop()
        XCTAssertTrue(desktop.foldersOn)
        let folders = try XCTUnwrap(desktop.folders)
        XCTAssertEqual(folders.map(\.id), ["launch", "someday"])
        XCTAssertEqual(folders[0].audience, .everyone)
        XCTAssertNil(folders[0].icon)
        XCTAssertEqual(folders[1].icon, .glyph("moon"))
        XCTAssertNil(folders[1].ownerUserId)
        XCTAssertEqual(folders[1].versionNumber, 1_000_000_002)
        // An item of a kind it can't read is left out, never the folder.
        XCTAssertEqual(folders[1].items.map(\.kind), ["task", "task", "automaton", "space"])
        XCTAssertEqual(desktop.conversationReads?.map(\.mentions), [2, 1])
        // Without the flag, the folders aren't home's.
        XCTAssertFalse(try self.desktop(Self.fixture.replacingOccurrences(of: #""folders":true"#, with: #""folders":false"#)).foldersOn)
    }

    // MARK: Home's rows

    /// Folders under the places, over the messaging sections; what is in
    /// one leaves its default section; pins are gone; one item may be in
    /// two folders, each row its own; automata and Spaces draw nothing.
    func testHomeShowsFoldersAndWhatIsInThemLeavesItsSection() throws {
        let rows = Rows.visible(rows(try desktop()))
        XCTAssertEqual(labels(rows), [
            "Artifacts",
            "# Folders", "# Launch", "Two", "Helper", "general", "# Someday",
            "# Channels",
            "# Bots", "Chief",
            "# Tasks", "One",
        ])
        let all = self.rows(try desktop())
        XCTAssertEqual(all.filter { $0.targetId == "t2" }.map(\.id), ["folder:launch:task:t2", "folder:someday:task:t2"])
        XCTAssertEqual(all.first { $0.id == "folder:launch:task:t2" }?.folderId, "launch")
        XCTAssertEqual(all.first { $0.id == "direct:folders" }?.add, .folder)
        XCTAssertEqual(all.first { $0.id == "folder:launch" }?.add, .folderItems)
        XCTAssertTrue(all.first { $0.id == "folder:launch" }?.shared == true)
        XCTAssertFalse(all.contains { $0.pinnable || $0.pinGroupId != nil })
    }

    /// A task's mentions are its conversations' together, an "@" badge;
    /// a folded folder says its mentions, an open one nothing.
    func testMentionsAndAFoldedFoldersBadge() throws {
        let all = rows(try desktop())
        XCTAssertEqual(all.first { $0.id == "folder:launch:task:t2" }?.badge, .mentions(3))
        XCTAssertEqual(all.first { $0.id == "folder:launch" }?.badge, MessagingRules.Badge.none)
        XCTAssertEqual(all.first { $0.id == "folder:launch" }?.mentions, 3)
        XCTAssertEqual(all.first { $0.id == "folder:someday" }?.badge, .mentions(3))
        // Folded with no mentions: how many of its items the person's
        // memberships say are unread, not the agents' own marks (§1.8).
        var desktop = try desktop()
        desktop.conversationReads = []
        XCTAssertEqual(rows(desktop).first { $0.id == "folder:someday" }?.badge, MessagingRules.Badge.none)
        desktop.taskMemberships?[2].unread = .object(["since": 1, "reason": "new_messages"])
        XCTAssertEqual(rows(desktop).first { $0.id == "folder:someday" }?.badge, .count(1, mentions: false))
    }

    // MARK: Changes

    func testChangesLayOverTheFoldersAsTheServerWouldMakeThem() throws {
        let folders = try XCTUnwrap(try desktop().folders)
        let t1 = FolderItemRef(kind: "task", id: "t1"), t2 = FolderItemRef(kind: "task", id: "t2")
        let made = folders.applying(.create(id: "new", name: "New", icon: nil, audience: .private, afterFolderId: "launch", items: [t1]), now: 5, me: "me")
        XCTAssertEqual(made.map(\.id), ["launch", "new", "someday"])
        XCTAssertEqual(made[1].items.map(\.ref), [t1])
        // A move between folders takes it out of the one it left.
        let moved = folders.applying(.put(folderId: "someday", item: FolderItemRef(kind: "bot", id: "helper"), afterItem: t2, fromFolderId: "launch"), now: 5, me: "me")
        XCTAssertEqual(moved[0].items.map(\.id), ["t2", "general"])
        XCTAssertEqual(moved[1].items.map(\.id), ["t3", "t2", "helper", "a1", "s1"])
        // The person's own place: last among their folders, folded.
        let placed = folders.applying(.place(folderId: "launch", collapsed: true, after: .some("someday")), now: 5, me: "me")
        XCTAssertEqual(placed.map(\.id), ["someday", "launch"])
        XCTAssertTrue(placed[1].collapsed)
        XCTAssertEqual(folders.applying(.remove(folderId: "launch", item: t2), now: 5, me: "me")[0].items.map(\.id), ["helper", "general"])
        XCTAssertEqual(folders.applying(.delete(folderId: "launch"), now: 5, me: "me").map(\.id), ["someday"])
        // A folder emptied stays (§1.1).
        let emptied = [Folder(id: "f", name: "F", items: [Folder.Item(kind: "task", id: "t1")])].applying(.remove(folderId: "f", item: t1), now: 5, me: nil)
        XCTAssertEqual(emptied.map(\.items.count), [0])
    }

    /// Each change is kept as an intent and read back the same, and goes to
    /// its route with the intent's ID as its mutation ID.
    func testChangesAreKeptAndSentAsTheRoutesTakeThem() throws {
        let item = FolderItemRef(kind: "channel", id: "general")
        let changes: [FolderChange] = [
            .create(id: "f1", name: "Launch", icon: .glyph("moon"), audience: .users(["a", "b"]), afterFolderId: nil, items: [item]),
            .edit(folderId: "f1", name: "Ship", icon: .some(nil), audience: .everyone),
            .place(folderId: "f1", collapsed: true, after: .some(nil)),
            .put(folderId: "f1", item: item, afterItem: nil, fromFolderId: "f0"),
            .remove(folderId: "f1", item: item),
            .delete(folderId: "f1"),
        ]
        for change in changes {
            let intent = Intent(kind: .folder, target: change.folderId, value: change.value, createdAt: 1)
            XCTAssertEqual(FolderChange(intent), change)
        }
        let create = changes[0].request(mutationId: "m")
        XCTAssertEqual(create.method, "POST")
        XCTAssertEqual(create.path, "/v0/folders")
        XCTAssertEqual(create.body?["id"], .string("f1"))
        XCTAssertEqual(create.body?["audience"]?["userIds"], .array([.string("a"), .string("b")]))
        XCTAssertNil(create.body?["afterFolderId"])
        XCTAssertNil(create.body?["op"])
        let place = changes[2].request(mutationId: "m")
        XCTAssertEqual([place.method, place.path], ["PATCH", "/v0/folders/f1/place"])
        XCTAssertEqual(place.body?["afterFolderId"], .null)
        let put = changes[3].request(mutationId: "m")
        XCTAssertEqual([put.method, put.path], ["POST", "/v0/folders/f1/items"])
        XCTAssertEqual(put.body?["fromFolderId"], .string("f0"))
        XCTAssertEqual(put.body?["mutationId"], .string("m"))
        let remove = changes[4].request(mutationId: "m")
        XCTAssertEqual([remove.method, remove.path], ["DELETE", "/v0/folders/f1/items/channel/general"])
        XCTAssertNil(remove.body)
    }

    /// A list read whole keeps a folder answered since at a newer version;
    /// one at the same version is taken (what the reader sees may change
    /// without the folder changing). Places reorder by their keys.
    func testMergesKeepTheNewestAndPlacesAreThePersonsOwn() throws {
        let folders = try XCTUnwrap(try desktop().folders)
        var newer = folders[0]
        newer.version = "1000000009"
        newer.name = "Answered"
        var listed = folders
        listed[0].collapsed = true
        let merged = Folders.merged(listed, over: [newer, folders[1]])
        XCTAssertEqual(merged[0].name, "Answered")
        XCTAssertTrue(merged[0].collapsed, "its fold is the list's")
        var same = folders[0]
        same.items.removeLast()
        XCTAssertTrue(Folders.newer(same, than: folders[0]))
        XCTAssertFalse(Folders.newer(folders[0], than: newer))
        let placed = Folders.placed(folders, [(id: "someday", collapsed: false, orderKey: "a")])
        XCTAssertEqual(placed.map(\.id), ["someday", "launch"])
        XCTAssertFalse(placed[0].collapsed)
    }

    // MARK: Moving

    func testAFoldersItemMovesAmongTheFoldersAndAFolderAmongThem() throws {
        let rows = Rows.visible(rows(try desktop()))
        let general = try XCTUnwrap(rows.firstIndex { $0.id == "folder:launch:channel:general" })
        let into = try XCTUnwrap(SidebarReorder.move(rows, at: general, to: 0 + 1))
        XCTAssertEqual(into.kind, "folderItem")
        XCTAssertEqual(into.id, "channel:general")
        XCTAssertNil(into.afterId)
        XCTAssertEqual(into.groupId, "launch")
        // Past the next heading: into Someday, out of Launch.
        let units = try XCTUnwrap(SidebarReorder.family(rows, at: general))
        let out = try XCTUnwrap(SidebarReorder.move(rows, at: general, to: units.count - 1))
        XCTAssertEqual(out.groupId, "someday")
        XCTAssertEqual(out.fromGroupId, "launch")
        let heading = try XCTUnwrap(rows.firstIndex { $0.id == "folder:launch" })
        let folder = try XCTUnwrap(SidebarReorder.move(rows, at: heading, to: 1))
        XCTAssertEqual([folder.kind, folder.id, folder.afterId], ["folder", "launch", "someday"])
    }

    func testAMoveLandsInTheFolderItWasSetDownIn() throws {
        let rows = rows(try desktop())
        func folder(_ rows: [Row], _ id: String) -> [String] { rows.filter { $0.folderId == id && $0.kind != .section && $0.depth == 0 }.map { "folder:\(id):" + $0.id.split(separator: ":", maxSplits: 2)[2] } }
        // First in Launch.
        let general = try XCTUnwrap(SidebarReorder.moved(rows, .init(kind: "folderItem", id: "channel:general", afterId: nil, groupId: "launch")))
        XCTAssertEqual(folder(general, "launch"), ["folder:launch:channel:general", "folder:launch:task:t2", "folder:launch:bot:helper"])
        // Out of Launch, into Someday after Three.
        let out = SidebarReorder.moved(rows, .init(kind: "folderItem", id: "bot:helper", afterId: "task:t3", groupId: "someday", fromGroupId: "launch"))
        XCTAssertEqual(folder(out, "launch"), ["folder:launch:task:t2", "folder:launch:channel:general"])
        XCTAssertEqual(folder(out, "someday"), ["folder:someday:task:t3", "folder:someday:bot:helper", "folder:someday:task:t2"])
        // Two is in Someday already: it is there once, where it was set down.
        let twice = SidebarReorder.moved(rows, .init(kind: "folderItem", id: "task:t2", afterId: nil, groupId: "someday", fromGroupId: "launch"))
        XCTAssertEqual(folder(twice, "launch"), ["folder:launch:bot:helper", "folder:launch:channel:general"])
        XCTAssertEqual(folder(twice, "someday"), ["folder:someday:task:t2", "folder:someday:task:t3"])
        // Set down just after its own copy: where the copy stood.
        let after = SidebarReorder.moved(rows, .init(kind: "folderItem", id: "task:t2", afterId: "task:t2", groupId: "someday", fromGroupId: "launch"))
        XCTAssertEqual(folder(after, "someday"), ["folder:someday:task:t3", "folder:someday:task:t2"])
        // A folder among the folders, with what is in it.
        let folders = SidebarReorder.moved(rows, .init(kind: "folder", id: "launch", afterId: "someday"))
        XCTAssertEqual(folders.filter { $0.targetKind == "folder" }.map(\.id), ["folder:someday", "folder:launch"])
        XCTAssertEqual(folder(folders, "launch").count, 3)
        // What isn't there moves nothing.
        XCTAssertEqual(SidebarReorder.moved(rows, .init(kind: "folderItem", id: "task:t1", afterId: nil, groupId: "launch", fromGroupId: "someday")), rows)
    }

    func testATaskInAFolderIsUnreadAsThePersonsMembershipSays() throws {
        let text = Self.fixture.replacingOccurrences(of: #"{"taskId":"t2","orderKey":"b"}"#, with: #"{"taskId":"t2","orderKey":"b","unread":{"since":5,"reason":"mention"}}"#)
        let row = try XCTUnwrap(rows(try desktop(text)).first { $0.id == "folder:launch:task:t2" })
        XCTAssertTrue(row.unread)
        XCTAssertEqual(rows(try desktop()).first { $0.id == "folder:launch:task:t2" }?.unread, false)
    }

    /// As a finger carries one: each step a move over the rows as they
    /// now are, and, set down, the one move from where it was lifted.
    func testACarryIntoAnotherFolderSaysOneMove() throws {
        let lifted = rows(try desktop())
        var rows = lifted
        let start = try XCTUnwrap(rows.firstIndex { $0.id == "folder:launch:bot:helper" })
        let id = rows[start].id
        // Up, into Launch's first place; then past Launch's heading, below Someday's.
        let index = try XCTUnwrap(rows.firstIndex { $0.id == id })
        let units = try XCTUnwrap(SidebarReorder.family(rows, at: index))
        let someday = try XCTUnwrap(units.firstIndex { rows[$0.lowerBound].id == "folder:someday" })
        let step = try XCTUnwrap(SidebarReorder.move(rows, at: index, to: someday))
        XCTAssertEqual(step.groupId, "someday")
        rows = SidebarReorder.moved(rows, step)
        // Carried, it keeps its ID: the finger is on its view.
        XCTAssertEqual(rows[try XCTUnwrap(SidebarReorder.index(rows, kind: step.kind, id: step.id, groupId: step.groupId))].id, id)
        let now = try XCTUnwrap(rows.firstIndex { $0.id == id })
        let place = try XCTUnwrap(SidebarReorder.family(rows, at: now)?.firstIndex { $0.lowerBound == now })
        let from = try XCTUnwrap(lifted.firstIndex { $0.id == "folder:launch:bot:helper" })
        let move = try XCTUnwrap(SidebarReorder.move(lifted, at: from, to: place))
        XCTAssertEqual(move, .init(kind: "folderItem", id: "bot:helper", afterId: nil, groupId: "someday", fromGroupId: "launch"))
    }

    /// A list read begun before the person's places changed brings its
    /// folders' contents, not their old order and folds.
    func testAnOlderReadKeepsThePlacesHeld() throws {
        let held = Folders.placed(try desktop().folders!, [(id: "someday", collapsed: false, orderKey: "a"), (id: "launch", collapsed: true, orderKey: "b")])
        var listed = try desktop().folders!
        listed[0].name = "Launched"
        listed[0].version = "1000000009"
        let older = SyncEngine.listed(listed, over: held, fresh: true, placed: false) { next, _ in next }
        XCTAssertEqual(older.map(\.id), ["someday", "launch"])
        XCTAssertEqual(older.map(\.collapsed), [false, true])
        XCTAssertEqual(older[1].name, "Launched")
        let newer = SyncEngine.listed(listed, over: held, fresh: true, placed: true) { next, _ in next }
        XCTAssertEqual(newer.map(\.id), ["launch", "someday"])
    }

    /// Automata, Spaces and public channels the person isn't in are read
    /// for the folders and drawn in them; until read, they keep their place.
    func testAutomataSpacesAndUnjoinedChannelsShowInFolders() throws {
        var desktop = try desktop()
        desktop.folders?[1].items.append(Folder.Item(kind: "channel", id: "open", addedBy: nil, addedAt: 3))
        XCTAssertEqual(FolderExtras().missing(in: desktop.folders!, joined: ["general"]).automata, true)
        XCTAssertEqual(FolderExtras().missing(in: desktop.folders!, joined: ["general"]).spaces, ["s1"])
        XCTAssertEqual(FolderExtras().missing(in: desktop.folders!, joined: ["general"]).channels, ["open"])
        let open = MessagingWire.Channel(id: "open", kind: .channel, name: "open", topic: "", visibility: .public, dmUserIds: nil, createdBy: "u", createdAt: 1, updatedAt: 1,
                                         archivedAt: nil, lastSeq: 1, lastMessageAt: nil, memberCount: 2, version: "1")
        desktop.conversationReads = [ConversationRead(agentId: "a1-agent", readAt: 5)]
        let extras = FolderExtras(automata: ["a1": .init(id: "a1", name: "Watcher", agentId: "a1-agent", replyPending: true, lastReplyAt: 9)], spaces: ["s1": "Board"], channels: ["open": open])
        let rows = SidebarRows.make(desktop, settings: [:], extras: extras)
        let someday = rows.filter { $0.folderId == "someday" && $0.kind != .section }
        XCTAssertEqual(someday.map(\.label), ["Three", "Two", "Watcher", "Board", "open"])
        let watcher = try XCTUnwrap(someday.first { $0.targetKind == "automaton" })
        XCTAssertEqual(watcher.agentId, "a1-agent")
        XCTAssertTrue(watcher.unread, "it answered after the person last read")
        XCTAssertEqual(watcher.status, .working)
        XCTAssertEqual(someday.first { $0.label == "Board" }?.targetKind, "space")
        XCTAssertEqual(someday.last?.targetKind, MessagingRows.channelKind)
    }

    /// "Hide subtasks" (§11): on unless set to false, where the server keeps it.
    func testSubtasksHideUnlessTheyreAskedFor() throws {
        let text = Self.fixture.replacingOccurrences(of: #"{"id":"t1-agent","workspaceId":"w","status":"idle","lastActivityAt":1000}"#,
                                                     with: #"{"id":"t1-agent","workspaceId":"w","status":"idle","lastActivityAt":1000,"subtasks":[{"id":"t1-sub","workspaceId":"w","status":"idle","title":"Sub"}]}"#)
        func subtasks(_ text: String, _ settings: [String: JSONValue]) throws -> Int {
            SidebarRows.make(try desktop(text), settings: settings).filter(\.isSubtask).count
        }
        XCTAssertEqual(try subtasks(text, [:]), 1, "a server without the setting shows them")
        let served = text.replacingOccurrences(of: #""folders":true"#, with: #""folders":true,"hideSubtasksSetting":true"#)
        XCTAssertEqual(try subtasks(served, [:]), 0)
        XCTAssertEqual(try subtasks(served, [DesktopSettingKeys.hideSubtasks: .null]), 0)
        XCTAssertEqual(try subtasks(served, [DesktopSettingKeys.hideSubtasks: .bool(false)]), 1)
    }
}
