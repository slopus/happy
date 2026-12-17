import XCTest
@testable import HappyLayout

final class PinnedBarLayoutTests: XCTestCase {
    func testTheBarHangsUnderTheNavigationBarAcrossTheColumn() {
        let layout = PinnedBarLayout(width: 402, barFoot: 106, maxWidth: 720, lists: true)
        XCTAssertEqual(layout.bar, CGRect(x: 12, y: 112, width: 378, height: 48))
        XCTAssertEqual(layout.accent, CGRect(x: 18, y: 9, width: 3, height: 30))
        // 378 - 40 - 4.
        XCTAssertEqual(layout.list, CGRect(x: 334, y: 4, width: 40, height: 40))
        XCTAssertEqual(layout.title, CGRect(x: 30, y: 5.5, width: 304, height: 17))
        XCTAssertEqual(layout.preview.minY, 22.5)
    }

    func testOnePinHasNoListAndItsWordsRunToThePadding() {
        let layout = PinnedBarLayout(width: 402, barFoot: 106, maxWidth: 720, lists: false)
        XCTAssertNil(layout.list)
        XCTAssertEqual(layout.title.maxX, 360)
    }

    func testAWideScreenKeepsTheColumnsWidthCentred() {
        let layout = PinnedBarLayout(width: 1024, barFoot: 74, maxWidth: 720, lists: false)
        XCTAssertEqual(layout.bar, CGRect(x: 152, y: 80, width: 720, height: 48))
    }

    func testATapStepsToTheNextOlderPinAndRoundsBack() {
        XCTAssertEqual(PinnedBarLayout.next(after: 0, count: 3), 1)
        XCTAssertEqual(PinnedBarLayout.next(after: 2, count: 3), 0)
        XCTAssertEqual(PinnedBarLayout.next(after: 0, count: 0), 0)
    }
}
