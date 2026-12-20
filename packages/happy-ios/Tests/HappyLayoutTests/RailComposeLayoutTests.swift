import HappyLayout
import XCTest

final class RailComposeLayoutTests: XCTestCase {
    func testComposeSitsAtTheFootOfTheBarUnderItsCircles() {
        // A folded Duo: the bar's 84 at the right, the home indicator's 34.
        let layout = RailComposeLayout(size: CGSize(width: 466, height: 678), safeArea: LayoutInsets(top: 82, left: 0, bottom: 34, right: 84))
        // Centred at 382 + (84 - 12) / 2 = 418, as ☰, the call and search
        // are; 678 - 34 - 48.
        XCTAssertEqual(layout.button, CGRect(x: 394, y: 596, width: 48, height: 48))
    }

    func testSixteenOffTheFootWhereTheSafeAreaIsLess() {
        let layout = RailComposeLayout(size: CGSize(width: 466, height: 678), safeArea: LayoutInsets(top: 0, left: 0, bottom: 0, right: 84))
        XCTAssertEqual(layout.button.minY, 678 - 16 - 48)
    }
}
