import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class FormTrayLayoutTests: XCTestCase {
    func testOneFormIsJustItsCard() {
        let layout = FormTrayLayout(width: 370, card: 180, pages: 1, countWidth: 40)
        XCTAssertNil(layout.pager)
        XCTAssertNil(layout.previous)
        XCTAssertEqual(layout.card, CGRect(x: 0, y: 0, width: 370, height: 180))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 180))
    }

    func testSeveralFormsHaveAPagerOverTheCard() {
        let layout = FormTrayLayout(width: 370, card: 180, pages: 4, countWidth: 39.2)
        XCTAssertEqual(layout.pager, CGRect(x: 0, y: 0, width: 370, height: 28))
        XCTAssertEqual(layout.count, CGRect(x: 6, y: 0, width: 40, height: 28))
        XCTAssertEqual(layout.previous, CGRect(x: 310, y: 0, width: 28, height: 28))
        XCTAssertEqual(layout.next, CGRect(x: 342, y: 0, width: 28, height: 28))
        XCTAssertEqual(layout.card, CGRect(x: 0, y: 32, width: 370, height: 180))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 212))
    }

    func testTheCapLeavesTheCardWhatThePagerDoesNotTake() {
        XCTAssertEqual(FormTrayLayout.maxHeight(room: 500), 290)
        XCTAssertEqual(FormTrayLayout.maxHeight(room: -10), 0)
        XCTAssertEqual(FormTrayLayout.cardMaxHeight(400, pages: 2), 368)
        XCTAssertEqual(FormTrayLayout.cardMaxHeight(400, pages: 1), 400)
        XCTAssertEqual(FormTrayLayout.cardMaxHeight(20, pages: 3), 0)
    }

    func testNoFormsTakeNoRoom() {
        let layout = FormTrayLayout(width: 370, card: 0, pages: 0)
        XCTAssertEqual(layout.size, .zero)
        XCTAssertNil(layout.pager)
    }

    func testCardWithEverything() {
        let layout = FormCardLayout(.init(width: 370, labelHeight: 16, glyph: true, countdown: CGSize(width: 34, height: 16),
                                          title: 22, body: 40, link: CGSize(width: 100, height: 22), document: 120, status: 32, actions: 44))
        XCTAssertEqual(layout.glyph, CGRect(x: 18, y: 15, width: 14, height: 14))
        XCTAssertEqual(layout.countdown, CGRect(x: 318, y: 14, width: 34, height: 16))
        XCTAssertEqual(layout.label, CGRect(x: 37, y: 14, width: 273, height: 16))
        XCTAssertEqual(layout.scroll, CGRect(x: 0, y: 30, width: 370, height: 236))
        XCTAssertEqual(layout.content, CGSize(width: 370, height: 236))
        XCTAssertEqual(layout.title, CGRect(x: 18, y: 8, width: 334, height: 22))
        XCTAssertEqual(layout.body, CGRect(x: 18, y: 34, width: 334, height: 40))
        XCTAssertNil(layout.secure)
        XCTAssertEqual(layout.link, CGRect(x: 18, y: 82, width: 100, height: 22))
        XCTAssertEqual(layout.document, CGRect(x: 18, y: 116, width: 334, height: 120))
        XCTAssertEqual(layout.status, CGRect(x: 18, y: 274, width: 334, height: 32))
        XCTAssertEqual(layout.actions, CGRect(x: 18, y: 318, width: 334, height: 44))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 376))
        XCTAssertFalse(layout.scrolls)
    }

    func testATallCardScrollsBetweenItsTopLineAndItsButtons() {
        let layout = FormCardLayout(.init(width: 370, labelHeight: 16, glyph: true, countdown: CGSize(width: 34, height: 16),
                                          title: 22, body: 40, link: CGSize(width: 100, height: 22), document: 120, status: 32, actions: 44, maxHeight: 300))
        XCTAssertEqual(layout.scroll, CGRect(x: 0, y: 30, width: 370, height: 160))
        XCTAssertEqual(layout.content, CGSize(width: 370, height: 236))
        XCTAssertEqual(layout.status, CGRect(x: 18, y: 198, width: 334, height: 32))
        XCTAssertEqual(layout.actions, CGRect(x: 18, y: 242, width: 334, height: 44))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 300))
        XCTAssertTrue(layout.scrolls)
    }

    func testAnAgentsCardHasNoMarkAndASecretField() {
        let layout = FormCardLayout(.init(width: 370, labelHeight: 16, title: 22, secure: true, actions: 44))
        XCTAssertNil(layout.glyph)
        XCTAssertNil(layout.countdown)
        XCTAssertEqual(layout.label, CGRect(x: 18, y: 14, width: 334, height: 16))
        XCTAssertEqual(layout.secure, CGRect(x: 18, y: 42, width: 334, height: 44))
        XCTAssertEqual(layout.scroll, CGRect(x: 0, y: 30, width: 370, height: 86))
        XCTAssertEqual(layout.actions, CGRect(x: 18, y: 128, width: 334, height: 44))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 186))
    }

    func testTextStartsWhereTheComposersDoes() {
        XCTAssertEqual(FormCardLayout.Metrics.padding, AgentInputInsets.mobile.textInset)
        XCTAssertEqual(FormCardLayout.textWidth(370), 334)
        XCTAssertEqual(FormCardLayout.textWidth(10), 0)
    }
}
