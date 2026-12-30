import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// A Handbook page's row in its hairline card: the title, the description
/// under it, then the badges, wrapping; and a page's note over its text.
final class HandbookLayoutTests: XCTestCase {
    func testARowWithEverythingStacksItsTitleDescriptionAndBadges() {
        // 402 wide: the card from 16 to 386, its text from 32 to 370.
        let layout = HandbookRowLayout(width: 402, place: CardPlace(first: true, last: false), title: .fixed(width: 100, height: 20),
                                       description: .fixed(width: 300, height: 32), badges: [CGSize(width: 60, height: 13), CGSize(width: 90, height: 13)],
                                       hairline: 0.5, scale: 2)
        // 20 + 2 + 32 + 6 + 20 of text, 10 above and under it.
        XCTAssertEqual(layout.size, CGSize(width: 402, height: 100))
        XCTAssertEqual(layout.card, CGRect(x: 16, y: 0, width: 370, height: 100))
        XCTAssertEqual(layout.title, CGRect(x: 32, y: 10, width: 338, height: 20))
        XCTAssertEqual(layout.description, CGRect(x: 32, y: 32, width: 338, height: 32))
        XCTAssertEqual(layout.badges, [CGRect(x: 32, y: 70, width: 74, height: 20), CGRect(x: 112, y: 70, width: 104, height: 20)])
        XCTAssertEqual(layout.badgeTexts, [CGRect(x: 39, y: 73.5, width: 60, height: 13), CGRect(x: 119, y: 73.5, width: 90, height: 13)])
        XCTAssertEqual(layout.separator, CGRect(x: 32, y: 99.5, width: 354, height: 0.5))
    }

    func testAPlainLastRowIsAsTallAsAPlainRowWithNoSeparator() {
        let layout = HandbookRowLayout(width: 402, place: .alone, title: .fixed(width: 100, height: 19),
                                       description: nil, badges: [], hairline: 0.5)
        XCTAssertEqual(layout.size.height, 44)
        XCTAssertEqual(layout.title, CGRect(x: 32, y: 13, width: 338, height: 19))
        XCTAssertNil(layout.description)
        XCTAssertEqual(layout.badges, [])
        XCTAssertNil(layout.separator)
    }

    func testABadgeThatDoesNotFitWrapsUnderTheFirst() {
        let layout = HandbookRowLayout(width: 402, place: .alone, title: .fixed(width: 100, height: 20),
                                       description: nil, badges: [CGSize(width: 200, height: 13), CGSize(width: 200, height: 13)],
                                       hairline: 0.5)
        // 20 + 6 + 20 + 6 + 20 of text.
        XCTAssertEqual(layout.size.height, 92)
        XCTAssertEqual(layout.badges, [CGRect(x: 32, y: 36, width: 214, height: 20), CGRect(x: 32, y: 62, width: 214, height: 20)])
    }

    func testTheRowKeepsToTheCardColumnOnAWideScreen() {
        let layout = HandbookRowLayout(width: 1024, maxWidth: 680, place: .alone, title: .fixed(width: 100, height: 20),
                                       description: nil, badges: [], hairline: 0.5)
        XCTAssertEqual(layout.card, CGRect(x: 188, y: 0, width: 648, height: 44))
        XCTAssertEqual(layout.title, CGRect(x: 204, y: 12, width: 616, height: 20))
    }

    func testAPageWithNoNoteIsAllContent() {
        let layout = HandbookPageLayout(bounds: CGSize(width: 402, height: 874), top: 116, hairline: 0.5, note: nil)
        XCTAssertNil(layout.banner)
        XCTAssertNil(layout.text)
        XCTAssertNil(layout.rule)
        XCTAssertEqual(layout.content, CGRect(x: 0, y: 0, width: 402, height: 874))
    }

    func testAPageNoteSitsUnderTheBar() {
        let layout = HandbookPageLayout(bounds: CGSize(width: 402, height: 874), top: 116, hairline: 0.5,
                                        note: .fixed(width: 300, height: 36), scale: 2)
        XCTAssertEqual(layout.banner, CGRect(x: 0, y: 116, width: 402, height: 56))
        XCTAssertEqual(layout.text, CGRect(x: 16, y: 126, width: 370, height: 36))
        XCTAssertEqual(layout.rule, CGRect(x: 0, y: 172, width: 402, height: 0.5))
        XCTAssertEqual(layout.content, CGRect(x: 0, y: 172.5, width: 402, height: 701.5))
    }

    func testAPageNoteKeepsToTheColumnOnAWideScreen() {
        let layout = HandbookPageLayout(bounds: CGSize(width: 1024, height: 768), top: 74, maxWidth: 600, hairline: 0.5,
                                        note: .fixed(width: 300, height: 18))
        XCTAssertEqual(layout.banner, CGRect(x: 0, y: 74, width: 1024, height: 38))
        XCTAssertEqual(layout.text, CGRect(x: 228, y: 84, width: 568, height: 18))
    }
}
