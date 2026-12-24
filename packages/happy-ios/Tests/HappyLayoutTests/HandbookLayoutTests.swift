import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// A Handbook page's row in its hairline card: the title with the faces of
/// those with unapplied changes and the orange dot at its end, the
/// description under it, then the badges, wrapping; and a page's note over
/// its text.
final class HandbookLayoutTests: XCTestCase {
    func testARowWithEverythingStacksItsTextAndEndsItsTitleWithFacesAndTheDot() {
        // 402 wide: the card from 16 to 386, its text from 32 to 370.
        let layout = HandbookRowLayout(width: 402, place: CardPlace(first: true, last: false), title: .fixed(width: 100, height: 20), titleLine: 20,
                                       description: .fixed(width: 300, height: 32), badges: [CGSize(width: 60, height: 13), CGSize(width: 90, height: 13)],
                                       faces: 2, pending: true, hairline: 0.5, scale: 2)
        // 20 + 2 + 32 + 6 + 20 of text, 10 above and under it.
        XCTAssertEqual(layout.size, CGSize(width: 402, height: 100))
        XCTAssertEqual(layout.card, CGRect(x: 16, y: 0, width: 370, height: 100))
        // Two faces (20, overlapping by 6) and the dot after a gap of 6: 48, then 8 to the title.
        XCTAssertEqual(layout.title, CGRect(x: 32, y: 10, width: 282, height: 20))
        XCTAssertEqual(layout.description, CGRect(x: 32, y: 32, width: 338, height: 32))
        XCTAssertEqual(layout.badges, [CGRect(x: 32, y: 70, width: 74, height: 20), CGRect(x: 112, y: 70, width: 104, height: 20)])
        XCTAssertEqual(layout.badgeTexts, [CGRect(x: 39, y: 73.5, width: 60, height: 13), CGRect(x: 119, y: 73.5, width: 90, height: 13)])
        XCTAssertEqual(layout.faces, [CGRect(x: 322, y: 10, width: 20, height: 20), CGRect(x: 336, y: 10, width: 20, height: 20)])
        XCTAssertEqual(layout.dot, CGRect(x: 362, y: 16, width: 8, height: 8))
        XCTAssertEqual(layout.separator, CGRect(x: 32, y: 99.5, width: 354, height: 0.5))
    }

    func testAPlainLastRowIsAsTallAsAPlainRowWithNoSeparator() {
        let layout = HandbookRowLayout(width: 402, place: .alone, title: .fixed(width: 100, height: 19), titleLine: 19,
                                       description: nil, badges: [], faces: 0, pending: false, hairline: 0.5)
        XCTAssertEqual(layout.size.height, 44)
        XCTAssertEqual(layout.title, CGRect(x: 32, y: 13, width: 338, height: 19))
        XCTAssertNil(layout.description)
        XCTAssertEqual(layout.badges, [])
        XCTAssertEqual(layout.faces, [])
        XCTAssertNil(layout.dot)
        XCTAssertNil(layout.separator)
    }

    func testAtMostThreeFacesShowAndTheDotAloneNeedsNoGap() {
        let many = HandbookRowLayout(width: 402, place: .alone, title: .fixed(width: 100, height: 20), titleLine: 20,
                                     description: nil, badges: [], faces: 5, pending: true, hairline: 0.5)
        // 20 + 14 + 14 of faces, 6, the dot.
        XCTAssertEqual(many.faces.map(\.minX), [308, 322, 336])
        XCTAssertEqual(many.dot?.minX, 362)
        XCTAssertEqual(many.title.width, 370 - 62 - 8 - 32)
        let dotOnly = HandbookRowLayout(width: 402, place: .alone, title: .fixed(width: 100, height: 20), titleLine: 20,
                                        description: nil, badges: [], faces: 0, pending: true, hairline: 0.5)
        XCTAssertEqual(dotOnly.faces, [])
        XCTAssertEqual(dotOnly.dot?.minX, 362)
        XCTAssertEqual(dotOnly.title.width, 370 - 8 - 8 - 32)
    }

    func testABadgeThatDoesNotFitWrapsUnderTheFirst() {
        let layout = HandbookRowLayout(width: 402, place: .alone, title: .fixed(width: 100, height: 20), titleLine: 20,
                                       description: nil, badges: [CGSize(width: 200, height: 13), CGSize(width: 200, height: 13)],
                                       faces: 0, pending: false, hairline: 0.5)
        // 20 + 6 + 20 + 6 + 20 of text.
        XCTAssertEqual(layout.size.height, 92)
        XCTAssertEqual(layout.badges, [CGRect(x: 32, y: 36, width: 214, height: 20), CGRect(x: 32, y: 62, width: 214, height: 20)])
    }

    func testTheRowKeepsToTheCardColumnOnAWideScreen() {
        let layout = HandbookRowLayout(width: 1024, maxWidth: 680, place: .alone, title: .fixed(width: 100, height: 20), titleLine: 20,
                                       description: nil, badges: [], faces: 0, pending: false, hairline: 0.5)
        XCTAssertEqual(layout.card, CGRect(x: 188, y: 0, width: 648, height: 44))
        XCTAssertEqual(layout.title, CGRect(x: 204, y: 12, width: 616, height: 20))
    }

    func testAPageWithNoNoteIsAllContent() {
        let layout = HandbookPageLayout(bounds: CGSize(width: 402, height: 874), top: 116, hairline: 0.5, note: nil)
        XCTAssertNil(layout.banner)
        XCTAssertNil(layout.dot)
        XCTAssertNil(layout.text)
        XCTAssertNil(layout.rule)
        XCTAssertEqual(layout.content, CGRect(x: 0, y: 0, width: 402, height: 874))
    }

    func testAPageNoteSitsUnderTheBarWithItsDotOnTheFirstLine() {
        let layout = HandbookPageLayout(bounds: CGSize(width: 402, height: 874), top: 116, hairline: 0.5,
                                        note: .fixed(width: 300, height: 36), line: 18, scale: 2)
        XCTAssertEqual(layout.banner, CGRect(x: 0, y: 116, width: 402, height: 56))
        XCTAssertEqual(layout.dot, CGRect(x: 16, y: 131, width: 8, height: 8))
        XCTAssertEqual(layout.text, CGRect(x: 32, y: 126, width: 354, height: 36))
        XCTAssertEqual(layout.rule, CGRect(x: 0, y: 172, width: 402, height: 0.5))
        XCTAssertEqual(layout.content, CGRect(x: 0, y: 172.5, width: 402, height: 701.5))
    }

    func testAPageNoteKeepsToTheColumnOnAWideScreen() {
        let layout = HandbookPageLayout(bounds: CGSize(width: 1024, height: 768), top: 74, maxWidth: 600, hairline: 0.5,
                                        note: .fixed(width: 300, height: 18), line: 18)
        XCTAssertEqual(layout.banner, CGRect(x: 0, y: 74, width: 1024, height: 38))
        XCTAssertEqual(layout.dot, CGRect(x: 228, y: 89, width: 8, height: 8))
        XCTAssertEqual(layout.text, CGRect(x: 244, y: 84, width: 552, height: 18))
    }
}
