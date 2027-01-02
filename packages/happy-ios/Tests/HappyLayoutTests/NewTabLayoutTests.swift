import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// The New Tab page's rows, and the pickers' it opens.
final class NewTabLayoutTests: XCTestCase {
    private typealias M = NewTabLayout.Metrics

    func testTwelveRowsFromTheTop() {
        let layout = NewTabLayout(width: 402, count: 12)
        XCTAssertEqual(layout.rows.count, 12)
        XCTAssertEqual(layout.rows[0], CGRect(x: 0, y: 4, width: 402, height: 56))
        XCTAssertEqual(layout.rows[1], CGRect(x: 0, y: 60, width: 402, height: 56))
        XCTAssertEqual(layout.rows[11], CGRect(x: 0, y: 620, width: 402, height: 56))
        XCTAssertEqual(layout.contentHeight, 684)
        for (above, below) in zip(layout.rows, layout.rows.dropFirst()) { XCTAssertEqual(above.maxY, below.minY) }
    }

    /// As wide as a phone, clear of the safe area's sides; in the middle of
    /// a wide window, no wider than its most.
    func testTheRowsColumn() {
        for width in [CGFloat(320), 375, 507] {
            XCTAssertEqual(NewTabLayout.column(width: width), CGRect(x: 0, y: 0, width: width, height: 0))
        }
        XCTAssertEqual(NewTabLayout.column(width: 1000), CGRect(x: 220, y: 0, width: 560, height: 0))
        let sides = LayoutInsets(top: 0, left: 59, bottom: 21, right: 59)
        XCTAssertEqual(NewTabLayout.column(width: 600, sides: sides), CGRect(x: 59, y: 0, width: 482, height: 0))
        XCTAssertEqual(NewTabLayout(width: 1000, count: 1).rows, [CGRect(x: 220, y: 4, width: 560, height: 56)])
        XCTAssertEqual(NewTabLayout(width: 600, sides: sides, count: 1).rows, [CGRect(x: 59, y: 4, width: 482, height: 56)])
    }

    func testARowsParts() {
        let row = NewTabLayout.row(size: CGSize(width: 402, height: 56), name: 19.2, detail: 15.6, pixel: 0.5)
        XCTAssertEqual(row.icon, CGRect(x: 16, y: 13, width: 30, height: 30))
        XCTAssertEqual(row.glyph, CGRect(x: 21, y: 18, width: 20, height: 20))
        XCTAssertEqual(row.name, CGRect(x: 60, y: 9, width: 294, height: 20))
        XCTAssertEqual(row.detail, CGRect(x: 60, y: 30, width: 294, height: 16))
        XCTAssertEqual(row.accessory, CGRect(x: 366, y: 18, width: 20, height: 20))
        XCTAssertEqual(row.separator, CGRect(x: 60, y: 55.5, width: 326, height: 0.5))
    }

    /// A picker's row has a name alone, in its middle.
    func testANameAloneIsInTheMiddle() {
        let row = NewTabLayout.row(size: CGSize(width: 402, height: 56), name: 19.2, pixel: 0.5)
        XCTAssertEqual(row.name, CGRect(x: 60, y: 18, width: 294, height: 20))
        XCTAssertEqual(NewTabLayout.section(size: CGSize(width: 402, height: 32), line: 15.6), CGRect(x: 16, y: 8, width: 370, height: 16))
    }

    /// At least 56, and as high as larger words need.
    func testRowsGrowWithTheirWords() {
        XCTAssertEqual(NewTabLayout.rowHeight(name: 19.2, detail: 15.6), 56)
        XCTAssertEqual(NewTabLayout.rowHeight(name: 34.3, detail: 27.9), 80)
        XCTAssertEqual(NewTabLayout.sectionHeight(line: 15.6), 32)
        XCTAssertEqual(NewTabLayout.sectionHeight(line: 27.9), 44)
        let tall = NewTabLayout(width: 402, rowHeight: 80, count: 12)
        XCTAssertEqual(tall.rows[2], CGRect(x: 0, y: 164, width: 402, height: 80))
        XCTAssertEqual(tall.contentHeight, 972)
        let row = NewTabLayout.row(size: CGSize(width: 402, height: 80), name: 34.3, detail: 27.9, pixel: 0.5)
        XCTAssertEqual(row.name.minY, 8)
        XCTAssertEqual(row.detail.maxY, 72)
    }

    /// The page's rows have no chevron: their words run to the row's side.
    func testWithoutAChevronTheWordsHaveItsRoom() {
        let size = CGSize(width: 402, height: 56)
        let with = NewTabLayout.row(size: size, name: 20, detail: 16, pixel: 0.5)
        let without = NewTabLayout.row(size: size, name: 20, detail: 16, hasAccessory: false, pixel: 0.5)
        XCTAssertEqual(with.name.maxX, 354)
        XCTAssertEqual(without.name.maxX, 386)
        XCTAssertEqual(without.detail.maxX, 386)
        XCTAssertEqual(without.icon, with.icon)
        XCTAssertEqual(without.name.minX, with.name.minX)
    }

    /// A count's room is at the row's end, and the words stop short of it
    /// whether there is a count or not.
    func testACountHasItsOwnRoomAtTheEnd() {
        let size = CGSize(width: 560, height: 56)
        let row = NewTabLayout.row(size: size, name: 20, detail: 16, hasAccessory: false, countWidth: 30, pixel: 0.5)
        XCTAssertEqual(row.count, CGRect(x: 514, y: 0, width: 30, height: 56))
        XCTAssertEqual(row.name.maxX, 502)
        XCTAssertEqual(row.detail.maxX, 502)
        let plain = NewTabLayout.row(size: size, name: 20, detail: 16, hasAccessory: false, pixel: 0.5)
        XCTAssertEqual(row.name.origin, plain.name.origin)
        XCTAssertEqual(row.detail.origin, plain.detail.origin)
        XCTAssertEqual(plain.count.width, 0)
    }
}
