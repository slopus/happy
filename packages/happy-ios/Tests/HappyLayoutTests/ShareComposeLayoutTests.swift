import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class ShareComposeLayoutTests: XCTestCase {
    private let side = GroupedSidebarMetrics.side

    func testAttachmentsNotesAndWordsInOneColumn() {
        let layout = ShareComposeLayout(width: 390, visible: 600, tiles: [.picture, .file], notes: [16, 32], field: 24)
        let inner = 390 - 2 * side
        XCTAssertEqual(layout.strip, CGRect(x: 0, y: 12, width: 390, height: 104))
        XCTAssertEqual(layout.tiles, [CGRect(x: side, y: 0, width: 104, height: 104), CGRect(x: side + 112, y: 0, width: 168, height: 104)])
        XCTAssertEqual(layout.stripWidth, side + 112 + 168 + side)
        XCTAssertEqual(layout.notes, [CGRect(x: side, y: 128, width: inner, height: 16), CGRect(x: side, y: 150, width: inner, height: 32)])
        // The card fills what is left.
        XCTAssertEqual(layout.card, CGRect(x: side, y: 194, width: inner, height: 600 - 194 - 12))
        XCTAssertEqual(layout.field, CGRect(x: 12, y: 12, width: inner - 24, height: 394 - 24))
        XCTAssertEqual(layout.height, 600)
        XCTAssertNil(layout.bar)
        XCTAssertNil(layout.failure)
    }

    func testWordsAloneFillTheSheet() {
        let layout = ShareComposeLayout(width: 390, visible: 400, tiles: [], field: 24)
        XCTAssertNil(layout.strip)
        XCTAssertEqual(layout.card.minY, 12)
        XCTAssertEqual(layout.height, 400)
    }

    func testSendingAndAFailurePushTheWordsDown() {
        let sending = ShareComposeLayout(width: 390, visible: 400, tiles: [.picture], sending: true, field: 24)
        XCTAssertEqual(sending.bar, CGRect(x: side, y: 128, width: 390 - 2 * side, height: 4))
        XCTAssertEqual(sending.card.minY, 144)
        let failed = ShareComposeLayout(width: 390, visible: 400, tiles: [.picture], failure: 32, retry: CGSize(width: 100, height: 30), field: 24)
        XCTAssertEqual(failed.failure, CGRect(x: side, y: 128, width: 390 - 2 * side, height: 32))
        XCTAssertEqual(failed.retry, CGRect(x: side, y: 166, width: 100, height: 44))
        XCTAssertEqual(failed.card.minY, 222)
    }

    /// Over the keyboard, or with a long text, it is taller than the sheet and scrolls.
    func testTallWordsScroll() {
        let long = ShareComposeLayout(width: 390, visible: 200, tiles: [.picture], field: 900)
        XCTAssertEqual(long.card.height, 924)
        XCTAssertEqual(long.height, 128 + 924 + 12)
        let small = ShareComposeLayout(width: 390, visible: 150, tiles: [.picture], field: 24)
        XCTAssertEqual(small.card.height, 120)
    }

    func testAFilesTileAndItsCross() {
        let tile = ShareComposeLayout.FileTile(nameHeight: 32, sizeHeight: 15)
        XCTAssertEqual(tile.icon, CGRect(x: 12, y: 12, width: 28, height: 28))
        XCTAssertEqual(tile.size, CGRect(x: 12, y: 77, width: 144, height: 15))
        XCTAssertEqual(tile.name, CGRect(x: 12, y: 45, width: 144, height: 32))
        // Large text is cut, never over the icon.
        XCTAssertEqual(ShareComposeLayout.FileTile(nameHeight: 90, sizeHeight: 30).name, CGRect(x: 12, y: 44, width: 144, height: 18))
        let cross = ShareComposeLayout.cross(in: CGSize(width: 104, height: 104))
        XCTAssertEqual(cross.circle, CGRect(x: 76, y: 6, width: 22, height: 22))
        XCTAssertEqual(cross.hit, CGRect(x: 60, y: 0, width: 44, height: 44))
    }

    func testANoticeStandsALittleOverTheMiddle() {
        let notice = ShareComposeLayout.Notice(size: CGSize(width: 390, height: 600), title: 24, body: 40, button: CGSize(width: 90, height: 34))
        // 24 + 8 + 40 + 20 + 44 = 136, at 40% of what is left.
        XCTAssertEqual(notice.title, CGRect(x: 35, y: 185, width: 320, height: 24))
        XCTAssertEqual(notice.body, CGRect(x: 35, y: 217, width: 320, height: 40))
        XCTAssertEqual(notice.button, CGRect(x: 125, y: 277, width: 140, height: 44))
        XCTAssertEqual(notice.height, 600)
        // Taller than the sheet, it begins at the top and scrolls.
        let tall = ShareComposeLayout.Notice(size: CGSize(width: 390, height: 300), title: 100, body: 400, button: nil)
        XCTAssertEqual(tall.title.minY, 24)
        XCTAssertEqual(tall.height, 24 + 508 + 24)
    }
}
