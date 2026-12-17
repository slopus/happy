import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Folders that nest (happy-cluster `docs/sidebar-folders-mentions-presence.md`
/// §1.11): the tree as home draws it, its unread rolled up, where a folder
/// may go, the changes as the routes take them, and late answers.
final class FolderTreeTests: XCTestCase {
    /// Launch (shared with everyone, the person manages it) holds Design
    /// (🎨, holding Assets with t3, and the Helper bot) and Eng (t2), then
    /// t2 itself. Someday, private and folded, holds t1.
    static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],
     "health":{"capabilities":{"folders":true,"folderTree":true,"conversationMentions":true}},
     "bots":[{"id":"helper","name":"Helper","status":"active","agent":{"id":"helper-agent","workspaceId":"w","status":"idle"}}],
     "tasks":[
       {"id":"t1","name":"One","agent":{"id":"t1-agent","workspaceId":"w","status":"idle","lastActivityAt":1000}},
       {"id":"t2","name":"Two","agent":{"id":"t2-agent","workspaceId":"w","status":"idle","lastActivityAt":2000}},
       {"id":"t3","name":"Three","agent":{"id":"t3-agent","workspaceId":"w","status":"idle","lastActivityAt":3000}}],
     "taskMemberships":[{"taskId":"t1","orderKey":"a"},{"taskId":"t2","orderKey":"b"},{"taskId":"t3","orderKey":"c"}],
     "folders":[
       {"id":"launch","name":"Launch","icon":null,"parentId":null,"position":null,"ownerUserId":"me","audience":{"kind":"everyone"},"collapsed":false,
        "canManage":true,"canEdit":true,"version":"10","treeVersion":"5","createdAt":1,"updatedAt":1,"items":[{"kind":"task","id":"t2","addedAt":1}]},
       {"id":"design","name":"Design","icon":{"kind":"emoji","value":"🎨"},"parentId":"launch","position":"a","ownerUserId":"me","audience":{"kind":"everyone"},
        "collapsed":false,"canManage":true,"canEdit":true,"version":"11","treeVersion":"5","createdAt":1,"updatedAt":1,"items":[{"kind":"bot","id":"helper","addedAt":1}]},
       {"id":"assets","name":"Assets","icon":null,"parentId":"design","position":"a","ownerUserId":"me","audience":{"kind":"everyone"},"collapsed":false,
        "canManage":true,"canEdit":true,"version":"12","treeVersion":"5","createdAt":1,"updatedAt":1,"items":[{"kind":"task","id":"t3","addedAt":1}]},
       {"id":"eng","name":"Eng","icon":{"kind":"glyph","name":"code"},"parentId":"launch","position":"b","ownerUserId":"me","audience":{"kind":"everyone"},
        "collapsed":false,"canManage":true,"canEdit":true,"version":"13","treeVersion":"5","createdAt":1,"updatedAt":1,"items":[{"kind":"task","id":"t2","addedAt":1}]},
       {"id":"someday","name":"Someday","icon":null,"parentId":null,"position":null,"ownerUserId":"me","audience":{"kind":"private"},"collapsed":true,
        "canManage":true,"canEdit":true,"version":"20","treeVersion":"2","createdAt":2,"updatedAt":2,"items":[{"kind":"task","id":"t1","addedAt":2}]}],
     "conversationReads":[{"agentId":"t2-agent","taskId":"t2","userId":"me","mentions":2,"firstMentionId":"m1"}]}
    """#

    private func desktop(_ text: String = fixture) throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(text.utf8))
    }

    private func rows(_ desktop: DesktopSnapshot) -> [Row] {
        SidebarRows.make(desktop, settings: [:], messaging: [Row(id: MessagingRows.channelsSection, nodeId: "c", kind: .section, label: "Channels")])
    }

    /// Each row as "  Label" indented by its depth; a heading "# Label".
    private func drawn(_ rows: [Row]) -> [String] {
        rows.map { $0.kind == .section ? "# \($0.label)" : String(repeating: "  ", count: $0.depth) + $0.label }
    }

    private func unread(_ desktop: inout DesktopSnapshot, _ taskIds: Set<String>) {
        for index in desktop.taskMemberships!.indices where taskIds.contains(desktop.taskMemberships![index].taskId) {
            desktop.taskMemberships![index].unread = .object(["since": 1, "reason": "new_messages"])
        }
    }

    // MARK: Reading

    func testTheTreeIsReadWithItsEmojiAndRights() throws {
        let desktop = try desktop()
        XCTAssertTrue(desktop.folderTreeOn)
        let folders = try XCTUnwrap(desktop.folders)
        XCTAssertEqual(folders.map(\.parentId), [nil, "launch", "design", "launch", nil])
        XCTAssertEqual(folders[1].icon, .emoji("🎨"))
        XCTAssertEqual(folders[0].treeVersionNumber, 5)
        XCTAssertTrue(folders[1].canEdit)
        // The emoji goes back as the server takes it.
        XCTAssertEqual(PinIcon.emoji("🎨").json, .object(["kind": .string("emoji"), "value": .string("🎨")]))
        // Without the flag, folders don't nest.
        XCTAssertFalse(try self.desktop(Self.fixture.replacingOccurrences(of: #""folderTree":true"#, with: #""folderTree":false"#)).folderTreeOn)
    }

    // MARK: Home's rows

    /// At home's very top: each folder a row under its parent, its
    /// subfolders first and then its items, indented; a folded one hides
    /// what is under it, and nothing after it.
    func testFoldersNestAtTheVeryTop() throws {
        let all = rows(try desktop())
        XCTAssertEqual(drawn(Rows.visible(all)), [
            "# Folders",
            "Launch",
            "  Design",
            "    Assets",
            "      Three",
            "    Helper",
            "  Eng",
            "    Two",
            "  Two",
            "Someday",
            "Artifacts",
            "# Channels",
            "# Bots",
            "# Tasks",
        ])
        let design = try XCTUnwrap(all.first { $0.id == "folder:design" })
        XCTAssertEqual(design.kind, .space)
        XCTAssertEqual(design.targetKind, "folder")
        XCTAssertEqual(design.folderParentId, "launch")
        XCTAssertEqual(design.mark, .emoji("🎨"))
        XCTAssertEqual(design.collapsed, false)
        XCTAssertTrue(design.inFolderTree)
        // An item is its folder's, each copy its own row.
        XCTAssertEqual(all.filter { $0.targetId == "t2" }.map(\.id), ["folder:eng:task:t2", "folder:launch:task:t2"])
        XCTAssertEqual(all.first { $0.id == "folder:assets:task:t3" }?.folderId, "assets")
        XCTAssertEqual(all.first { $0.id == "direct:folders" }?.add, .folder)
    }

    /// A folder's counter is everything under it, each item once (§1.11):
    /// folded, it shows; open, it says nothing.
    func testUnreadRollsUpEachItemOnce() throws {
        var desktop = try desktop()
        desktop.conversationReads = []
        unread(&desktop, ["t2", "t3"])
        desktop.folders![0].collapsed = true
        let rows = rows(desktop)
        // t2 is in Launch and in Eng: one unread item, with t3 two.
        XCTAssertEqual(rows.first { $0.id == "folder:launch" }?.badge, .count(2, mentions: false))
        XCTAssertEqual(drawn(Rows.visible(rows)).prefix(4), ["# Folders", "Launch", "Someday", "Artifacts"])
        // Mentions first, summed over the items once.
        desktop.conversationReads = try self.desktop().conversationReads
        XCTAssertEqual(self.rows(desktop).first { $0.id == "folder:launch" }?.badge, .mentions(2))
        // Open, the folder says nothing; a folded subfolder its own.
        desktop.folders![0].collapsed = false
        desktop.folders![1].collapsed = true
        let open = self.rows(desktop)
        XCTAssertEqual(open.first { $0.id == "folder:launch" }?.badge, MessagingRules.Badge.none)
        XCTAssertEqual(open.first { $0.id == "folder:design" }?.badge, .count(1, mentions: false))
    }

    // MARK: Where a folder may go

    func testDestinationsKeepDepthTreesAndRights() throws {
        let folders = try XCTUnwrap(try desktop().folders)
        // Not into itself, under itself or where it is; the top for its manager.
        let assets = Folders.destinations(for: "assets", in: folders)
        XCTAssertEqual(assets.folders.map(\.id), ["launch", "eng", "someday"])
        XCTAssertTrue(assets.top)
        XCTAssertEqual(Folders.destinations(for: "design", in: folders).folders.map(\.id), ["eng", "someday"])
        // Without the tree's management: only within it, never the top.
        var shared = folders
        for index in shared.indices { shared[index].canManage = false }
        XCTAssertEqual(Folders.destinations(for: "assets", in: shared).folders.map(\.id), ["launch", "eng"])
        XCTAssertFalse(Folders.destinations(for: "assets", in: shared).top)
        // A root goes under another folder only for its manager.
        XCTAssertEqual(Folders.destinations(for: "someday", in: folders).folders.map(\.id), ["launch", "design", "assets", "eng"])
        XCTAssertFalse(Folders.destinations(for: "someday", in: folders).top)
        XCTAssertEqual(Folders.destinations(for: "someday", in: shared).folders.map(\.id), [])
        // Eight deep at most.
        var chain = [Folder(id: "f1", name: "1")]
        for level in 2...8 {
            var folder = Folder(id: "f\(level)", name: "\(level)")
            folder.parentId = "f\(level - 1)"
            chain.append(folder)
        }
        XCTAssertEqual(Folders.depth("f8", in: chain), 8)
        XCTAssertFalse(Folders.roomForSubfolder(in: "f8", of: chain))
        XCTAssertTrue(Folders.roomForSubfolder(in: "f7", of: chain))
        XCTAssertEqual(Folders.height("f1", in: chain), 8)
        XCTAssertTrue(Folders.isEmpty("f8", in: chain))
        XCTAssertFalse(Folders.isEmpty("f7", in: chain))
    }

    // MARK: Changes

    func testChangesLayOverTheTreeAsTheServerWouldMakeThem() throws {
        let folders = try XCTUnwrap(try desktop().folders)
        // A subfolder takes its tree's audience, after its sibling.
        let made = folders.applying(.create(id: "new", name: "New", icon: .emoji("🚀"), audience: .private, parentId: "launch", afterFolderId: "design", items: []), now: 5, me: "me")
        XCTAssertEqual(made.map(\.id), ["launch", "design", "assets", "new", "eng", "someday"])
        XCTAssertEqual(made[3].audience, .everyone)
        XCTAssertEqual(made[3].parentId, "launch")
        // Into another tree, with everything under it, taking its audience.
        let moved = folders.applying(.move(folderId: "design", parentId: "someday", afterFolderId: nil), now: 5, me: "me")
        XCTAssertEqual(moved.map(\.id), ["launch", "eng", "someday", "design", "assets"])
        XCTAssertEqual(moved.filter { $0.id == "design" || $0.id == "assets" }.map(\.audience), [.private, .private])
        // To the top level: its own root, its audience kept.
        let top = folders.applying(.move(folderId: "assets", parentId: nil, afterFolderId: nil), now: 5, me: "me")
        XCTAssertNil(top.first { $0.id == "assets" }?.parentId)
        XCTAssertEqual(top.first { $0.id == "assets" }?.audience, .everyone)
        // Never under itself.
        XCTAssertEqual(folders.applying(.move(folderId: "launch", parentId: "assets", afterFolderId: nil), now: 5, me: "me"), folders)
        // A deleted folder takes its subtree.
        XCTAssertEqual(folders.applying(.delete(folderId: "design"), now: 5, me: "me").map(\.id), ["launch", "eng", "someday"])
    }

    func testTreeChangesAreSentAsTheRoutesTakeThem() throws {
        // A subfolder's own audience is never sent, nor kept: it is its tree's.
        let create = FolderChange.create(id: "new", name: "New", icon: .emoji("🚀"), audience: .private, parentId: "launch", afterFolderId: "design", items: [])
        let made = create.request(mutationId: "m1")
        XCTAssertEqual(made.method, "POST")
        XCTAssertEqual(made.path, "/v0/folders")
        // Under a parent, no audience: the tree's is the subfolder's.
        XCTAssertEqual(made.body?["parentId"], .string("launch"))
        XCTAssertNil(made.body?["audience"])
        XCTAssertEqual(made.body?["afterFolderId"], .string("design"))
        XCTAssertEqual(made.body?["icon"], .object(["kind": .string("emoji"), "value": .string("🚀")]))
        let move = FolderChange.move(folderId: "assets", parentId: "eng", afterFolderId: nil).request(mutationId: "m2")
        XCTAssertEqual(move.method, "POST")
        XCTAssertEqual(move.path, "/v0/folders/assets/move")
        XCTAssertEqual(move.body, .object(["parentId": .string("eng"), "afterFolderId": .null, "mutationId": .string("m2")]))
        XCTAssertEqual(FolderChange.move(folderId: "assets", parentId: nil, afterFolderId: nil).request(mutationId: "m3").body?["parentId"], .null)
        // Kept as an intent and read back whole.
        for change in [create, FolderChange.move(folderId: "assets", parentId: "eng", afterFolderId: "x")] {
            let intent = Intent(kind: .folder, target: change.folderId, value: change.value, createdAt: 1)
            XCTAssertEqual(FolderChange(intent), change)
        }
        XCTAssertTrue(create.structural)
        XCTAssertFalse(FolderChange.create(id: "r", name: "R", icon: nil, audience: .private, afterFolderId: nil, items: []).structural)
    }

    /// A listing older than the one held for a tree is dropped (§1.11); a
    /// folder that changed trees isn't compared.
    func testALateAnswerForATreeIsDropped() throws {
        let held = try XCTUnwrap(try desktop().folders)
        var older = held
        older[0].treeVersion = "4"
        XCTAssertTrue(Folders.stale(older, under: held))
        var newer = held
        for index in newer.indices where newer[index].treeVersion == "5" { newer[index].treeVersion = "6" }
        XCTAssertFalse(Folders.stale(newer, under: held))
        // Design moved into Someday, whose tree is at 3: not older.
        var moved = held.applying(.move(folderId: "design", parentId: "someday", afterFolderId: nil), now: 5, me: "me")
        for index in moved.indices where Folders.root(moved[index].id, in: moved) == "someday" { moved[index].treeVersion = "3" }
        XCTAssertFalse(Folders.stale(moved, under: held))
        XCTAssertFalse(Folders.stale(held, under: nil))
    }

    // MARK: Moving by hand

    /// A folder moves among its sibling folders with what is under it; an
    /// item among its folder's items.
    func testAFolderMovesAmongItsSiblingsAndAnItemInItsFolder() throws {
        let rows = rows(try desktop())
        let eng = try XCTUnwrap(rows.firstIndex { $0.id == "folder:eng" })
        XCTAssertEqual(SidebarReorder.moveKind(rows[eng]), "treeFolder")
        let siblings = try XCTUnwrap(SidebarReorder.family(rows, at: eng))
        XCTAssertEqual(siblings.map { rows[$0.lowerBound].id }, ["folder:design", "folder:eng"])
        // Design carries Assets, Three and Helper with it.
        XCTAssertEqual(siblings[0].count, 4)
        let move = try XCTUnwrap(SidebarReorder.move(rows, at: eng, to: 0))
        XCTAssertEqual(move, SidebarReorder.Move(kind: "treeFolder", id: "eng", afterId: nil, groupId: "launch"))
        let after = SidebarReorder.moved(rows, move)
        XCTAssertEqual(drawn(after).prefix(5), ["# Folders", "Launch", "  Eng", "    Two", "  Design"])
        // The roots: the person's own order.
        let someday = try XCTUnwrap(rows.firstIndex { $0.id == "folder:someday" })
        XCTAssertEqual(SidebarReorder.move(rows, at: someday, to: 0), SidebarReorder.Move(kind: "treeFolder", id: "someday", afterId: nil, groupId: nil))
        // An item stays among its folder's items, after its subfolders.
        let helper = try XCTUnwrap(rows.firstIndex { $0.id == "folder:design:bot:helper" })
        XCTAssertEqual(SidebarReorder.moveKind(rows[helper]), "treeItem")
        XCTAssertEqual(SidebarReorder.family(rows, at: helper)?.count, 1)
        XCTAssertNil(SidebarReorder.move(rows, at: helper, to: 0))
    }

    // MARK: Emoji

    func testEmojiAreOneEmojiAsTheServerTakesThem() {
        XCTAssertTrue(FolderEmoji.choices.allSatisfy(FolderEmoji.valid))
        for good in ["🎨", "👍🏽", "🇺🇸", "1️⃣", "❤️", "👩‍💻"] { XCTAssertTrue(FolderEmoji.valid(good), good) }
        for bad in ["a", "1", "☺", "\u{FE0F}", "🎨🎨", "", "🏽"] { XCTAssertFalse(FolderEmoji.valid(bad), bad) }
    }
}
