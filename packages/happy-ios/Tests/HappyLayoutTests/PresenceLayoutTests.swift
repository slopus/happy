import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for a person's presence and status on their profile, and
/// for the page they write their status on, on a 402-wide phone.
final class PresenceLayoutTests: XCTestCase {
    /// Each line 4 under the one before, the row's width, and what follows
    /// measured from the last.
    func testAProfilesLinesStandUnderItsSubtitle() {
        let head = ProfileHeaderLayout(width: 402, nameHeight: 34, nameWidth: 200, subtitleHeight: 22, lineHeights: [18, 36])
        XCTAssertEqual(head.subtitle, CGRect(x: 24, y: 150, width: 354, height: 22))
        XCTAssertEqual(head.lines, [CGRect(x: 24, y: 176, width: 354, height: 18), CGRect(x: 24, y: 198, width: 354, height: 36)])
        XCTAssertEqual(head.bottom, 234)
        XCTAssertEqual(ProfileHeaderLayout.lineWidth(402), 354)
        let detail = SessionDetailLayout(width: 402, nameHeight: 34, nameWidth: 200, subtitleHeight: 22, lineHeights: [18], tiles: 2, family: nil, running: 0, completed: 0, open: false)
        XCTAssertEqual(detail.tiles.first?.frame.minY, 218)
    }

    /// Three tiles, without "Last active": the third takes its row.
    func testThreeTilesLeaveNoGap() {
        let detail = SessionDetailLayout(width: 402, nameHeight: 34, nameWidth: 200, subtitleHeight: 22, tiles: 3, family: nil, running: 0, completed: 0, open: false)
        XCTAssertEqual(detail.tiles.map(\.frame), [CGRect(x: 16, y: 196, width: 180, height: 80), CGRect(x: 206, y: 196, width: 180, height: 80), CGRect(x: 16, y: 286, width: 370, height: 80)])
    }

    func testTheStatusPage() {
        let page = StatusEditorLayout(size: CGSize(width: 402, height: 874), width: 402, barFoot: 116, clears: true)
        XCTAssertEqual(page.card, CGRect(x: 16, y: 132, width: 370, height: 52))
        XCTAssertEqual(page.emoji, CGRect(x: 22, y: 136, width: 44, height: 44))
        XCTAssertEqual(page.field.minX, 72)
        XCTAssertEqual(page.field.minY, 132)
        XCTAssertEqual(page.field.maxX, page.card.maxX - SettingsLayout.Metrics.trailing)
        XCTAssertEqual(page.clear?.frame, CGRect(x: 16, y: 208, width: 370, height: 52))
        XCTAssertEqual(page.grid, CGRect(x: 0, y: 272, width: 402, height: 602))
    }

    /// With no status there is nothing to clear, and the emoji come up.
    func testWithNothingToClear() {
        let page = StatusEditorLayout(size: CGSize(width: 1024, height: 768), x: 112, width: 800, barFoot: 74, clears: false)
        XCTAssertNil(page.clear)
        XCTAssertEqual(page.card, CGRect(x: 128, y: 90, width: 768, height: 52))
        XCTAssertEqual(page.grid, CGRect(x: 112, y: 154, width: 800, height: 614))
    }
}
