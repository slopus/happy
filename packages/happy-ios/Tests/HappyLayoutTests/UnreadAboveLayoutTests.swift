import HappyLayout
import XCTest

final class UnreadAboveLayoutTests: XCTestCase {
    func testSafeColumnAndHitTarget() {
        let layout = UnreadAboveLayout(column: CGRect(x: 50, y: 0, width: 360, height: 800), header: 98, text: CGSize(width: 110.5, height: 18))
        XCTAssertEqual(layout.button, CGRect(x: 149, y: 101, width: 163, height: 44))
        XCTAssertEqual(layout.capsule, CGRect(x: 0, y: 5, width: 163, height: 34))
        XCTAssertEqual(layout.arrow, CGRect(x: 14, y: 13, width: 18, height: 18))
        XCTAssertEqual(layout.title, CGRect(x: 37, y: 0, width: 111, height: 44))
        XCTAssertEqual(UnreadAboveLayout.offset(for: 400, contentTop: 146), 206)
        XCTAssertEqual(UnreadAboveLayout.offset(for: 20, contentTop: 146), -146)
    }
}
