import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Sessions' cards (`Drawer.sessions`): a group's first conversation wears
/// a mark, the rest none a level in, so every title in the card starts in
/// one column and every row is a row's height.
final class SessionsCardLayoutTests: XCTestCase {
    func testTitlesLineUpWithTheMarkedRow() throws {
        let result = SidebarLayout.layout([
            .init(kind: .row),
            .init(kind: .row, depth: 1, hasMark: false),
            .init(kind: .row),
            .init(kind: .separator),
            .init(kind: .row),
        ], width: 390, top: GroupedSidebarMetrics.contentTop, bottom: GroupedSidebarMetrics.contentBottom, scale: 3, style: .grouped)
        let frames = result.frames
        XCTAssertEqual(frames[0].box, CGRect(x: 16, y: 8, width: 358, height: 48))
        XCTAssertEqual(frames[0].mark, CGRect(x: 32, y: 17, width: 30, height: 30))
        XCTAssertNil(frames[1].mark)
        XCTAssertEqual(frames[1].box, CGRect(x: 16, y: 56, width: 358, height: 48))
        XCTAssertEqual([frames[0], frames[1], frames[2], frames[4]].map(\.label.minX), [74, 74, 74, 74])
        XCTAssertEqual(frames[0].cell?.separator?.minX, 74, "the hairline starts at the titles")
        XCTAssertEqual(result.groups.map(\.frame), [
            CGRect(x: 16, y: 8, width: 358, height: 144),
            CGRect(x: 16, y: 176, width: 358, height: 48),
        ])
    }
}
