import HappyLayout
import XCTest

final class RatingCardLayoutTests: XCTestCase {
    func testMeasuredCardAndWrapping() {
        let card = RatingCardLayout(width: 360, titleHeight: 26, detailHeight: 40, buttonText: CGSize(width: 165, height: 20))
        XCTAssertEqual(card.boba, CGRect(x: 137, y: 16, width: 86, height: 86))
        XCTAssertEqual(card.title, CGRect(x: 20, y: 110, width: 320, height: 26))
        XCTAssertEqual(card.detail, CGRect(x: 20, y: 142, width: 320, height: 40))
        XCTAssertEqual(card.button, CGRect(x: 77.5, y: 200, width: 205, height: 48))
        XCTAssertEqual(card.size, CGSize(width: 360, height: 270))
        let small = RatingCardLayout(width: 288, titleHeight: 60, detailHeight: 90, buttonText: CGSize(width: 208, height: 56))
        XCTAssertEqual(small.button, CGRect(x: 20, y: 284, width: 248, height: 80))
    }

    func testAboveAboutExceptDuringSearch() {
        let row = SettingsLayout.RowSpec(hasIcon: true, accessory: .chevron)
        let layout = SettingsLayout(width: 392, nameHeight: 28, subtitleHeight: 20, cards: [[row], [row]], showsStrip: false, ratingBefore: 1, ratingHeight: 270)
        XCTAssertEqual(layout.rating, CGRect(x: 16, y: 162, width: 360, height: 270))
        XCTAssertEqual(layout.cards.last?.frame.minY, 456)
        XCTAssertEqual(layout.contentHeight, 540)
        XCTAssertNil(SettingsLayout(width: 392, nameHeight: 28, subtitleHeight: 20, cards: [[row]], searching: true, ratingBefore: 0, ratingHeight: 270).rating)
    }
}
