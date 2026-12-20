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

    func testTheBlockIsCentredInTheAreaBetweenTheBarAndTheRow() {
        let layout = NewTabLayout(width: 402, top: 116, composer: composer)
        XCTAssertTrue(layout.fits)
        XCTAssertFalse(layout.scrolls)
        XCTAssertEqual(layout.target, CGRect(x: 16, y: 729 - M.targetToComposer - M.targetHeight, width: 370, height: M.targetHeight))
        XCTAssertEqual(layout.area, CGRect(x: 0, y: 116, width: 402, height: layout.target.minY - 116))
        XCTAssertEqual(layout.contentHeight, layout.area.height)
        XCTAssertEqual(layout.startsRow.width, 402 - 2 * M.side)
        let spare = layout.area.height - 2 * M.margin - M.blockHeight
        XCTAssertEqual(layout.startsRow.minY, M.margin + (spare / 2).rounded(.down))
        XCTAssertEqual(layout.slotClip.minY, layout.startsRow.minY + M.slotTop)
        XCTAssertEqual(layout.slotClip.height, M.slotHeight)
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
        XCTAssertEqual(layout.slot, CGRect(x: 0, y: 0, width: 370, height: M.slotHeight))
        XCTAssertEqual(layout.field, CGRect(x: M.fieldInset, y: M.fieldInset, width: 370 - 2 * M.fieldInset, height: M.fieldHeight))
        XCTAssertEqual(layout.list.maxY, M.slotHeight)
    }

    /// The layout with an area `room` high under a header whose foot is at 116.
    private func layout(room: CGFloat, finding: Bool = false, offset: CGFloat = 0) -> NewTabLayout {
        let y = 116 + room + M.targetHeight + M.targetToComposer
        return NewTabLayout(width: 402, top: 116, composer: CGRect(x: 8, y: y, width: 386, height: 103), finding: finding, offset: offset)
    }

    /// Where a part of the content is on screen, scrolled as the layout is.
    private func onScreen(_ rect: CGRect, _ layout: NewTabLayout) -> CGRect {
        rect.offsetBy(dx: 0, dy: layout.area.minY - layout.offset)
    }

    /// Short of room nothing is hidden: everything is in the content, which
    /// scrolls, and the area always reaches exactly from the bar to the row.
    func testShortOfRoomNothingIsHiddenItScrolls() {
        for room in stride(from: CGFloat(0), through: 600, by: 2) {
            for finding in [false, true] {
                let layout = layout(room: room, finding: finding)
                XCTAssertEqual(layout.area.minY, 116, "room \(room)")
                XCTAssertEqual(layout.area.maxY, layout.target.minY, "room \(room)")
                XCTAssertEqual(layout.scrolls, !layout.fits, "room \(room) finding \(finding)")
                XCTAssertEqual(layout.startsRow.height, M.cardHeight, "room \(room)")
                XCTAssertEqual(layout.starts.count, 3)
                // The Starts and the slot are whole in the content.
                for offset in [0, layout.maxOffset] {
                    let scrolled = layout.scrolled(to: offset)
                    XCTAssertGreaterThanOrEqual(scrolled.startsRow.minY, 0, "room \(room)")
                    XCTAssertLessThanOrEqual(scrolled.startsRow.maxY, scrolled.contentHeight, "room \(room)")
                    if !scrolled.pinsStarts {
                        XCTAssertLessThanOrEqual(scrolled.slotClip.maxY, scrolled.contentHeight, "room \(room)")
                        XCTAssertEqual(scrolled.slot.size, scrolled.slotClip.size, "room \(room)")
                    }
                }
                if !finding { XCTAssertEqual(layout.slot.height, M.slotHeight, "room \(room)") }
            }
        }
    }

    /// The Starts stay at the area's top while the slot scrolls under them.
    func testTheStartsArePinnedAndTheSlotScrollsUnderThem() {
        let room: CGFloat = 200
        let top = layout(room: room)
        XCTAssertTrue(top.pinsStarts)
        XCTAssertEqual(top.contentHeight, 2 * M.margin + M.blockHeight)
        XCTAssertEqual(top.maxOffset, top.contentHeight - room)
        XCTAssertFalse(top.fadesTop)
        XCTAssertTrue(top.fadesBottom)
        for offset in [0, 30, top.maxOffset] {
            let scrolled = top.scrolled(to: offset)
            XCTAssertEqual(onScreen(scrolled.startsRow, scrolled).minY, 116 + M.margin, "offset \(offset)")
            // The slot's clip starts under them and ends at the area's foot.
            XCTAssertEqual(onScreen(scrolled.slotClip, scrolled).minY, 116 + M.margin + M.slotTop, "offset \(offset)")
            XCTAssertEqual(onScreen(scrolled.slotClip, scrolled).maxY, scrolled.area.maxY, "offset \(offset)")
            // The slot moves as far as it is scrolled.
            XCTAssertEqual(scrolled.slot.minY, -offset, "offset \(offset)")
        }
        let bottom = top.scrolled(to: 1_000)
        XCTAssertEqual(bottom.offset, bottom.maxOffset)
        XCTAssertTrue(bottom.fadesTop)
        XCTAssertFalse(bottom.fadesBottom)
        // Scrolled to its end the slot's foot is a margin over the area's.
        XCTAssertEqual(bottom.slotClip.minY + bottom.slot.maxY, bottom.offset + room - M.margin)
    }

    /// With too little room even for the Starts and a row of the slot, the
    /// Starts scroll too.
    func testWithTooLittleRoomTheStartsScrollToo() {
        let short = layout(room: M.margin + M.slotTop + M.leastUnderStarts - 1)
        XCTAssertFalse(short.pinsStarts)
        let scrolled = short.scrolled(to: 60)
        XCTAssertEqual(onScreen(scrolled.startsRow, scrolled).minY, 116 + M.margin - 60)
        XCTAssertEqual(scrolled.slotClip.minY, M.margin + M.slotTop)
        XCTAssertEqual(scrolled.slot.minY, 0)
    }

    /// The finder typed into fills what the area leaves, its field showing
    /// whole and its list scrolling inside it, scrolled to the area's foot.
    func testTheFinderFillsTheAreaItsFieldShowing() {
        for room in stride(from: CGFloat(60), through: 2 * M.margin + M.blockHeight - 1, by: 3) {
            let layout = layout(room: room, finding: true).scrolled(to: .greatestFiniteMagnitude)
            XCTAssertFalse(layout.pinsStarts, "room \(room)")
            let field = onScreen(layout.field.offsetBy(dx: layout.slotClip.minX, dy: layout.slotClip.minY), layout)
            XCTAssertGreaterThanOrEqual(field.minY, layout.area.minY, "room \(room)")
            XCTAssertLessThanOrEqual(field.maxY, layout.area.maxY, "room \(room)")
            XCTAssertEqual(layout.list.maxY, max(layout.slot.height, layout.list.minY), "room \(room)")
            XCTAssertLessThanOrEqual(layout.slot.height, M.slotHeight)
        }
        // Room for the whole finder: it keeps its height; the Starts scroll away.
        let tall = layout(room: 2 * M.margin + M.slotHeight + 40, finding: true)
        XCTAssertEqual(tall.slot.height, M.slotHeight)
        XCTAssertEqual(tall.maxOffset, M.slotTop - 40)
    }

    /// With room for all of it, typing into the finder lays out as ever.
    func testWithRoomTheFinderLaysOutAsEver() {
        for room in [2 * M.margin + M.blockHeight, 2 * M.margin + M.blockHeight + 120] {
            XCTAssertEqual(layout(room: room, finding: true).startsRow, layout(room: room).startsRow)
            XCTAssertEqual(layout(room: room, finding: true).slotClip, layout(room: room).slotClip)
        }
    }

    /// Room by room nothing jumps on screen at the area's top.
    func testNothingJumpsAsTheRoomChanges() {
        for finding in [false, true] {
            var last = layout(room: 500, finding: finding).scrolled(to: finding ? .greatestFiniteMagnitude : 0)
            for room in stride(from: CGFloat(500), through: 170, by: -0.5) {
                let next = layout(room: room, finding: finding).scrolled(to: finding ? .greatestFiniteMagnitude : 0)
                XCTAssertLessThanOrEqual(abs(onScreen(next.startsRow, next).minY - onScreen(last.startsRow, last).minY), 2, "room \(room) finding \(finding)")
                XCTAssertLessThanOrEqual(abs(onScreen(next.slotClip, next).minY - onScreen(last.slotClip, last).minY), 2, "room \(room) finding \(finding)")
                last = next
            }
        }
    }

    /// Never above the header's foot nor into the row, at any room or
    /// scroll: the area is between the two and clips what it holds, and
    /// pinned Starts are whole in it.
    func testNothingEverGoesAboveTheHeaderOrIntoTheRow() {
        for y in stride(from: CGFloat(140), through: 800, by: 3) {
            for finding in [false, true] {
                let layout = NewTabLayout(width: 402, top: 116, composer: CGRect(x: 8, y: y, width: 386, height: 103), finding: finding)
                for offset in [0, layout.maxOffset / 2, layout.maxOffset] {
                    let scrolled = layout.scrolled(to: offset)
                    XCTAssertGreaterThanOrEqual(scrolled.area.minY, 116, "y \(y)")
                    // A row under the header leaves an empty area at the header's foot.
                    XCTAssertLessThanOrEqual(scrolled.area.maxY, max(116, scrolled.target.minY), "y \(y)")
                    if scrolled.pinsStarts {
                        let starts = onScreen(scrolled.startsRow, scrolled)
                        XCTAssertGreaterThanOrEqual(starts.minY, 116, "y \(y)")
                        XCTAssertLessThanOrEqual(starts.maxY, scrolled.area.maxY, "y \(y)")
                    }
                    if scrolled.fits {
                        XCTAssertGreaterThanOrEqual(onScreen(scrolled.startsRow, scrolled).minY, 116 + M.margin, "y \(y)")
                        XCTAssertLessThanOrEqual(onScreen(scrolled.slotClip, scrolled).maxY, scrolled.target.minY - M.margin, "y \(y)")
                    }
                }
            }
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
