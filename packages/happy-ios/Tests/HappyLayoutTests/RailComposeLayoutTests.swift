import HappyLayout
import XCTest

final class RailComposeLayoutTests: XCTestCase {
    func testComposeSitsAtTheFootOfTheBarUnderItsCircles() {
        // A folded Duo upright: the bar's 84 at the right, the home indicator's 34.
        let layout = RailComposeLayout(size: CGSize(width: 466, height: 678), safeArea: LayoutInsets(top: 82, left: 0, bottom: 34, right: 84), side: .right)
        // Centred at 382 + (84 - 12) / 2 = 418, as ☰, the call and search
        // are; 678 - 34 - 48.
        XCTAssertEqual(layout.button, CGRect(x: 394, y: 596, width: 48, height: 48))
    }

    func testTurnedSidewaysTheBarAndComposeAreAtTheLeft() {
        // Turned sideways the bar stands at the left.
        let layout = RailComposeLayout(size: CGSize(width: 678, height: 466), safeArea: LayoutInsets(top: 24, left: 84, bottom: 20, right: 0), side: .left)
        // Centred at 12 + (84 - 12) / 2 = 48; 466 - 20 - 48.
        XCTAssertEqual(layout.button, CGRect(x: 24, y: 398, width: 48, height: 48))
    }

    func testSixteenOffTheFootWhereTheSafeAreaIsLess() {
        let layout = RailComposeLayout(size: CGSize(width: 466, height: 678), safeArea: LayoutInsets(top: 0, left: 0, bottom: 0, right: 84), side: .right)
        XCTAssertEqual(layout.button.minY, 678 - 16 - 48)
    }
}
