import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// The New Tab page's cards over new work's composer: Thread, Channel and
/// DM over a slot of one fixed size, and the "In:"/"To:" row right over the
/// composer. Nothing here depends on which Start is picked, so a switch
/// moves nothing.
final class NewTabLayoutTests: XCTestCase {
    private typealias M = NewTabLayout.Metrics
    private let composer = CGRect(x: 8, y: 729, width: 386, height: 103)

    func testTheBlockStandsAtTheFootOfTheAreaJustOverTheRow() {
        let layout = NewTabLayout(width: 402, top: 116, composer: composer)
        XCTAssertTrue(layout.fits)
        XCTAssertFalse(layout.scrolls)
        XCTAssertEqual(layout.target, CGRect(x: 16, y: 729 - M.targetToComposer - M.targetHeight, width: 370, height: M.targetHeight))
        XCTAssertEqual(layout.area, CGRect(x: 0, y: 116, width: 402, height: layout.target.minY - 116))
        XCTAssertEqual(layout.contentHeight, layout.area.height)
        XCTAssertEqual(layout.startsRow.width, 402 - 2 * M.side)
        XCTAssertEqual(layout.slot.maxY, layout.area.height - M.margin)
        XCTAssertEqual(layout.slot.minY, layout.startsRow.minY + M.slotTop)
        XCTAssertEqual(layout.slot.height, M.slotHeight)
        XCTAssertEqual(layout.frame, CGRect(x: 0, y: 116, width: 402, height: layout.target.maxY - 116))
    }

    func testThreeCardsAcrossTheStartsAndNineGoToCards() {
        let layout = NewTabLayout(width: 402, top: 116, composer: composer)
        XCTAssertEqual(layout.starts, [
            CGRect(x: 0, y: 0, width: 118, height: M.cardHeight),
            CGRect(x: 126, y: 0, width: 118, height: M.cardHeight),
            CGRect(x: 252, y: 0, width: 118, height: M.cardHeight),
        ])
        // Nine Go to cards, three rows of three, in a slot of three cards' height.
        XCTAssertEqual(M.slotHeight, 3 * M.cardHeight + 2 * M.cardGap)
        XCTAssertEqual(layout.goTo.count, 9)
        XCTAssertEqual(Array(layout.goTo[0..<3]), layout.starts)
        XCTAssertEqual(Array(layout.goTo[3..<6]), layout.starts.map { $0.offsetBy(dx: 0, dy: M.cardHeight + M.cardGap) })
        XCTAssertEqual(Array(layout.goTo[6..<9]), layout.starts.map { $0.offsetBy(dx: 0, dy: 2 * (M.cardHeight + M.cardGap)) })
        XCTAssertEqual(layout.goTo[8].maxY, M.slotHeight)
        XCTAssertEqual(layout.slot.size, CGSize(width: 370, height: M.slotHeight))
        XCTAssertEqual(layout.field, CGRect(x: M.fieldInset, y: M.fieldInset, width: 370 - 2 * M.fieldInset, height: M.fieldHeight))
        XCTAssertEqual(layout.list.maxY, M.slotHeight)
    }

    /// The layout with an area `room` high under a header whose foot is at 116.
    private func layout(room: CGFloat, finding: Bool = false) -> NewTabLayout {
        let y = 116 + room + M.targetHeight + M.targetToComposer
        return NewTabLayout(width: 402, top: 116, composer: CGRect(x: 8, y: y, width: 386, height: 103), finding: finding)
    }

    /// Short of room nothing is hidden: the whole block lies top to bottom
    /// in the content, the Starts first, and scrolls as one.
    func testShortOfRoomTheWholeBlockScrollsAsOne() {
        for room in stride(from: CGFloat(0), through: 600, by: 2) {
            for finding in [false, true] {
                let layout = layout(room: room, finding: finding)
                XCTAssertEqual(layout.area.minY, 116, "room \(room)")
                XCTAssertEqual(layout.area.maxY, max(116, layout.target.minY), "room \(room)")
                XCTAssertEqual(layout.scrolls, !layout.fits, "room \(room) finding \(finding)")
                XCTAssertEqual(layout.startsRow.height, M.cardHeight)
                XCTAssertEqual(layout.slot.minY, layout.startsRow.minY + M.slotTop, "room \(room)")
                XCTAssertGreaterThanOrEqual(layout.startsRow.minY, 0, "room \(room)")
                if !layout.fits {
                    // Top to bottom, from the top: the Starts show first.
                    XCTAssertEqual(layout.startsRow.minY, M.margin, "room \(room)")
                    XCTAssertEqual(layout.contentHeight, layout.slot.maxY + M.margin, "room \(room)")
                }
                if !finding { XCTAssertEqual(layout.slot.height, M.slotHeight, "room \(room)") }
            }
        }
    }

    /// Thread shows no row: short of room its scroll view runs on over the
    /// row's room to the composer, while what lies in it stays where it
    /// is for Channel and DM, so switching moves nothing; with room it is
    /// all as theirs.
    func testShortOfRoomThreadScrollsOverTheRowsRoom() {
        for y in stride(from: CGFloat(140), through: 800, by: 3) {
            let composer = CGRect(x: 8, y: y, width: 386, height: 103)
            let thread = NewTabLayout(width: 402, top: 116, composer: composer, row: false)
            let channel = NewTabLayout(width: 402, top: 116, composer: composer)
            XCTAssertEqual(thread.fits, channel.fits, "y \(y)")
            XCTAssertEqual(thread.startsRow, channel.startsRow, "y \(y)")
            XCTAssertEqual(thread.slot, channel.slot, "y \(y)")
            XCTAssertEqual(thread.frame, channel.frame, "y \(y)")
            if channel.fits {
                XCTAssertEqual(thread, channel, "y \(y)")
            } else {
                XCTAssertEqual(thread.area.maxY, max(116, thread.target.maxY), "y \(y)")
                XCTAssertLessThanOrEqual(thread.area.maxY, composer.minY - M.targetToComposer)
                XCTAssertLessThanOrEqual(thread.maxOffset, channel.maxOffset, "y \(y)")
            }
        }
    }

    /// The finder typed into fills what the room leaves under the Starts:
    /// scrolled to the end, its field shows whole.
    func testTheFinderFillsTheRoomItsFieldShowingAtTheEnd() {
        for room in stride(from: CGFloat(60), through: 2 * M.margin + M.blockHeight - 1, by: 3) {
            let layout = layout(room: room, finding: true)
            let field = layout.field.offsetBy(dx: layout.slot.minX, dy: layout.slot.minY - layout.maxOffset)
            XCTAssertGreaterThanOrEqual(field.minY, 0, "room \(room)")
            XCTAssertLessThanOrEqual(field.maxY, layout.area.height, "room \(room)")
            XCTAssertLessThanOrEqual(layout.slot.height, M.slotHeight)
        }
    }

    /// With room for all of it, typing into the finder lays out as ever.
    func testWithRoomTheFinderLaysOutAsEver() {
        for room in [2 * M.margin + M.blockHeight, 2 * M.margin + M.blockHeight + 120] {
            XCTAssertEqual(layout(room: room, finding: true), layout(room: room))
        }
    }

    /// Never above the header's foot nor into the row: the scroll view is
    /// between the two and clips its content; with room, the block is in it.
    func testNothingEverGoesAboveTheHeaderOrIntoTheRow() {
        for y in stride(from: CGFloat(140), through: 800, by: 3) {
            for finding in [false, true] {
                let layout = NewTabLayout(width: 402, top: 116, composer: CGRect(x: 8, y: y, width: 386, height: 103), finding: finding)
                XCTAssertEqual(layout.area.minY, 116, "y \(y)")
                XCTAssertLessThanOrEqual(layout.area.maxY, max(116, layout.target.minY), "y \(y)")
                if layout.fits {
                    XCTAssertGreaterThanOrEqual(layout.area.minY + layout.startsRow.minY, 116 + M.margin, "y \(y)")
                    XCTAssertLessThanOrEqual(layout.area.minY + layout.slot.maxY, layout.target.minY - M.margin, "y \(y)")
                }
            }
        }
    }

    /// A narrow window (an iPad's Slide Over or a third of its Split View)
    /// keeps three cards across, inside its sides.
    func testANarrowWindowKeepsThreeCardsAcrossInsideIt() {
        for width in [CGFloat(320), 375, 438, 507] {
            let layout = NewTabLayout(width: width, top: 80, composer: CGRect(x: 8, y: 900, width: width - 16, height: 100))
            XCTAssertEqual(layout.startsRow.minX, M.side, "width \(width)")
            XCTAssertEqual(layout.startsRow.maxX, width - M.side, "width \(width)")
            XCTAssertEqual(layout.starts.count, 3)
            XCTAssertGreaterThan(layout.starts[0].width, 80, "width \(width)")
            XCTAssertLessThanOrEqual(layout.goTo[5].maxX, layout.startsRow.width, "width \(width)")
        }
    }

    func testAWideWindowHoldsTheBlockToItsMaxWidthInTheMiddle() {
        let layout = NewTabLayout(width: 1000, top: 80, composer: CGRect(x: 200, y: 700, width: 600, height: 100))
        XCTAssertEqual(layout.startsRow.width, M.maxWidth)
        XCTAssertEqual(layout.startsRow.midX, 500)
        XCTAssertEqual(layout.target.minX, 200)
        XCTAssertEqual(layout.target.width, 600)
    }

    func testACardKeepsTwoLinesOfItsDetailWhateverItSays() {
        let one = NewTabLayout.card(size: CGSize(width: 118, height: M.cardHeight), nameHeight: 18, detailLine: 15, detailFits: 15)
        let two = NewTabLayout.card(size: CGSize(width: 118, height: M.cardHeight), nameHeight: 18, detailLine: 15, detailFits: 30)
        XCTAssertEqual(one.icon, two.icon)
        XCTAssertEqual(one.name, two.name)
        XCTAssertEqual(one.icon.size, CGSize(width: M.cardIcon, height: M.cardIcon))
        XCTAssertEqual(one.detail.height, 15)
        XCTAssertEqual(two.detail.height, 30)
        XCTAssertLessThanOrEqual(two.detail.maxY, M.cardHeight)
    }

    func testTheRowPutsItsLabelSendAndValueBetween() {
        let parts = NewTabLayout.target(size: CGSize(width: 370, height: 36), label: 20, send: 40)
        XCTAssertEqual(parts.label, CGRect(x: M.targetSide, y: 0, width: 20, height: 36))
        XCTAssertEqual(parts.send, CGRect(x: 370 - M.targetSide - 40, y: 0, width: 40, height: 36))
        XCTAssertEqual(parts.value.minX, parts.label.maxX + M.labelToValue)
        XCTAssertEqual(parts.value.maxX, parts.send.minX - M.valueToSend)
    }
}
