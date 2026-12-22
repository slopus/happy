import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Home on a Happy Cloud server, now that folders and pin groups are gone:
/// whatever an older server still sends of them, tasks stand in Tasks, the
/// latest first, bots in Bots and channels in Channels, each section under
/// its title; nothing is a folder or a group.
final class CloudHomeSectionsTests: XCTestCase {
    /// An older server: a folder holding t1, the bot and #general, and a
    /// pin group holding t2, with the folders flag on.
    private static let fixture = #"""
    {"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],
     "health":{"capabilities":{"folders":true,"folderTree":true,"conversationMentions":true}},
     "bots":[{"id":"helper","name":"Helper","status":"active","agent":{"id":"helper-agent","workspaceId":"w","status":"idle"}}],
     "tasks":[
       {"id":"t1","name":"One","agent":{"id":"t1-agent","workspaceId":"w","status":"idle","lastActivityAt":1000}},
       {"id":"t2","name":"Two","agent":{"id":"t2-agent","workspaceId":"w","status":"idle","lastActivityAt":2000}}],
     "taskMemberships":[{"taskId":"t1","orderKey":"a"},{"taskId":"t2","orderKey":"b"}],
     "taskPins":{"revision":4,"groups":[{"id":"g","name":"Launch","collapsed":false,"createdAt":1,"updatedAt":1,"tasks":[{"taskId":"t2","pinnedAt":5}]}]},
     "folders":[{"id":"f","name":"Folder","icon":{"kind":"emoji","value":"🚀"},"parentId":null,"ownerUserId":"me","audience":{"kind":"private"},
       "collapsed":false,"canManage":true,"canEdit":true,"version":"1","createdAt":1,"updatedAt":1,
       "items":[{"kind":"task","id":"t1","addedAt":1},{"kind":"bot","id":"helper","addedAt":1},{"kind":"channel","id":"general","addedAt":1}]}],
     "conversationReads":[{"agentId":"t1-agent","taskId":"t1","userId":"me","mentions":2,"firstMentionId":"m1"}]}
    """#

    private func rows() throws -> [Row] {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
        var general = Row(id: MessagingRows.rowId("general"), nodeId: "general", kind: .space, label: "general", targetKind: MessagingRows.channelKind)
        general.targetId = "general"
        let messaging = [Row(id: MessagingRows.channelsSection, nodeId: "c", kind: .section, label: "Channels"), general]
        return SidebarRows.make(desktop, settings: [:], messaging: messaging)
    }

    func testEverythingStandsInItsOwnSection() throws {
        let rows = try rows()
        XCTAssertEqual(rows.map { $0.kind == .section ? "# \($0.label)" : $0.label }, [
            "Artifacts", "# Channels", "general", "# Bots", "Helper", "# Tasks", "Two", "One",
        ])
        XCTAssertFalse(rows.contains { $0.id.hasPrefix("folder:") || $0.id.hasPrefix("pin-group:") })
        // The latest first, as the server orders them: no finger moves a task.
        let one = try XCTUnwrap(rows.first { $0.targetId == "t1" })
        XCTAssertTrue(one.inRecent)
        XCTAssertNil(SidebarReorder.moveKind(one))
        XCTAssertEqual(SidebarReorder.moveKind(try XCTUnwrap(rows.first { $0.targetId == "helper" })), "bot")
        // Its mentions still show.
        XCTAssertEqual(one.badge, .mentions(2))
    }

    /// A computer that never carried pins keeps the person's own order,
    /// and a finger moves its tasks.
    func testAServerWithoutPinsKeepsThePersonsOrder() throws {
        let text = Self.fixture.replacingOccurrences(of: #""taskPins":"#, with: #""taskPinsGone":"#)
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(text.utf8))
        XCTAssertFalse(desktop.recentTasks)
        let rows = SidebarRows.make(desktop, settings: [:])
        XCTAssertEqual(rows.filter { $0.targetKind == "task" }.map(\.label), ["One", "Two"])
        XCTAssertEqual(SidebarReorder.moveKind(try XCTUnwrap(rows.first { $0.targetId == "t1" })), "task")
    }
}
