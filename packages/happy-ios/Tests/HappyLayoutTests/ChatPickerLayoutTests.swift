import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class ChatPickerLayoutTests: XCTestCase {
    func testARowIsItsMarkNameTimeAndLine() {
        let row = ChatPickerLayout(width: 358, titleHeight: 21, lineHeight: 17, time: CGSize(width: 50, height: 16), hasLine: true)
        let x = GroupedSidebarMetrics.markInset + Metrics.mark + Metrics.markGap, room = 358 - GroupedSidebarMetrics.markInset - x
        XCTAssertEqual(row.height, 64)
        XCTAssertEqual(row.mark, CGRect(x: 16, y: (64 - Metrics.mark) / 2, width: Metrics.mark, height: Metrics.mark))
        XCTAssertEqual(row.title, CGRect(x: x, y: 12, width: room - 58, height: 21))
        XCTAssertEqual(row.time, CGRect(x: 292, y: 14, width: 50, height: 16))
        XCTAssertEqual(row.line, CGRect(x: x, y: 35, width: room, height: 17))
    }

    func testAnUnknownLineLeavesTheNameInTheMiddleOfAsTallARow() {
        let row = ChatPickerLayout(width: 358, titleHeight: 21, lineHeight: 17, hasLine: false)
        XCTAssertEqual(row.height, 64)
        XCTAssertNil(row.line)
        XCTAssertNil(row.time)
        XCTAssertEqual(row.title.minY, 21)
        XCTAssertEqual(row.title.maxX, 342)
    }

    func testLargeTextGrowsTheRowAndTheTimeLeavesTheNameRoom() {
        let row = ChatPickerLayout(width: 358, titleHeight: 60, lineHeight: 50, time: CGSize(width: 400, height: 46), hasLine: true)
        XCTAssertEqual(row.height, 132)
        XCTAssertGreaterThan(row.title.width, row.time!.width)
        XCTAssertEqual(row.time!.maxX, 342)
        XCTAssertLessThanOrEqual(row.line!.maxY, row.height)
    }
}
