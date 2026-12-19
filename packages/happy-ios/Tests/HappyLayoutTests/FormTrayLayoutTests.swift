import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class FormTrayLayoutTests: XCTestCase {
    func testOneFormIsJustItsCard() {
        let layout = FormTrayLayout(width: 370, card: 180, pages: 1, countWidth: 40, maxHeight: 1000)
        XCTAssertNil(layout.pager)
        XCTAssertNil(layout.previous)
        XCTAssertEqual(layout.scroll, CGRect(x: 0, y: 0, width: 370, height: 180))
        XCTAssertEqual(layout.card, CGRect(x: 0, y: 0, width: 370, height: 180))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 180))
    }

    func testSeveralFormsHaveAPagerOverTheCard() {
        let layout = FormTrayLayout(width: 370, card: 180, pages: 4, countWidth: 39.2, maxHeight: 1000)
        XCTAssertEqual(layout.pager, CGRect(x: 0, y: 0, width: 370, height: 28))
        XCTAssertEqual(layout.count, CGRect(x: 6, y: 0, width: 40, height: 28))
        XCTAssertEqual(layout.previous, CGRect(x: 310, y: 0, width: 28, height: 28))
        XCTAssertEqual(layout.next, CGRect(x: 342, y: 0, width: 28, height: 28))
        XCTAssertEqual(layout.scroll, CGRect(x: 0, y: 32, width: 370, height: 180))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 212))
    }

    func testATallCardScrollsInsideTheCap() {
        let layout = FormTrayLayout(width: 370, card: 600, pages: 2, maxHeight: 400)
        XCTAssertEqual(layout.card, CGRect(x: 0, y: 0, width: 370, height: 600))
        XCTAssertEqual(layout.scroll, CGRect(x: 0, y: 32, width: 370, height: 368))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 400))
    }

    func testNoFormsTakeNoRoom() {
        let layout = FormTrayLayout(width: 370, card: 0, pages: 0, maxHeight: 1000)
        XCTAssertEqual(layout.size, .zero)
        XCTAssertNil(layout.pager)
    }

    func testCardWithEverything() {
        let layout = FormCardLayout(.init(width: 370, labelHeight: 16, origin: CGSize(width: 40, height: 16), countdown: CGSize(width: 34, height: 16),
                                          title: 22, body: 40, link: CGSize(width: 100, height: 22), document: 44, status: 32))
        XCTAssertEqual(layout.glyph, CGRect(x: 14, y: 15, width: 14, height: 14))
        XCTAssertEqual(layout.countdown, CGRect(x: 322, y: 14, width: 34, height: 16))
        XCTAssertEqual(layout.origin, CGRect(x: 274, y: 14, width: 40, height: 16))
        XCTAssertEqual(layout.label, CGRect(x: 33, y: 14, width: 233, height: 16))
        XCTAssertEqual(layout.title, CGRect(x: 14, y: 38, width: 342, height: 22))
        XCTAssertEqual(layout.body, CGRect(x: 14, y: 64, width: 342, height: 40))
        XCTAssertNil(layout.secure)
        XCTAssertEqual(layout.link, CGRect(x: 14, y: 112, width: 100, height: 22))
        XCTAssertEqual(layout.document, CGRect(x: 14, y: 146, width: 342, height: 44))
        XCTAssertEqual(layout.status, CGRect(x: 14, y: 198, width: 342, height: 32))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 244))
    }

    func testCardWithASecretFieldAndNoCountdown() {
        let layout = FormCardLayout(.init(width: 370, labelHeight: 16, origin: CGSize(width: 40, height: 16), title: 22, secure: true, document: 44))
        XCTAssertNil(layout.countdown)
        XCTAssertEqual(layout.origin, CGRect(x: 316, y: 14, width: 40, height: 16))
        XCTAssertEqual(layout.label, CGRect(x: 33, y: 14, width: 275, height: 16))
        XCTAssertEqual(layout.secure, CGRect(x: 14, y: 72, width: 342, height: 44))
        XCTAssertEqual(layout.document, CGRect(x: 14, y: 128, width: 342, height: 44))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 186))
    }

    func testTextWidth() {
        XCTAssertEqual(FormCardLayout.textWidth(370), 342)
        XCTAssertEqual(FormCardLayout.textWidth(10), 0)
    }
}
