import HappyLayout
import XCTest

final class RatingCardLayoutTests: XCTestCase {
    func testCardAndStackedChoices() {
        let card = RatingCardLayout(width: 342, titleHeight: 30, yesHeight: 20, noHeight: 20)
        XCTAssertEqual(card.gradient, CGRect(x: 0, y: 0, width: 342, height: 167))
        XCTAssertEqual(card.boba, CGRect(x: 98, y: 11, width: 146, height: 146))
        XCTAssertEqual(card.title, CGRect(x: 22, y: 167, width: 298, height: 32))
        XCTAssertEqual(card.yes, CGRect(x: 22, y: 223, width: 298, height: 54))
        XCTAssertEqual(card.no, CGRect(x: 22, y: 277, width: 298, height: 63))
        XCTAssertEqual(card.size, CGSize(width: 342, height: 340))
        XCTAssertTrue(card.sparkles.allSatisfy { card.gradient.contains($0) })
    }

    func testCentredInSafeAreaWithScrollingForLargeText() {
        XCTAssertEqual(RatingCardLayout.viewport(in: CGRect(x: 0, y: 48, width: 400, height: 700), height: 340),
                       CGRect(x: 29, y: 228, width: 342, height: 340))
        let small = RatingCardLayout(width: 288, titleHeight: 120, yesHeight: 58, noHeight: 65)
        XCTAssertEqual(small.yes, CGRect(x: 22, y: 311, width: 244, height: 78))
        XCTAssertEqual(small.no, CGRect(x: 22, y: 389, width: 244, height: 85))
        XCTAssertEqual(RatingCardLayout.viewport(in: CGRect(x: 0, y: 20, width: 320, height: 400), height: small.size.height),
                       CGRect(x: 16, y: 36, width: 288, height: 368))
    }
}
