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
        let page = StatusEditorLayout(size: CGSize(width: 402, height: 874), safeArea: LayoutInsets(top: 116, bottom: 34), clears: true)
        XCTAssertEqual(page.card, CGRect(x: 16, y: 132, width: 370, height: 52))
        XCTAssertEqual(page.emoji, CGRect(x: 22, y: 136, width: 44, height: 44))
        XCTAssertEqual(page.field.minX, 72)
        XCTAssertEqual(page.field.minY, 132)
        XCTAssertEqual(page.field.maxX, page.card.maxX - SettingsLayout.Metrics.trailing)
        XCTAssertEqual(page.clear?.frame, CGRect(x: 16, y: 208, width: 370, height: 52))
        XCTAssertEqual(page.grid, CGRect(x: 0, y: 272, width: 402, height: 602))
    }

    /// Every piece stands in what the system's controls at a side leave,
    /// and the emoji have fewer columns there: an iPhone Duo's outer
    /// display, 466 wide, whose clock and Back take 86 at one side.
    func testTheStatusPageBesideTheSystemsControls() {
        func page(left: CGFloat = 0, right: CGFloat = 0) -> StatusEditorLayout {
            StatusEditorLayout(size: CGSize(width: 466, height: 678), safeArea: LayoutInsets(top: 82, left: left, bottom: 34, right: right), clears: true)
        }
        func columns(_ page: StatusEditorLayout) -> Int {
            let grid = StickerGridLayout(width: page.grid.width, counts: [40], style: .emoji)
            let first = grid.cell(0, in: 0)
            for index in 0..<40 { XCTAssertLessThanOrEqual(grid.cell(index, in: 0).maxX, page.grid.width) }
            return (0..<40).filter { grid.cell($0, in: 0).minY == first.minY }.count
        }
        let none = page(), right = page(right: 86), left = page(left: 86), both = page(left: 62, right: 86)
        XCTAssertEqual([none, right, left, both].map(\.card), [
            CGRect(x: 16, y: 98, width: 434, height: 52), CGRect(x: 16, y: 98, width: 348, height: 52),
            CGRect(x: 102, y: 98, width: 348, height: 52), CGRect(x: 78, y: 98, width: 286, height: 52),
        ])
        XCTAssertEqual([none, right, left, both].map(\.grid), [
            CGRect(x: 0, y: 238, width: 466, height: 440), CGRect(x: 0, y: 238, width: 380, height: 440),
            CGRect(x: 86, y: 238, width: 380, height: 440), CGRect(x: 62, y: 238, width: 318, height: 440),
        ])
        for page in [none, right, left, both] {
            XCTAssertEqual(page.clear?.frame.minX, page.card.minX)
            XCTAssertEqual(page.clear?.frame.width, page.card.width)
            XCTAssertEqual(page.emoji.minX, page.card.minX + 6)
            XCTAssertEqual(page.field.maxX, page.card.maxX - SettingsLayout.Metrics.trailing)
        }
        XCTAssertLessThan(columns(right), columns(none))
        XCTAssertEqual(columns(left), columns(right))
        XCTAssertLessThan(columns(both), columns(right))
    }

    /// With no status there is nothing to clear, and the emoji come up.
    func testWithNothingToClear() {
        let page = StatusEditorLayout(size: CGSize(width: 1024, height: 768), safeArea: LayoutInsets(top: 74), maxWidth: 800, clears: false)
        XCTAssertNil(page.clear)
        XCTAssertEqual(page.card, CGRect(x: 128, y: 90, width: 768, height: 52))
        XCTAssertEqual(page.grid, CGRect(x: 112, y: 154, width: 800, height: 614))
    }
}
