import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// Documents and todo lists in the sidebar: their tasks' own rows, with a
/// small mark of what they are.
final class ServerDocumentSidebarTests: XCTestCase {
    private func desktop(_ tasks: String...) throws -> DesktopSnapshot {
        let list = tasks.enumerated().map { #"{"id":"t\#($0)","status":"active",\#($1)}"# }.joined(separator: ",")
        let memberships = tasks.indices.map { #"{"taskId":"t\#($0)","orderKey":"a\#($0)"}"# }.joined(separator: ",")
        return try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c1","projects":[],"workspaces":[],"bots":[],"tasks":[\#(list)],"taskMemberships":[\#(memberships)]}"#.utf8))
    }

    private static let plan = #""name":"Launch plan","about":{"kind":"document","id":"doc1","format":1},"agent":{"id":"doc1","status":"working"}"#
    private static let list = #""draft":true,"private":true,"about":{"kind":"todo_list","id":"list1","format":1},"agent":{"id":"list1","status":"idle"}"#

    func testEachIsItsTasksRowWithItsMark() throws {
        let rows = SidebarRows.make(try desktop(Self.plan, Self.list), settings: [:], shown: Set(ServerDocument.Kind.allCases))
        let plan = try XCTUnwrap(rows.first { $0.agentId == "doc1" }), list = try XCTUnwrap(rows.first { $0.agentId == "list1" })
        XCTAssertEqual(plan.about, .init(.document, "doc1"))
        XCTAssertEqual(plan.targetKind, "task")
        XCTAssertEqual(plan.targetId, "t0")
        XCTAssertEqual(plan.mark, .glyph(ServerDocument.Kind.document.glyph))
        XCTAssertEqual(list.label, ServerDocument.Kind.todoList.untitled)
        XCTAssertTrue(list.isPlaceholder && list.isDraft && list.isPrivate)
        XCTAssertEqual(list.mark, .glyph(ServerDocument.Kind.todoList.glyph))
    }

    /// All but the mark, the placeholder and what it opens is the plain task's.
    func testOnlyItsMarkTellsItFromThePlainTask() throws {
        let desktop = try desktop(Self.plan)
        let off = SidebarRows.make(desktop, settings: [:]), on = SidebarRows.make(desktop, settings: [:], shown: Set(ServerDocument.Kind.allCases))
        XCTAssertNil(off.first { $0.agentId == "doc1" }?.about)
        let same = on.map { row in
            var row = row
            guard let plain = off.first(where: { $0.id == row.id }) else { return row }
            (row.about, row.mark) = (nil, plain.mark)
            return row
        }
        XCTAssertEqual(same, off)
    }

    func testAPictureOfItsOwnStands() throws {
        let rows = SidebarRows.make(try desktop(Self.plan + #","avatar":{"kind":"emoji","emoji":"🚀"}"#), settings: [:], shown: Set(ServerDocument.Kind.allCases))
        let plan = try XCTUnwrap(rows.first { $0.agentId == "doc1" })
        XCTAssertNotEqual(plan.mark, .glyph("doc"))
        XCTAssertNotNil(plan.about)
    }

    /// Its content belongs to the task's own agent, never another's.
    func testAnAboutNamingAnotherAgentIsNoContent() throws {
        let rows = SidebarRows.make(try desktop(#""name":"Odd","about":{"kind":"document","id":"other","format":1},"agent":{"id":"doc1","status":"idle"}"#), settings: [:], shown: Set(ServerDocument.Kind.allCases))
        XCTAssertNil(try XCTUnwrap(rows.first { $0.agentId == "doc1" }).about)
    }

    func testARenameOnItsWayIsNoPlaceholder() throws {
        let rows = SidebarRows.make(try desktop(Self.list), settings: [:], shown: Set(ServerDocument.Kind.allCases))
        let renamed = IntentOverlay([Intent(id: "i", kind: .rename, target: "t0", value: .object(["title": .string("Groceries"), "kind": .string("task")]), createdAt: 1)]).apply(rows)
        let row = try XCTUnwrap(renamed.first { $0.agentId == "list1" })
        XCTAssertEqual(row.label, "Groceries")
        XCTAssertFalse(row.isPlaceholder)
    }
}
