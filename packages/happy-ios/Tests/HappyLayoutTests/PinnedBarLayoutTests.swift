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

    /// iPhone Duo's clock and Back button stand at one side of its outer screen.
    func testItKeepsClearOfTheSystemsControlsAtTheSides() {
        func bar(_ width: CGFloat = 466, left: CGFloat = 0, right: CGFloat = 0) -> PinnedBarLayout {
            PinnedBarLayout(width: width, barFoot: 82, maxWidth: 720, sides: LayoutInsets(top: 82, left: left, bottom: 34, right: right), lists: true)
        }
        XCTAssertEqual(bar(), PinnedBarLayout(width: 466, barFoot: 82, maxWidth: 720, lists: true))
        XCTAssertEqual(bar(right: 84).bar, CGRect(x: 12, y: 88, width: 358, height: 48))
        XCTAssertEqual(bar(left: 84).bar, CGRect(x: 96, y: 88, width: 358, height: 48))
        XCTAssertEqual(bar(left: 62, right: 84).bar, CGRect(x: 74, y: 88, width: 296, height: 48))
        // The list button and the words follow the bar's own width.
        XCTAssertEqual(bar(right: 84).list, CGRect(x: 314, y: 4, width: 40, height: 40))
        XCTAssertEqual(bar(right: 84).title.maxX, 314)
        // Wide, it stays the column's width, centred in what is left.
        XCTAssertEqual(bar(1024, right: 84).bar, CGRect(x: 110, y: 88, width: 720, height: 48))
        // Never a negative width.
        XCTAssertEqual(bar(100, left: 50, right: 50).bar.width, 0)
    }

    func testATapStepsToTheNextOlderPinAndRoundsBack() {
        XCTAssertEqual(PinnedBarLayout.next(after: 0, count: 3), 1)
        XCTAssertEqual(PinnedBarLayout.next(after: 2, count: 3), 0)
        XCTAssertEqual(PinnedBarLayout.next(after: 0, count: 0), 0)
    }
}
