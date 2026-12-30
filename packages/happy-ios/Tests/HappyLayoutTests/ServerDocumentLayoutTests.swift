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
    private let pad = SidePanelLayout.Room(size: CGSize(width: 874, height: 834))
    // An iPhone Duo open on its side, as its simulator says: the system bar
    // up its right edge, and the hinge's strip with 20 at each side of the crease.
    private let duo = SidePanelLayout.Room(size: CGSize(width: 951, height: 669), right: 84, hinge: 455.5 ... 495.5)

    private func bent(_ room: SidePanelLayout.Room) -> SidePanelLayout.Room {
        var room = room
        room.bent = true
        return room
    }

    /// Its system bar on the left.
    private var mirrored: SidePanelLayout.Room {
        .init(size: duo.size, left: 84, hinge: duo.hinge, rightToLeft: true)
    }

    func testTheSidebarStandsBesideTheContent() {
        let open = SidePanelLayout(pad, open: true, displayScale: 2)
        XCTAssertEqual(open.content, CGRect(x: 0, y: 0, width: 534, height: 834))
        XCTAssertEqual(open.panel, CGRect(x: 534, y: 0, width: 340, height: 834))
        XCTAssertEqual(open.hairline, CGRect(x: 0, y: 0, width: 0.5, height: 834))
        let closed = SidePanelLayout(pad, open: false, displayScale: 2)
        XCTAssertEqual(closed.content, CGRect(x: 0, y: 0, width: 874, height: 834))
        XCTAssertEqual(closed.panel, CGRect(x: 874, y: 0, width: 340, height: 834))
        XCTAssertEqual(SidePanelLayout.panelWidth(1100), 367)
        XCTAssertEqual(SidePanelLayout.panelWidth(1376), 400)
    }

    func testTheSidebarOpensOverContentThatHasNoRoomBesideIt() {
        func fits(_ width: CGFloat, _ regular: Bool = true) -> Bool { SidePanelLayout.fits(.init(size: CGSize(width: width, height: 800)), isRegularWidth: regular) }
        XCTAssertFalse(fits(402, false))
        XCTAssertFalse(fits(956, false), "a phone on its side")
        XCTAssertFalse(fits(494), "beside home in portrait")
        XCTAssertFalse(fits(699))
        XCTAssertTrue(fits(700))
        XCTAssertTrue(fits(744), "a small iPad upright")
        XCTAssertTrue(SidePanelLayout.fits(duo, isRegularWidth: true))
        XCTAssertFalse(SidePanelLayout.fits(.init(size: CGSize(width: 669, height: 951)), isRegularWidth: true), "a Duo upright")
        XCTAssertFalse(SidePanelLayout.fits(.init(size: CGSize(width: 780, height: 669), right: 84), isRegularWidth: true), "the system's edge is no room")
    }

    func testTheSidebarIsAsWideAsItWasDrawnWithinWhatBothNeed() {
        XCTAssertEqual(SidePanelLayout.widths(pad), 340 ... 514)
        XCTAssertEqual(SidePanelLayout.width(420, in: pad), 420)
        XCTAssertEqual(SidePanelLayout.width(100, in: pad), 340)
        XCTAssertEqual(SidePanelLayout.width(2000, in: pad), 514, "the content keeps 360")
        // Kept from a wider window, held again in a narrower one.
        XCTAssertEqual(SidePanelLayout.width(700, in: .init(size: CGSize(width: 1376, height: 1032))), 700)
        XCTAssertEqual(SidePanelLayout.width(700, in: .init(size: CGSize(width: 740, height: 1032))), 380)
        let drawn = SidePanelLayout(pad, open: true, wanted: 420, displayScale: 2)
        XCTAssertEqual(drawn.content.width, 454)
        XCTAssertEqual(drawn.panel, CGRect(x: 454, y: 0, width: 420, height: 834))
    }

    func testRightToLeftItStandsAtTheLeft() {
        var room = pad
        room.rightToLeft = true
        let open = SidePanelLayout(room, open: true, displayScale: 2)
        XCTAssertEqual(open.content, CGRect(x: 340, y: 0, width: 534, height: 834))
        XCTAssertEqual(open.panel, CGRect(x: 0, y: 0, width: 340, height: 834))
        XCTAssertEqual(open.hairline, CGRect(x: 339.5, y: 0, width: 0.5, height: 834))
        let closed = SidePanelLayout(room, open: false, displayScale: 2)
        XCTAssertEqual(closed.content, CGRect(x: 0, y: 0, width: 874, height: 834))
        XCTAssertEqual(closed.panel.maxX, 0)
        XCTAssertEqual(SidePanelLayout(mirrored, open: true, displayScale: 3).panel, CGRect(x: 0, y: 0, width: 455.5, height: 669))
    }

    func testOnAnOpenDuoItStartsAtTheHingeAndBendingMovesNothing() {
        let flat = SidePanelLayout(duo, open: true, displayScale: 3)
        XCTAssertEqual(flat.width, 371.5, "a phone's width beside the system bar")
        XCTAssertEqual(flat.content, CGRect(x: 0, y: 0, width: 495.5, height: 669))
        XCTAssertEqual(flat.panel, CGRect(x: 495.5, y: 0, width: 455.5, height: 669))
        let half = SidePanelLayout(bent(duo), open: true, displayScale: 3)
        XCTAssertEqual(half.panel, flat.panel)
        XCTAssertEqual(half.content, CGRect(x: 0, y: 0, width: 455.5, height: 669), "nothing across the hinge")
        XCTAssertEqual(SidePanelLayout(bent(mirrored), open: true, displayScale: 3).content, CGRect(x: 495.5, y: 0, width: 455.5, height: 669))
        XCTAssertEqual(SidePanelLayout(bent(duo), open: false, displayScale: 3).content.width, 951)
    }

    func testTheLineIsNeverUnderTheHinge() {
        XCTAssertEqual(SidePanelLayout.widths(duo), 340 ... 507)
        for wanted in stride(from: CGFloat(300), through: 520, by: 1) {
            for room in [duo, mirrored] {
                let panel = SidePanelLayout(room, open: true, wanted: wanted, displayScale: 3).panel
                let line = room.rightToLeft ? panel.maxX : panel.minX
                XCTAssertFalse(line > 455.5 && line < 495.5, "\(wanted): \(line)")
            }
        }
        XCTAssertEqual(SidePanelLayout.width(380, in: duo), 371.5, "the nearer side")
        XCTAssertEqual(SidePanelLayout.width(405, in: duo), 411.5)
        // Half open there is one place for it, whatever was drawn.
        XCTAssertEqual(SidePanelLayout.width(330, in: bent(duo)), 371.5)
        XCTAssertEqual(SidePanelLayout.width(450, in: bent(duo)), 371.5)
    }

    func testTheContentKeepsTheEdgeThePanelIsNotAt() {
        XCTAssertEqual(SidePanelLayout.contentSides(left: 10, right: 84, open: true, rightToLeft: false).right, 0)
        XCTAssertEqual(SidePanelLayout.contentSides(left: 10, right: 84, open: true, rightToLeft: false).left, 10)
        XCTAssertEqual(SidePanelLayout.contentSides(left: 84, right: 10, open: true, rightToLeft: true).left, 0)
        XCTAssertEqual(SidePanelLayout.contentSides(left: 10, right: 84, open: false, rightToLeft: false).right, 84)
    }

    func testAFingerHasRoomToTakeTheLine() {
        let middle = PanelDividerLayout(line: 534, height: 834)
        XCTAssertEqual(middle.touch, CGRect(x: 512, y: 0, width: 44, height: 834))
        XCTAssertEqual(middle.tap, CGRect(x: 522, y: 0, width: 24, height: 834))
        XCTAssertEqual(PanelDividerLayout(line: 340, height: 834, after: 0).touch, CGRect(x: 296, y: 0, width: 44, height: 834), "a swipe back starts past it")
        XCTAssertEqual(PanelDividerLayout(line: 495.5, height: 669, hinge: 455.5 ... 495.5).touch, CGRect(x: 495.5, y: 0, width: 44, height: 669))
        XCTAssertEqual(PanelDividerLayout(line: 455.5, height: 669, hinge: 455.5 ... 495.5).touch.maxX, 455.5)
        XCTAssertEqual(PanelDividerLayout(line: 495.5, height: 669, hinge: 455.5 ... 495.5).tap, CGRect(x: 495.5, y: 0, width: 24, height: 669), "as wide to tap beside a hinge")
        XCTAssertEqual(PanelDividerLayout(line: 455.5, height: 669, hinge: 455.5 ... 495.5).tap, CGRect(x: 431.5, y: 0, width: 24, height: 669))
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
