import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import XCTest
@testable import HappyLayout

final class ReactionStripLayoutTests: XCTestCase {
    private typealias M = ReactionStripLayout.Metrics

    func testNoReactionsTakeNoRoom() {
        let strip = ReactionStripLayout(labels: [], edge: 16, column: 300, trailing: false)
        XCTAssertEqual(strip.height, 0)
        XCTAssertTrue(strip.chips.isEmpty)
    }

    func testChipsStartAtTheMessagesLeadingEdge() {
        let strip = ReactionStripLayout(labels: [CGSize(width: 30, height: 18), CGSize(width: 40, height: 18)], edge: 16, column: 300, trailing: false)
        XCTAssertEqual(strip.chips[0].minX, 16)
        XCTAssertEqual(strip.chips[0].width, 30 + M.chipPadding * 2)
        XCTAssertEqual(strip.chips[1].minX, strip.chips[0].maxX + M.gap)
        XCTAssertEqual(strip.chips[0].minY, M.top)
        XCTAssertEqual(strip.height, M.top + M.chipHeight + M.bottom)
    }

    func testAPersonsOwnMessageEndsThemAtItsRightEdge() {
        let strip = ReactionStripLayout(labels: [CGSize(width: 30, height: 18), CGSize(width: 40, height: 18)], edge: 380, column: 300, trailing: true)
        XCTAssertEqual(strip.chips.last?.maxX, 380)
        XCTAssertLessThan(strip.chips[0].minX, strip.chips[1].minX)
    }

    func testTheyWrapAtTheColumn() {
        let labels = Array(repeating: CGSize(width: 40, height: 18), count: 6)
        let strip = ReactionStripLayout(labels: labels, edge: 0, column: 200, trailing: false)
        let lines = Set(strip.chips.map(\.minY))
        // Each 40 + 18 = 58 wide: three and their gaps fit in 200.
        XCTAssertEqual(lines.count, 2)
        XCTAssertTrue(strip.chips.allSatisfy { $0.maxX <= 200 })
        XCTAssertEqual(strip.height, M.top + 2 * M.chipHeight + M.lineGap + M.bottom)
    }

    func testAChipIsNeverNarrowerThanItIsTall() {
        let strip = ReactionStripLayout(labels: [CGSize(width: 2, height: 18)], edge: 0, column: 200, trailing: false)
        XCTAssertEqual(strip.chips[0].width, M.chipHeight)
    }
}
