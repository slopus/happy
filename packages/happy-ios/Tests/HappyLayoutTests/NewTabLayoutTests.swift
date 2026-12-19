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

    func testTheBlockIsCentredBetweenTheBarAndTheRow() {
        let layout = NewTabLayout(width: 402, top: 116, composer: composer)
        XCTAssertTrue(layout.fits)
        XCTAssertEqual(layout.target, CGRect(x: 16, y: 729 - M.targetToComposer - M.targetHeight, width: 370, height: M.targetHeight))
        XCTAssertEqual(layout.block.width, 402 - 2 * M.side)
        XCTAssertEqual(layout.block.height, M.cardHeight + M.startsToSlot + M.slotHeight)
        let room = layout.target.minY - 116 - 2 * M.margin
        XCTAssertEqual(layout.block.minY, 116 + M.margin + ((room - layout.block.height) / 2).rounded(.down))
        XCTAssertEqual(layout.frame, CGRect(x: 0, y: layout.block.minY, width: 402, height: layout.target.maxY - layout.block.minY))
    }

    func testThreeCardsAcrossTheStartsAndTheGoToCards() {
        let layout = NewTabLayout(width: 402, top: 116, composer: composer)
        XCTAssertEqual(layout.starts, [
            CGRect(x: 0, y: 0, width: 118, height: M.cardHeight),
            CGRect(x: 126, y: 0, width: 118, height: M.cardHeight),
            CGRect(x: 252, y: 0, width: 118, height: M.cardHeight),
        ])
        XCTAssertEqual(layout.goTo, layout.starts)
        XCTAssertEqual(layout.slot, CGRect(x: 0, y: M.cardHeight + M.startsToSlot, width: 370, height: M.slotHeight))
        XCTAssertEqual(layout.field, CGRect(x: M.fieldInset, y: M.fieldInset, width: 370 - 2 * M.fieldInset, height: M.fieldHeight))
        XCTAssertEqual(layout.list.maxY, M.slotHeight)
    }

    func testShortOfRoomItStandsOverTheRowAndRunsUnderTheBar() {
        let up = CGRect(x: 8, y: 420, width: 386, height: 103)
        let layout = NewTabLayout(width: 402, top: 116, composer: up)
        XCTAssertFalse(layout.fits)
        XCTAssertEqual(layout.block.maxY, layout.target.minY - M.margin)
        XCTAssertEqual(layout.block.height, M.blockHeight)
    }

    func testAWideWindowHoldsTheBlockToItsMaxWidthInTheMiddle() {
        let layout = NewTabLayout(width: 1000, top: 80, composer: CGRect(x: 200, y: 700, width: 600, height: 100))
        XCTAssertEqual(layout.block.width, M.maxWidth)
        XCTAssertEqual(layout.block.midX, 500)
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
