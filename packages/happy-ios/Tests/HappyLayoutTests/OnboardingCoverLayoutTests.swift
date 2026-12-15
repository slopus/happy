import Foundation
import HappyLayout
import XCTest

final class OnboardingCoverLayoutTests: XCTestCase {
    /// An iPhone 17 Pro held upright: the bar under the status bar, as wide as the screen.
    func testTheBarStandsWhereTheWalksDoes() {
        let layout = OnboardingCoverLayout(size: CGSize(width: 402, height: 874), safeArea: LayoutInsets(top: 62, bottom: 34), barHeight: 54)
        XCTAssertEqual(layout.gradient, CGRect(x: 0, y: 0, width: 402, height: 874))
        XCTAssertEqual(layout.bar, CGRect(x: 0, y: 62, width: 402, height: 54))
    }

    /// Sideways: across the whole width still, as a navigation controller's bar.
    func testSidewaysTheBarRunsEdgeToEdge() {
        let layout = OnboardingCoverLayout(size: CGSize(width: 874, height: 402), safeArea: LayoutInsets(left: 62, bottom: 21, right: 62), barHeight: 32)
        XCTAssertEqual(layout.gradient, CGRect(x: 0, y: 0, width: 874, height: 402))
        XCTAssertEqual(layout.bar, CGRect(x: 0, y: 0, width: 874, height: 32))
    }
}
