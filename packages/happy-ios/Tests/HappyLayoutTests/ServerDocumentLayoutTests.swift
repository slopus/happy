import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// A document's title in the bar, and an empty conversation about something.
final class ServerDocumentLayoutTests: XCTestCase {
    func testTheTitleStandsOverItsNoteBesideThePicture() {
        let layout = ServerDocumentTitleLayout(size: CGSize(width: 180, height: 44), titleHeight: 22, noteHeight: 15)
        XCTAssertEqual(layout.mark, CGRect(x: 0, y: 7, width: 30, height: 30))
        XCTAssertEqual(layout.title, CGRect(x: 39, y: 3, width: 137, height: 22))
        XCTAssertEqual(layout.note, CGRect(x: 39, y: 26, width: 137, height: 15))
    }

    func testWithNothingToNoteTheTitleIsInTheMiddle() {
        let layout = ServerDocumentTitleLayout(size: CGSize(width: 180, height: 44), titleHeight: 22, noteHeight: nil)
        XCTAssertEqual(layout.title, CGRect(x: 39, y: 11, width: 137, height: 22))
        XCTAssertNil(layout.note)
    }

    func testABarWithNoRoomIsNotNegative() {
        XCTAssertEqual(ServerDocumentTitleLayout(size: CGSize(width: 20, height: 44), titleHeight: 22, noteHeight: 15).title.width, 0)
    }

    // An 11-inch iPad's main panel in landscape.
    func testTheSidebarStandsBesideTheContent() {
        let open = SidePanelLayout(size: CGSize(width: 874, height: 834), open: true, displayScale: 2)
        XCTAssertEqual(open.content, CGRect(x: 0, y: 0, width: 534, height: 834))
        XCTAssertEqual(open.panel, CGRect(x: 534, y: 0, width: 340, height: 834))
        XCTAssertEqual(open.hairline, CGRect(x: 0, y: 0, width: 0.5, height: 834))
        let closed = SidePanelLayout(size: CGSize(width: 874, height: 834), open: false, displayScale: 2)
        XCTAssertEqual(closed.content, CGRect(x: 0, y: 0, width: 874, height: 834))
        XCTAssertEqual(closed.panel, CGRect(x: 874, y: 0, width: 340, height: 834))
        XCTAssertEqual(SidePanelLayout.panelWidth(1100), 367)
        XCTAssertEqual(SidePanelLayout.panelWidth(1376), 400)
    }

    func testTheSidebarOpensOverContentThatHasNoRoomBesideIt() {
        XCTAssertFalse(SidePanelLayout.fits(width: 402, isRegularWidth: false))
        XCTAssertFalse(SidePanelLayout.fits(width: 956, isRegularWidth: false), "a phone on its side")
        XCTAssertFalse(SidePanelLayout.fits(width: 494, isRegularWidth: true), "beside home in portrait")
        XCTAssertFalse(SidePanelLayout.fits(width: 739, isRegularWidth: true))
        XCTAssertTrue(SidePanelLayout.fits(width: 740, isRegularWidth: true))
    }

    func testSuggestionsStandUnderTheLineInTheMiddle() {
        let layout = ChatAboutLayout(size: CGSize(width: 402, height: 400), line: .fixed(width: 300, height: 36), words: [CGSize(width: 150, height: 18), CGSize(width: 200, height: 18)])
        XCTAssertEqual(layout.line, CGRect(x: 31, y: 130, width: 340, height: 36))
        XCTAssertEqual(layout.pills, [CGRect(x: 110, y: 182, width: 182, height: 40), CGRect(x: 85, y: 230, width: 232, height: 40)])
        XCTAssertEqual(layout.contentHeight, 282)
    }

    func testALongOneTakesTheColumnAndGrows() {
        XCTAssertEqual(ChatAboutLayout.wordsWidth(320), 240)
        let layout = ChatAboutLayout(size: CGSize(width: 320, height: 400), line: .fixed(width: 200, height: 18), words: [CGSize(width: 240, height: 36)])
        XCTAssertEqual(layout.pills, [CGRect(x: 24, y: 189, width: 272, height: 56)])
    }

    func testShortOfRoomItStartsAtItsTopAndScrolls() {
        let layout = ChatAboutLayout(size: CGSize(width: 402, height: 90), line: .fixed(width: 300, height: 36), words: [CGSize(width: 150, height: 18), CGSize(width: 200, height: 18)])
        XCTAssertEqual(layout.line.minY, 12)
        XCTAssertEqual(layout.contentHeight, 12 + 36 + 16 + 40 + 8 + 40 + 12)
        XCTAssertGreaterThan(layout.contentHeight, 90)
    }
}
