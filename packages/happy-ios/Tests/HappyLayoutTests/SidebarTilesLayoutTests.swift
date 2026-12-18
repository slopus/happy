import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// The new sidebar's icons widget: four tiles to a line across a card's
/// width, as many lines as it takes, standing on the ground between the
/// cards; and where something carried over them lands.
final class SidebarTilesLayoutTests: XCTestCase {
    func testFourTilesToALineAsWideAsACard() {
        let frames = SidebarTilesLayout.frames(count: 5, box: CGRect(x: 16, y: 100, width: 358, height: 112), scale: 3)
        // 83.5 wide, on whole pixels: each edge rounds on its own.
        let expected = [
            CGRect(x: 16, y: 100, width: 299.0 / 3 - 16, height: 52),
            CGRect(x: 323.0 / 3, y: 100, width: 191 - 323.0 / 3, height: 52),
            CGRect(x: 199, y: 100, width: 848.0 / 3 - 199, height: 52),
            CGRect(x: 872.0 / 3, y: 100, width: 374 - 872.0 / 3, height: 52),
            CGRect(x: 16, y: 160, width: 299.0 / 3 - 16, height: 52),
        ]
        XCTAssertEqual(frames.count, expected.count)
        for (frame, want) in zip(frames, expected) {
            XCTAssertEqual(frame.minX, want.minX, accuracy: 0.0001)
            XCTAssertEqual(frame.minY, want.minY, accuracy: 0.0001)
            XCTAssertEqual(frame.width, want.width, accuracy: 0.0001)
            XCTAssertEqual(frame.height, want.height, accuracy: 0.0001)
        }
        XCTAssertEqual(frames[3].maxX, 374, accuracy: 0.0001, "the last column ends at the card's edge")
    }

    func testAsTallAsItsLinesWithOneAtLeast() {
        XCTAssertEqual(SidebarTilesLayout.height(count: 0), 52)
        XCTAssertEqual(SidebarTilesLayout.height(count: 4), 52)
        XCTAssertEqual(SidebarTilesLayout.height(count: 5), 112)
        XCTAssertEqual(SidebarTilesLayout.height(count: 9), 172)
    }

    func testTheMarkStandsInTheMiddleAndTheBadgeInTheCorner() {
        let tile = CGRect(x: 0, y: 0, width: 84, height: 52)
        XCTAssertEqual(SidebarTilesLayout.mark(in: tile.offsetBy(dx: 16, dy: 100)), CGRect(x: 44, y: 112, width: 28, height: 28))
        let side = Metrics.trailing
        XCTAssertEqual(SidebarTilesLayout.badge(in: tile), CGRect(x: 80 - side, y: 4, width: side, height: side))
        XCTAssertEqual(SidebarTilesLayout.centered(CGSize(width: 6, height: 6), in: CGRect(x: 10, y: 10, width: 20, height: 20)), CGRect(x: 17, y: 17, width: 6, height: 6))
    }

    /// In reading order on the line under it: after every tile whose
    /// middle it is past; above the first line, on it, below the last, on it.
    func testACarriedThingLandsBesideTheNearestTile() {
        let frames = SidebarTilesLayout.frames(count: 6, box: CGRect(x: 0, y: 0, width: 352, height: 112), scale: 1)
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 10, y: 26), frames: frames), 0)
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 70, y: 26), frames: frames), 1)
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 340, y: 20), frames: frames), 4)
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 100, y: 86), frames: frames), 5)
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 300, y: 86), frames: frames), 6)
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 40, y: 400), frames: frames), 4, "below the tiles: on the last line")
        XCTAssertEqual(SidebarTilesLayout.place(center: CGPoint(x: 200, y: -40), frames: frames), 2, "above the tiles: on the first line")
        XCTAssertEqual(SidebarTilesLayout.place(center: .zero, frames: []), 0)
    }

    func testATileIsFoundUnderAFinger() {
        let frames = SidebarTilesLayout.frames(count: 3, box: CGRect(x: 0, y: 0, width: 352, height: 52), scale: 1)
        XCTAssertEqual(SidebarTilesLayout.index(at: CGPoint(x: 100, y: 20), frames: frames), 1)
        XCTAssertNil(SidebarTilesLayout.index(at: CGPoint(x: 86, y: 20), frames: frames), "the gap between two tiles")
        XCTAssertNil(SidebarTilesLayout.index(at: CGPoint(x: 300, y: 20), frames: frames), "past the last tile")
    }

    /// In the grouped list the tiles stand on the ground: no card, no
    /// cell, the cards before and after them a card's gap away.
    func testTilesStandBetweenCardsOnTheGround() {
        typealias G = GroupedSidebarMetrics
        let rows: [SidebarLayout.Row] = [
            SidebarLayout.Row(kind: .row),
            SidebarLayout.Row(kind: .separator),
            SidebarLayout.Row(kind: .tiles, tileCount: 5),
            SidebarLayout.Row(kind: .separator),
            SidebarLayout.Row(kind: .row),
        ]
        let result = SidebarLayout.layout(rows, width: 390, top: G.contentTop, bottom: G.contentBottom, scale: 3, style: .grouped)
        let rowHeight = SidebarLayout.height(.row)
        let tilesTop = G.contentTop + rowHeight + G.cardGap
        XCTAssertEqual(result.frames[2].box, CGRect(x: 16, y: tilesTop, width: 358, height: 112))
        XCTAssertNil(result.frames[2].cell)
        XCTAssertEqual(result.frames[2].tiles.count, 5)
        XCTAssertEqual(result.frames[2].tiles[4].minY, tilesTop + 60)
        XCTAssertEqual(result.frames[4].box.minY, tilesTop + 112 + G.cardGap)
        XCTAssertEqual(result.groups.map(\.rows), [0..<1, 4..<5], "the tiles are in no card")
        let slots = SidebarLayout.slots(rows, result, width: 390)
        let tiles = SidebarLayout.local(result.frames[2], top: slots[1].frame.minY)
        XCTAssertEqual(tiles.tiles[0].minY, G.cardGap, "the tiles move with their slot")
    }
}
