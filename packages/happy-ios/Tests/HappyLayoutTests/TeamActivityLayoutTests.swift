import Foundation
#if canImport(CoreGraphics)
#if canImport(CoreGraphics)
import CoreGraphics
#endif
#endif
@testable import HappyLayout
import XCTest

/// Settings › Usage as each person's activity: its four numbers and a
/// month's calendar.
final class TeamActivityLayoutTests: XCTestCase {
    func testFourNumbersTwoARow() {
        // An iPhone 17 Pro's card: 402 less 16 a side and 16 of padding a side.
        let layout = ActivityStatsLayout(width: 338, count: 4, label: 16, value: 24)
        XCTAssertEqual(layout.labels, [
            CGRect(x: 0, y: 0, width: 163, height: 16), CGRect(x: 175, y: 0, width: 163, height: 16),
            CGRect(x: 0, y: 56, width: 163, height: 16), CGRect(x: 175, y: 56, width: 163, height: 16),
        ])
        XCTAssertEqual(layout.values, [
            CGRect(x: 0, y: 18, width: 163, height: 24), CGRect(x: 175, y: 18, width: 163, height: 24),
            CGRect(x: 0, y: 74, width: 163, height: 24), CGRect(x: 175, y: 74, width: 163, height: 24),
        ])
        XCTAssertEqual(layout.height, 98)
        XCTAssertEqual(ActivityStatsLayout(width: 338, count: 3, label: 16, value: 24).height, 98, "an odd one still takes its row")
        XCTAssertEqual(ActivityStatsLayout(width: 338, count: 0, label: 16, value: 24).height, 0)
    }

    func testAMonthIsSevenCentredSquaresAWeek() {
        let layout = ActivityMonthLayout(width: 338, weeks: 5, weekday: 14)
        // (338 − 6·4) / 7 = 44.9, held at 40: 304 across, 17 either side.
        XCTAssertEqual(layout.weekdays.first, CGRect(x: 17, y: 0, width: 40, height: 14))
        XCTAssertEqual(layout.weekdays.last, CGRect(x: 281, y: 0, width: 40, height: 14))
        XCTAssertEqual(layout.cells.count, 5)
        XCTAssertEqual(layout.cells[0].count, 7)
        XCTAssertEqual(layout.cells[0][0], CGRect(x: 17, y: 20, width: 40, height: 40))
        XCTAssertEqual(layout.cells[1][1], CGRect(x: 61, y: 64, width: 40, height: 40))
        XCTAssertEqual(layout.cells[4][6], CGRect(x: 281, y: 196, width: 40, height: 40))
        XCTAssertEqual(layout.height, 236)
    }

    func testANarrowMonthShrinksItsSquares() {
        // An iPhone SE's card: 375 less 64.
        let layout = ActivityMonthLayout(width: 279, weeks: 6, weekday: 14)
        // (279 − 24) / 7 = 36.4, so 36: 276 across, 1 to the left.
        XCTAssertEqual(layout.cells[0][0], CGRect(x: 1, y: 20, width: 36, height: 36))
        XCTAssertEqual(layout.cells[5][6], CGRect(x: 241, y: 220, width: 36, height: 36))
        XCTAssertEqual(layout.height, 256)
    }
}
