import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// Everything, Channels, People, Agents and Artifacts under the search field.
final class SearchScopesLayoutTests: XCTestCase {
    private let words: [CGFloat] = [73.2, 66, 49, 48, 58]

    func testTheWordsStandSideBySideFromTheFieldsEdge() {
        let layout = SearchScopesLayout(textWidths: words, width: 402, height: 44)
        XCTAssertEqual(layout.items, [
            CGRect(x: 16, y: 0, width: 102, height: 44), CGRect(x: 118, y: 0, width: 94, height: 44), CGRect(x: 212, y: 0, width: 77, height: 44),
            CGRect(x: 289, y: 0, width: 76, height: 44), CGRect(x: 365, y: 0, width: 86, height: 44),
        ])
        XCTAssertEqual(layout.contentWidth, 467)
        XCTAssertEqual(layout.start(rightToLeft: false), 0)
        XCTAssertEqual(SearchScopesLayout.capsule(in: layout.items[0].size), CGRect(x: 0, y: 6, width: 102, height: 32))
    }

    func testAShortWordStillTakesAWholeTouch() {
        XCTAssertEqual(SearchScopesLayout(textWidths: [10], width: 402, height: 44).items[0].width, 44)
    }

    func testRightToLeftIsItsMirrorReadFromTheRight() {
        let layout = SearchScopesLayout(textWidths: words, width: 402, height: 44, rightToLeft: true)
        XCTAssertEqual(layout.items[0], CGRect(x: 467 - 118, y: 0, width: 102, height: 44))
        XCTAssertEqual(layout.items[4].minX, 16)
        XCTAssertEqual(layout.start(rightToLeft: true), 65)
        // Wider than its words, they still start at the right.
        XCTAssertEqual(SearchScopesLayout(textWidths: words, width: 700, height: 44, rightToLeft: true).items[0].maxX, 684)
    }

    func testThePickedOneScrollsWholeIntoSight() {
        let layout = SearchScopesLayout(textWidths: words, width: 294, height: 44)
        XCTAssertEqual(layout.reveal(0, from: 0), 0)
        XCTAssertEqual(layout.reveal(1, from: 0), 0, "whole already: it stays")
        XCTAssertEqual(layout.reveal(2, from: 0), 289 + 28 - 294, "with some of the next")
        XCTAssertEqual(layout.reveal(4, from: 0), 467 - 294, "no further than the end")
        XCTAssertEqual(layout.reveal(0, from: 173), 0)
        for index in words.indices {
            for offset in stride(from: CGFloat(0), through: 173, by: 1) {
                let at = layout.reveal(index, from: offset)
                XCTAssertGreaterThanOrEqual(layout.items[index].minX, at)
                XCTAssertLessThanOrEqual(layout.items[index].maxX, at + 294)
            }
        }
        XCTAssertEqual(SearchScopesLayout(textWidths: words, width: 700, height: 44).reveal(4, from: 0), 0, "nothing to scroll")
    }

    func testLargeTextMakesTheRowTaller() {
        XCTAssertEqual(SearchScopesLayout.height(textHeight: 18), 44)
        XCTAssertEqual(SearchScopesLayout.height(textHeight: 47.3), 68)
    }
}
