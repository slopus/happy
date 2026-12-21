import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Two items split into one row: the whole row in two equal halves, each a
/// mark and a name, a hairline between them.
final class SidebarSplitLayoutTests: XCTestCase {
    private let row = CGRect(x: 16, y: 100, width: 358, height: 48)

    func testTheHalvesShareTheWholeRow() {
        let halves = SidebarSplitLayout.halves(in: row)
        XCTAssertEqual(halves, [CGRect(x: 16, y: 100, width: 179, height: 48), CGRect(x: 195, y: 100, width: 179, height: 48)])
        XCTAssertEqual(SidebarSplitLayout.divider(in: row), CGRect(x: 195, y: 112, width: 1.0 / 3, height: 24))
        XCTAssertEqual(SidebarSplitLayout.index(at: CGPoint(x: 194, y: 120), in: row), 0)
        XCTAssertEqual(SidebarSplitLayout.index(at: CGPoint(x: 196, y: 120), in: row), 1)
    }

    func testEachHalfIsAMarkANameAndABadge() {
        let halves = SidebarSplitLayout.halves(in: row)
        for (index, half) in halves.enumerated() {
            let leading = index == 0
            let mark = SidebarSplitLayout.mark(in: half, leading: leading)
            XCTAssertEqual(mark.minX - half.minX, leading ? GroupedSidebarMetrics.markInset : SidebarSplitLayout.inset)
            XCTAssertEqual(mark.midY, row.midY)
            let badge = SidebarSplitLayout.badge(in: half, leading: leading)
            XCTAssertEqual(half.maxX - badge.maxX, leading ? SidebarSplitLayout.inset : GroupedSidebarMetrics.markInset)
            let name = SidebarSplitLayout.name(in: half, leading: leading, hasBadge: true)
            XCTAssertEqual(name.minX, mark.maxX + SidebarSplitLayout.nameGap)
            XCTAssertEqual(name.maxX, badge.minX - Metrics.statusGap, accuracy: 0.0001)
            XCTAssertEqual(SidebarSplitLayout.name(in: half, leading: leading, hasBadge: false).maxX, badge.maxX, accuracy: 0.0001)
        }
    }
}
