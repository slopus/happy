import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A Surface kept for an artifact, bot or task (desktop's reference
/// Surfaces; Kirill's "Pluggable compute" in the drawer): its row opens
/// what it points at, a document by its artifact ID or the bot's or task's
/// conversation, never the Surface's own chat. One that would open nothing
/// on the phone (a target the reader can't see, a kind the phone has no
/// screen for) isn't listed.
final class SurfaceReferenceRowsTests: XCTestCase {
    static let fixture = #"""
    {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],"projects":[],"workspaces":[],
     "bots":[{"id":"helper","name":"Helper","kind":"personal","status":"active","agent":{"id":"helper-a","workspaceId":"w1","status":"idle"}}],
     "tasks":[{"id":"t1","name":"Ship","status":"active","agent":{"id":"t1-a","workspaceId":"w2","status":"idle"}}],
     "taskMemberships":[{"taskId":"t1"}],
     "surfaces":[
       {"id":"pluggable","name":"Pluggable compute","type":"artifact","chatAgentId":"surface-chat","members":[{"userId":"me","orderKey":"a"}],
        "target":{"type":"artifact","state":"available","artifactId":"doc1","name":"Pluggable compute","hasImage":false,"version":"01"}},
       {"id":"gone","name":"Gone","type":"artifact","members":[{"userId":"me","orderKey":"b"}],"target":{"type":"artifact","state":"unavailable"}},
       {"id":"kept-bot","name":"Helper","type":"bot","members":[{"userId":"me","orderKey":"c"}],"target":{"type":"bot","state":"available","botId":"helper"}},
       {"id":"kept-task","name":"Ship","type":"task","members":[{"userId":"me","orderKey":"d"}],"target":{"type":"task","state":"available","taskId":"t1"}},
       {"id":"lost-task","name":"Elsewhere","type":"task","members":[{"userId":"me","orderKey":"e"}],"target":{"type":"task","state":"available","taskId":"t9"}},
       {"id":"odd","name":"Board","type":"whiteboard","members":[{"userId":"me","orderKey":"f"}]},
       {"id":"bad","name":"Bad target","type":"artifact","members":[{"userId":"me","orderKey":"g"}],"target":"nope"}]}
    """#

    private func rows() throws -> [Row] {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
        return SidebarRows.make(desktop, settings: [:]).filter { $0.targetKind == "surface" }
    }

    func testOnlyWhatOpensIsListed() throws {
        XCTAssertEqual(try rows().map(\.id), ["surface:pluggable", "surface:kept-bot", "surface:kept-task"])
    }

    func testAnArtifactsSurfaceOpensItsArtifactNotItsChat() throws {
        let row = try XCTUnwrap(try rows().first { $0.id == "surface:pluggable" })
        XCTAssertEqual(row.artifactId, "doc1")
        XCTAssertNil(row.agentId, "the Surface's own chat isn't what it opens")
        XCTAssertEqual(row.mark, .glyph("doc"))
        XCTAssertTrue(SurfaceKinds.opensScreen(row))
    }

    func testABotsOrTasksSurfaceOpensItsConversation() throws {
        let rows = try rows()
        XCTAssertEqual(rows.first { $0.id == "surface:kept-bot" }?.agentId, "helper-a")
        XCTAssertEqual(rows.first { $0.id == "surface:kept-task" }?.agentId, "t1-a")
        XCTAssertFalse(rows.contains { SurfaceKinds.opensScreen($0) && $0.id != "surface:pluggable" })
    }

    func testTheDrawerListsTheDocumentUnderItsDivider() throws {
        let items = Drawer.items(try rows(), home: Drawer.homeRow(label: "Home"))
        XCTAssertEqual(items.map(\.id), ["drawer:home", "drawer:surfaces", "surface:pluggable", "surface:kept-bot", "surface:kept-task"])
    }
}
