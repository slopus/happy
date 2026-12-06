import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// A pin group's heading wears its icon before its title, and the icon
/// picker's grid.
final class PinGroupLayoutTests: XCTestCase {
    func testAGroupHeadingsIconStandsBeforeItsTitle() {
        let rows: [SidebarLayout.Row] = [.init(kind: .section, hasMark: true), .init(kind: .row), .init(kind: .section, hasMark: false), .init(kind: .row)]
        let frames = SidebarLayout.layout(rows, width: 390, top: 8, bottom: 24, scale: 3, style: .grouped).frames
        // The heading's title line: 36 tall, its 18 line 7 above the card.
        XCTAssertEqual(frames[0].box, CGRect(x: 16, y: 8, width: 358, height: 36))
        XCTAssertEqual(frames[0].mark, CGRect(x: 32, y: 19, width: 18, height: 18))
        XCTAssertEqual(frames[0].label, CGRect(x: 56, y: 19, width: frames[0].chevron!.minX - SidebarLayout.sectionFoldGap - 56, height: 18))
        // Without an icon, the title starts where the icon would.
        XCTAssertNil(frames[2].mark)
        XCTAssertEqual(frames[2].label.minX, 32)
        // The fold is the same either way.
        XCTAssertEqual(frames[0].chevron!.minX, frames[2].chevron!.minX)
    }

    func testTheIconGridCentresAsManyColumnsAsFit() {
        let grid = PinIconGridLayout.layout(count: 13, width: 390, top: 100)
        // (390 − 32 + 12) / 64 = 5.78: five columns, 308 wide, 41 in.
        XCTAssertEqual(grid.columns, 5)
        XCTAssertEqual(grid.tiles[0], CGRect(x: 41, y: 116, width: 52, height: 52))
        XCTAssertEqual(grid.tiles[4], CGRect(x: 297, y: 116, width: 52, height: 52))
        XCTAssertEqual(grid.tiles[5], CGRect(x: 41, y: 180, width: 52, height: 52))
        XCTAssertEqual(grid.tiles[12], CGRect(x: 169, y: 244, width: 52, height: 52))
        XCTAssertEqual(grid.contentHeight, 296 + 24)
    }

    func testANarrowScreenStillHasAColumn() {
        let grid = PinIconGridLayout.layout(count: 2, width: 40)
        XCTAssertEqual(grid.columns, 1)
        XCTAssertEqual(grid.tiles.map(\.minY), [16, 80])
        XCTAssertEqual(PinIconGridLayout.layout(count: 0, width: 390).contentHeight, 40)
    }
}
