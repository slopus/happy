import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Sessions' folder headings (a project, a worktree) in the grouped list:
/// rows like the others, shorter, with a smaller mark centred in the
/// marks' column and the title where titles start.
final class SessionsHeadingLayoutTests: XCTestCase {
    private func grouped(_ rows: [SidebarLayout.Row]) -> SidebarLayout.Result {
        SidebarLayout.layout(rows, width: 390, top: GroupedSidebarMetrics.contentTop, bottom: GroupedSidebarMetrics.contentBottom, scale: 3, style: .grouped)
    }

    func testTheMeasures() {
        typealias G = GroupedSidebarMetrics
        XCTAssertEqual([G.folderHeadingHeight, G.folderHeadingMark, G.folderHeadingSize, G.folderHeadingGlyph, G.folderHeadingTileRadius, G.folderHeadingCorner], [40, 20, 13, 12, 6, 20])
    }

    /// A project's heading, a worktree's under it (no mark), a conversation
    /// under that: exact frames, one card.
    func testHeadingsOverTheirConversations() throws {
        let result = grouped([
            .init(kind: .row, heading: true),
            .init(kind: .row, depth: 1, hasMark: false, heading: true),
            .init(kind: .row, depth: 2, hasMark: false),
        ])
        let project = result.frames[0], worktree = result.frames[1], chat = result.frames[2]
        XCTAssertEqual(project.box, CGRect(x: 16, y: 8, width: 358, height: 40))
        XCTAssertEqual(project.mark, CGRect(x: 37, y: 18, width: 20, height: 20))
        XCTAssertEqual(project.label.minX, 74)
        XCTAssertEqual(project.label.minY, 8)
        XCTAssertEqual(project.label.height, 40)
        XCTAssertEqual(worktree.box, CGRect(x: 16, y: 48, width: 358, height: 40))
        XCTAssertNil(worktree.mark)
        XCTAssertEqual(worktree.label.minX, 74)
        XCTAssertEqual(chat.box, CGRect(x: 16, y: 88, width: 358, height: 48))
        XCTAssertEqual(chat.label.minX, 116)
        XCTAssertEqual(result.groups.map(\.frame), [CGRect(x: 16, y: 8, width: 358, height: 128)])
        XCTAssertEqual(result.contentHeight, 160)
        XCTAssertEqual(project.cell?.separator?.minX, 74, "the hairline starts where the title does")
    }

    /// A heading's mark and title line up with a row's: the same mark
    /// centre, the same title start, only smaller and shorter.
    func testAHeadingLinesUpWithARow() throws {
        let result = grouped([.init(kind: .row, heading: true), .init(kind: .row)])
        let heading = result.frames[0], row = result.frames[1]
        let small = try XCTUnwrap(heading.mark), large = try XCTUnwrap(row.mark)
        XCTAssertEqual(small.midX, large.midX)
        XCTAssertEqual(small.midY, heading.box.midY)
        XCTAssertEqual(heading.label.minX, row.label.minX)
        XCTAssertEqual(heading.label.maxX, row.label.maxX)
        XCTAssertLessThan(heading.box.height, row.box.height)
        XCTAssertEqual(row.mark, CGRect(x: 32, y: 57, width: 30, height: 30), "a row's frames are as they were")
    }
}
