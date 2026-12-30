import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for Happy Calls in a channel: a call's card in the
/// transcript, on its starter's side, and the strip under the header.
final class HappyCallLayoutTests: XCTestCase {
    /// Someone else's call: the card at the left, 12 in, 300 wide, the glyph
    /// and the two lines beside it, 12 inside the card.
    func testAnotherPersonsCallIsACardAtTheLeft() {
        let layout = HappyCallCardLayout(width: 390, own: false, title: CGSize(width: 120, height: 20), meta: CGSize(width: 90, height: 16), band: nil)
        XCTAssertEqual(HappyCallCardLayout.textWidth(width: 390), 230)
        XCTAssertEqual(layout.card, CGRect(x: 12, y: 6, width: 300, height: 60))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 72))
        XCTAssertEqual(layout.circle, CGRect(x: 24, y: 18, width: 36, height: 36))
        XCTAssertEqual(layout.glyph, CGRect(x: 33, y: 27, width: 18, height: 18))
        XCTAssertEqual(layout.title, CGRect(x: 70, y: 18, width: 120, height: 20))
        XCTAssertEqual(layout.meta, CGRect(x: 70, y: 38, width: 90, height: 16))
        XCTAssertNil(layout.separator)
        XCTAssertNil(layout.bandLabel)
    }

    /// The reader's own call, with its recording: at the right, and under a
    /// hairline a 40 row with the play glyph and its words.
    func testOwnCallWithARecordingIsAtTheRightWithItsBand() {
        let layout = HappyCallCardLayout(width: 390, own: true, title: CGSize(width: 100, height: 20), meta: CGSize(width: 60, height: 16),
                                         band: CGSize(width: 140, height: 18))
        XCTAssertEqual(layout.card, CGRect(x: 78, y: 6, width: 300, height: 97))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 109))
        XCTAssertEqual(layout.circle, CGRect(x: 90, y: 18, width: 36, height: 36))
        XCTAssertEqual(layout.title, CGRect(x: 136, y: 18, width: 100, height: 20))
        XCTAssertEqual(layout.separator, CGRect(x: 90, y: 62, width: 276, height: 1))
        XCTAssertEqual(layout.bandIcon, CGRect(x: 90, y: 73, width: 20, height: 20))
        XCTAssertEqual(layout.bandLabel, CGRect(x: 118, y: 74, width: 140, height: 18))
        XCTAssertEqual(layout.bandIcon.map { $0.maxY + 10 }, layout.card.maxY)
    }

    /// On a wide screen the card keeps to the content column.
    func testACardKeepsToTheColumn() {
        let layout = HappyCallCardLayout(width: 1000, maxWidth: 700, own: false, title: CGSize(width: 400, height: 20), meta: nil, band: nil)
        XCTAssertEqual(layout.card.minX, 162)
        XCTAssertEqual(layout.card.width, 300)
        XCTAssertEqual(layout.title.width, 230, "a long title is cut at the text width")
        XCTAssertEqual(layout.title.minY, 26, "one line is centred on the glyph")
    }

    /// The phone's own call: Recording and where it stands on the first line,
    /// the note under them, mute and hang-up at the right.
    func testTheStripHoldsTheBadgeTheStatusAndTwoButtons() {
        let buttons: [HappyCallStripLayout.Button] = [.round, .round]
        let widths = HappyCallStripLayout.textWidth(width: 390, badgeLabel: CGSize(width: 60, height: 16), buttons: buttons)
        XCTAssertEqual(widths.status, 161)
        XCTAssertEqual(widths.note, 254)
        let layout = HappyCallStripLayout(width: 390, top: 100, badgeLabel: CGSize(width: 60, height: 16), status: CGSize(width: 80, height: 18),
                                          note: CGSize(width: 200, height: 16), buttons: buttons)
        XCTAssertEqual(layout.card, CGRect(x: 12, y: 100, width: 366, height: 54))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 162))
        XCTAssertEqual(layout.badge, CGRect(x: 24, y: 108, width: 85, height: 20))
        XCTAssertEqual(layout.badgeDot, CGRect(x: 31, y: 115, width: 6, height: 6))
        XCTAssertEqual(layout.badgeLabel, CGRect(x: 42, y: 110, width: 60, height: 16))
        XCTAssertEqual(layout.status, CGRect(x: 117, y: 109, width: 80, height: 18))
        XCTAssertEqual(layout.note, CGRect(x: 24, y: 130, width: 200, height: 16))
        XCTAssertEqual(layout.buttons, [CGRect(x: 286, y: 109, width: 36, height: 36), CGRect(x: 330, y: 109, width: 36, height: 36)])
        XCTAssertEqual(layout.hits, [CGRect(x: 282, y: 105, width: 44, height: 44), CGRect(x: 326, y: 105, width: 44, height: 44)])
    }

    func testAgentStripReclaimsRecordingSpaceAndKeepsTheSameControls() {
        let buttons: [HappyCallStripLayout.Button] = [.round, .round]
        let widths = HappyCallStripLayout.textWidth(width: 390, badgeLabel: .zero, buttons: buttons)
        XCTAssertEqual(widths.status, widths.note)
        let layout = HappyCallStripLayout(width: 390, top: 100, badgeLabel: .zero, status: CGSize(width: 80, height: 18),
                                          note: CGSize(width: 200, height: 16), buttons: buttons)
        XCTAssertEqual(layout.badge, .zero)
        XCTAssertEqual(layout.badgeDot, .zero)
        XCTAssertEqual(layout.badgeLabel, .zero)
        XCTAssertEqual(layout.status.minX, 24)
        XCTAssertEqual(layout.hits, [CGRect(x: 282, y: 105, width: 44, height: 44), CGRect(x: 326, y: 105, width: 44, height: 44)])
    }

    /// A call to join: one line, and Join as a capsule its words 14 from its ends.
    func testAJoinStripHasALabelledButton() {
        let layout = HappyCallStripLayout(width: 390, top: 0, badgeLabel: CGSize(width: 60, height: 16), status: CGSize(width: 120, height: 18),
                                          note: nil, buttons: [.labelled(CGSize(width: 30, height: 18))])
        XCTAssertEqual(layout.card, CGRect(x: 12, y: 0, width: 366, height: 52))
        XCTAssertEqual(layout.buttons, [CGRect(x: 308, y: 8, width: 58, height: 36)])
        XCTAssertEqual(layout.hits, [CGRect(x: 308, y: 4, width: 58, height: 44)])
        XCTAssertNil(layout.note)
        XCTAssertEqual(layout.status.minY, 17)
    }
}
