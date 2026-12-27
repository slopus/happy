import Foundation
@testable import HappyLayout
import XCTest

final class ScreenStripTests: XCTestCase {
    /// An iPhone Duo's vertical bar takes a side from the transcript; a
    /// table too wide for it still goes from screen edge to screen edge.
    func testAWideTableRunsThroughTheSidesToTheScreensEdges() throws {
        let screen = CGSize(width: 480, height: 700)
        let safe = LayoutInsets(top: 60, right: 86)
        let list = ChatScreenLayout.transcript(size: screen, safeArea: safe)
        XCTAssertEqual(list, CGRect(x: 0, y: 0, width: 394, height: 700))
        let cell = Measurable.fixed(width: 40, height: 24)
        let card = MarkdownLayout.tableCard(.init(columnWidths: [83, 360], rows: [[cell, cell]]), left: 20, y: 10, width: list.width, far: 12)
        let strip = ScreenStrip(frame: card.frame, rowWidth: list.width, sides: LayoutInsets(left: list.minX, right: screen.width - list.maxX))
        XCTAssertEqual(list.minX + strip.frame.minX, 0)
        XCTAssertEqual(list.minX + strip.frame.maxX, screen.width)
        XCTAssertEqual(strip.frame.minY, card.frame.minY)
        XCTAssertEqual(strip.frame.height, card.frame.height)
        // Scrolled to its end, the card stops 12 short of the bar.
        let offsets = strip.offsets(contentWidth: card.contentSize.width)
        XCTAssertEqual(offsets.lowerBound, 0)
        XCTAssertEqual((card.card?.maxX ?? 0) - offsets.upperBound, list.width - 12)
    }

    /// With room at both sides (a phone held sideways), it rests where its
    /// row put it and passes under both.
    func testItRestsWhereTheRowPutItAndPassesBothSides() {
        let strip = ScreenStrip(frame: CGRect(x: 0, y: 5, width: 700, height: 80), rowWidth: 700, sides: LayoutInsets(left: 59, right: 40))
        XCTAssertEqual(strip.frame, CGRect(x: -59, y: 5, width: 799, height: 80))
        XCTAssertEqual(strip.insets, LayoutInsets(left: 59, right: 40))
        XCTAssertEqual(strip.offsets(contentWidth: 1000), -59...241)
        XCTAssertEqual(strip.offsets(contentWidth: 700), -59...(-59))
    }

    /// A strip in a bubble (code), and any with no sides, stays as it is.
    func testANarrowerStripStaysInItsRow() {
        let code = CGRect(x: 31, y: 0, width: 300, height: 80)
        let strip = ScreenStrip(frame: code, rowWidth: 394, sides: LayoutInsets(right: 86))
        XCTAssertEqual(strip.frame, code)
        XCTAssertEqual(strip.insets, .zero)
        let row = CGRect(x: 0, y: 0, width: 394, height: 80)
        XCTAssertEqual(ScreenStrip(frame: row, rowWidth: 394, sides: .zero).frame, row)
    }
}
