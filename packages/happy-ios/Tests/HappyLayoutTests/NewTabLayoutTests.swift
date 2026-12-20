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
        // Six Go to cards, two rows of three, in a slot of two cards' height.
        XCTAssertEqual(M.slotHeight, 2 * M.cardHeight + M.cardGap)
        XCTAssertEqual(layout.goTo.count, 6)
        XCTAssertEqual(Array(layout.goTo[0..<3]), layout.starts)
        XCTAssertEqual(Array(layout.goTo[3..<6]), layout.starts.map { $0.offsetBy(dx: 0, dy: M.cardHeight + M.cardGap) })
        XCTAssertEqual(layout.goTo[5].maxY, M.slotHeight)
        XCTAssertEqual(layout.startsClip, CGRect(x: 0, y: 0, width: 370, height: M.cardHeight))
        XCTAssertEqual(layout.slotClip, CGRect(x: 0, y: M.cardHeight + M.startsToSlot, width: 370, height: M.slotHeight))
        XCTAssertEqual(layout.slot, CGRect(x: 0, y: 0, width: 370, height: M.slotHeight))
        XCTAssertEqual(layout.field, CGRect(x: M.fieldInset, y: M.fieldInset, width: 370 - 2 * M.fieldInset, height: M.fieldHeight))
        XCTAssertEqual(layout.list.maxY, M.slotHeight)
        XCTAssertEqual(layout.startsShown, 1)
        XCTAssertEqual(layout.slotShown, 1)
    }

    /// The layout with `room` between the bar's margin and the row's, under
    /// a header whose foot is at 116.
    private func layout(room: CGFloat, finding: CGFloat = 0) -> NewTabLayout {
        let y = 116 + M.margin + room + M.margin + M.targetHeight + M.targetToComposer
        return NewTabLayout(width: 402, top: 116, composer: CGRect(x: 8, y: y, width: 386, height: 103), finding: finding)
    }

    /// The slot fades over `fade` points of room as the room drops under
    /// the whole block, the Starts over as many under their own height:
    /// a keyboard half way there is a part half faded.
    func testThePartsFadeWithTheRoomTheSlotFirst() {
        let whole = M.blockHeight
        let cases: [(room: CGFloat, starts: CGFloat, slot: CGFloat)] = [
            (whole + 200, 1, 1),
            (whole, 1, 1),
            (whole - M.fade / 4, 1, 0.75),
            (whole - M.fade / 2, 1, 0.5),
            (whole - M.fade, 1, 0),
            (M.cardHeight + M.fade, 1, 0),
            (M.cardHeight + M.fade / 2, 0.5, 0),
            (M.cardHeight, 0, 0),
            (40, 0, 0),
            (-30, 0, 0),
        ]
        for (room, starts, slot) in cases {
            let layout = layout(room: room)
            XCTAssertEqual(layout.startsShown, starts, accuracy: 0.0001, "room \(room)")
            XCTAssertEqual(layout.slotShown, slot, accuracy: 0.0001, "room \(room)")
            XCTAssertEqual(layout.showsStarts, starts >= M.touchable, "room \(room)")
            XCTAssertEqual(layout.showsSlot, slot >= M.touchable, "room \(room)")
        }
    }

    /// Short of room the block stands under the bar and the row covers
    /// the slot from below as it rises: the Starts don't move.
    func testShortOfRoomTheBlockStandsUnderTheBarAndTheRowCoversTheSlot() {
        let layout = layout(room: M.blockHeight - M.fade / 2)
        XCTAssertFalse(layout.fits)
        XCTAssertEqual(layout.block.minY, 116 + M.margin)
        XCTAssertEqual(layout.block.maxY, layout.target.minY - M.margin)
        XCTAssertEqual(layout.startsClip.height, M.cardHeight)
        XCTAssertEqual(layout.slotClip.maxY, layout.block.height)
        XCTAssertEqual(layout.slotClip.height, M.slotHeight - M.fade / 2)
        XCTAssertEqual(layout.slot.height, M.slotHeight)
        let none = self.layout(room: 30)
        XCTAssertEqual(none.startsShown, 0)
        XCTAssertEqual(none.startsClip.height, 30)
        XCTAssertEqual(none.slotClip.height, 0)
    }

    /// The finder being typed into stays: its list shortens to a row, the
    /// Starts fade, it rises into their room, and it goes last.
    func testTheFinderBeingTypedIntoStaysAndTheStartsGoFirst() {
        let startsRoom = M.cardHeight + M.startsToSlot
        let least = startsRoom + M.leastFinder
        let cases: [(room: CGFloat, starts: CGFloat, slotTop: CGFloat, slot: CGFloat)] = [
            (M.blockHeight, 1, startsRoom, 1),
            (least + M.fade, 1, startsRoom, 1),
            (least + M.fade / 2, 0.5, startsRoom, 1),
            (least, 0, startsRoom, 1),
            (least - M.fade / 2, 0, startsRoom / 2, 1),
            (least - M.fade, 0, 0, 1),
            (M.leastField + M.fade / 2, 0, 0, 0.5),
            (M.leastField, 0, 0, 0),
        ]
        for (room, starts, slotTop, slot) in cases {
            let layout = layout(room: room, finding: 1)
            XCTAssertEqual(layout.startsShown, starts, accuracy: 0.0001, "room \(room)")
            XCTAssertEqual(layout.slotShown, slot, accuracy: 0.0001, "room \(room)")
            XCTAssertEqual(layout.slotClip.minY, slotTop, accuracy: 0.0001, "room \(room)")
            XCTAssertEqual(layout.slotClip.maxY, min(layout.block.height, slotTop + M.slotHeight), accuracy: 0.0001, "room \(room)")
            XCTAssertEqual(layout.slot, CGRect(origin: .zero, size: layout.slotClip.size), "room \(room)")
            XCTAssertEqual(layout.list.maxY, max(layout.slot.height, layout.list.minY), "room \(room)")
        }
        // Its list shortens before the Starts go.
        let both = layout(room: least + M.fade + 20, finding: 1)
        XCTAssertEqual(both.startsShown, 1)
        XCTAssertEqual(both.slot.height, M.leastFinder + M.fade + 20)
    }

    /// With room for all of it, typing into the finder or not lays out alike:
    /// the finder taking the keyboard moves nothing until the keyboard does.
    func testWithRoomTheFinderLaysOutAsEver() {
        for room in [M.blockHeight, M.blockHeight + 120] {
            XCTAssertEqual(layout(room: room, finding: 1), layout(room: room, finding: 0))
            XCTAssertEqual(layout(room: room, finding: 0.4), layout(room: room, finding: 0))
        }
    }

    /// Room by room, and from typing to finding, nothing jumps: a point
    /// of room moves a part's fade at most a point's worth and its clip at
    /// most a few points.
    func testNothingJumpsAsTheRoomChanges() {
        for finding in [CGFloat(0), 0.5, 1] {
            var last = layout(room: 400, finding: finding)
            for room in stride(from: CGFloat(400), through: -40, by: -0.5) {
                let next = layout(room: room, finding: finding)
                XCTAssertLessThanOrEqual(abs(next.startsShown - last.startsShown), 0.5 / M.fade + 0.0001, "room \(room) finding \(finding)")
                XCTAssertLessThanOrEqual(abs(next.slotShown - last.slotShown), 0.5 / M.fade + 0.0001, "room \(room) finding \(finding)")
                for (a, b) in [(next.startsClip, last.startsClip), (next.slotClip, last.slotClip), (next.block, last.block)] {
                    XCTAssertLessThanOrEqual(abs(a.minY - b.minY), 2, "room \(room) finding \(finding)")
                    XCTAssertLessThanOrEqual(abs(a.maxY - b.maxY), 2, "room \(room) finding \(finding)")
                }
                last = next
            }
        }
        for room in [CGFloat(120), 180, 230, 270] {
            var last = layout(room: room, finding: 0)
            for step in 1...20 {
                let next = layout(room: room, finding: CGFloat(step) / 20)
                XCTAssertLessThanOrEqual(abs(next.startsShown - last.startsShown), 0.05 + 0.0001, "room \(room)")
                XCTAssertLessThanOrEqual(abs(next.slotShown - last.slotShown), 0.05 + 0.0001, "room \(room)")
                XCTAssertLessThanOrEqual(abs(next.slotClip.minY - last.slotClip.minY), 6, "room \(room)")
                last = next
            }
        }
    }

    /// Never above the header's foot nor into the row, however little room
    /// there is, typing or finding or between: what is drawn is in its
    /// clip, and every clip is between the two.
    func testNothingEverGoesAboveTheHeaderOrIntoTheRow() {
        for y in stride(from: CGFloat(140), through: 800, by: 3) {
            for finding in [CGFloat(0), 0.3, 1] {
                let layout = NewTabLayout(width: 402, top: 116, composer: CGRect(x: 8, y: y, width: 386, height: 103), finding: finding)
                XCTAssertGreaterThanOrEqual(layout.block.minY, 116, "y \(y) finding \(finding)")
                for (clip, shown) in [(layout.startsClip, layout.startsShown), (layout.slotClip, layout.slotShown)] where shown > 0 && clip.height > 0 {
                    let drawn = clip.offsetBy(dx: layout.block.minX, dy: layout.block.minY)
                    XCTAssertGreaterThanOrEqual(drawn.minY, 116 + M.margin, "y \(y) finding \(finding)")
                    XCTAssertLessThanOrEqual(drawn.maxY, layout.target.minY - M.margin + 0.0001, "y \(y) finding \(finding)")
                }
                // The Starts fade out before the row would cut into them.
                if layout.startsShown > 0 { XCTAssertEqual(layout.startsClip.height, M.cardHeight, "y \(y) finding \(finding)") }
            }
        }
    }

    func testAFadedPartIsSlightlySmaller() {
        XCTAssertEqual(NewTabLayout.scale(shown: 1), 1)
        XCTAssertEqual(NewTabLayout.scale(shown: 0), M.fadedScale)
        XCTAssertEqual(NewTabLayout.scale(shown: 0.5), 1 - (1 - M.fadedScale) / 2, accuracy: 0.0001)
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
