import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// Memory's graph (each class a disc of its records, packed around the
/// middle), how it sits in the view as it pans and zooms, the selected
/// entity's card, and the table's columns, rows, header and chips.
final class MemoryLayoutTests: XCTestCase {
    private typealias G = MemoryGraphMetrics
    private typealias T = MemoryTableLayout.Metrics

    // MARK: Placement

    func testAClassWithNoRecordsIsItsHubAtTheMiddle() {
        let placement = MemoryGraphPlacement(clusters: [(members: 0, hub: true)])
        XCTAssertEqual(placement.discs.count, 1)
        XCTAssertEqual(placement.discs[0].center, .zero)
        XCTAssertEqual(placement.discs[0].hub, .zero)
        XCTAssertEqual(placement.discs[0].radius, G.hub)
        XCTAssertEqual(placement.bounds, CGRect(x: -13, y: -13, width: 26, height: 26))
    }

    func testRecordsSpiralOutFromTheHubClearOfIt() {
        let placement = MemoryGraphPlacement(clusters: [(members: 3, hub: true)])
        let members = placement.discs[0].members
        XCTAssertEqual(members.count, 3)
        // The first stands clear of the hub, on the right, the rest a golden angle on and further out.
        XCTAssertEqual(members[0].x, 26 * sqrt(2.2), accuracy: 0.0001)
        XCTAssertEqual(members[0].y, 0, accuracy: 0.0001)
        XCTAssertEqual(hypot(members[1].x, members[1].y), 26 * sqrt(3.2), accuracy: 0.0001)
        XCTAssertEqual(hypot(members[2].x, members[2].y), 26 * sqrt(4.2), accuracy: 0.0001)
        XCTAssertGreaterThan(hypot(members[0].x, members[0].y), G.hub + G.node)
        XCTAssertEqual(placement.discs[0].radius, 26 * sqrt(4.2) + G.node, accuracy: 0.0001)
    }

    func testDiscsNeverOverlapAndTheLargestHoldsTheMiddle() {
        let clusters: [(members: Int, hub: Bool)] = [(40, true), (12, true), (12, true), (3, true), (0, true), (5, false)]
        let placement = MemoryGraphPlacement(clusters: clusters)
        XCTAssertEqual(placement.discs[0].center, .zero)
        XCTAssertNil(placement.discs[5].hub)
        for (i, a) in placement.discs.enumerated() {
            for b in placement.discs[(i + 1)...] {
                XCTAssertGreaterThanOrEqual(hypot(a.center.x - b.center.x, a.center.y - b.center.y), a.radius + b.radius + G.gap - 0.0001)
            }
            for member in a.members {
                XCTAssertTrue(placement.bounds.contains(member))
            }
        }
        // The same graph is laid out the same way every time.
        XCTAssertEqual(MemoryGraphPlacement(clusters: clusters), placement)
    }

    func testNoClustersPlaceNothing() {
        let placement = MemoryGraphPlacement(clusters: [])
        XCTAssertEqual(placement.discs, [])
        XCTAssertEqual(placement.bounds, .zero)
    }

    // MARK: Viewport

    func testASmallGraphIsCentredAtItsOwnSize() {
        let viewport = MemoryGraphViewport.fit(CGRect(x: -100, y: -50, width: 200, height: 100), in: CGRect(x: 0, y: 0, width: 400, height: 800))
        XCTAssertEqual(viewport, MemoryGraphViewport(scale: 1, offset: CGPoint(x: 200, y: 400)))
        XCTAssertEqual(viewport.screen(CGPoint(x: -100, y: -50)), CGPoint(x: 100, y: 350))
    }

    func testALargeGraphShrinksToFitWithItsMargin() {
        let viewport = MemoryGraphViewport.fit(CGRect(x: 0, y: 0, width: 1000, height: 500), in: CGRect(x: 0, y: 100, width: 400, height: 800))
        XCTAssertEqual(viewport.scale, 0.352, accuracy: 0.000001)
        XCTAssertEqual(viewport.offset.x, 24, accuracy: 0.000001)
        XCTAssertEqual(viewport.offset.y, 500 - 250 * 0.352, accuracy: 0.000001)
    }

    func testZoomKeepsTheAnchorStillAndStaysWithinLimits() {
        let viewport = MemoryGraphViewport()
        let zoomed = viewport.zoomed(by: 2, around: CGPoint(x: 100, y: 100), limits: 0.05...4)
        XCTAssertEqual(zoomed, MemoryGraphViewport(scale: 2, offset: CGPoint(x: -100, y: -100)))
        XCTAssertEqual(zoomed.screen(viewport.graph(CGPoint(x: 100, y: 100))), CGPoint(x: 100, y: 100))
        XCTAssertEqual(zoomed.zoomed(by: 10, around: .zero, limits: 0.05...4).scale, 4)
        XCTAssertEqual(viewport.zoomed(by: 0.001, around: .zero, limits: 0.05...4).scale, 0.05)
        XCTAssertEqual(zoomed.panned(by: CGPoint(x: 10, y: -5)).offset, CGPoint(x: -90, y: -105))
    }

    func testLimitsAlwaysIncludeTheFittedScale() {
        XCTAssertEqual(MemoryGraphViewport.limits(fitted: 0.5), 0.05...4)
        XCTAssertEqual(MemoryGraphViewport.limits(fitted: 0.01), 0.01...4)
    }

    func testATapFindsTheNearestNodeWithinReachOnScreen() {
        let viewport = MemoryGraphViewport(scale: 2, offset: .zero)
        let nodes = [CGPoint(x: 0, y: 0), CGPoint(x: 20, y: 0), CGPoint(x: 100, y: 100)]
        XCTAssertEqual(viewport.nearest(to: CGPoint(x: 36, y: 0), in: nodes), 1)
        XCTAssertEqual(viewport.nearest(to: CGPoint(x: 4, y: 4), in: nodes), 0)
        // 28 points on screen is 14 of the graph's at this scale.
        XCTAssertNil(viewport.nearest(to: CGPoint(x: 100, y: 0), in: nodes))
        XCTAssertEqual(viewport.nearest(to: CGPoint(x: 20, y: 0), in: [CGPoint(x: 10, y: 0), CGPoint(x: 10, y: 0)]), 1)
    }

    func testNamesShowOnceTheDotsStandFarEnoughApart() {
        XCTAssertTrue(MemoryGraphViewport(scale: 2).showsNames)
        XCTAssertFalse(MemoryGraphViewport(scale: 1.9).showsNames)
    }

    func testALabelIsCentredUnderItsNode() {
        let viewport = MemoryGraphViewport(scale: 2, offset: CGPoint(x: 10, y: 20))
        XCTAssertEqual(viewport.label(under: CGPoint(x: 50, y: 50), radius: 6, size: CGSize(width: 41, height: 14)),
                       CGRect(x: 90, y: 135, width: 41, height: 14))
    }

    // MARK: Card

    func testTheSelectedEntitysCardSitsOverTheFoot() {
        let card = MemoryGraphCardLayout(bounds: CGSize(width: 402, height: 800), bottom: 34, title: 20, subtitle: 16)
        XCTAssertEqual(card.card, CGRect(x: 16, y: 690, width: 370, height: 64))
        XCTAssertEqual(card.swatch, CGRect(x: 14, y: 26, width: 12, height: 12))
        XCTAssertEqual(card.chevron, CGRect(x: 340, y: 24, width: 16, height: 16))
        XCTAssertEqual(card.title, CGRect(x: 38, y: 13, width: 294, height: 20))
        XCTAssertEqual(card.subtitle, CGRect(x: 38, y: 35, width: 294, height: 16))
    }

    func testTheCardKeepsToItsWidestOnAWideScreen() {
        let card = MemoryGraphCardLayout(bounds: CGSize(width: 1024, height: 768), bottom: 20, maxWidth: 480, title: 20, subtitle: 16)
        XCTAssertEqual(card.card, CGRect(x: 272, y: 672, width: 480, height: 64))
    }

    // MARK: Table

    func testColumnsAreAsWideAsTheirWordsWithinBounds() {
        let table = MemoryTableLayout(natural: [40, 300, 100], rows: 3, width: 402)
        XCTAssertEqual(table.columns.map(\.x), [16, 96, 356])
        XCTAssertEqual(table.columns.map(\.width), [80, 260, 124])
        XCTAssertEqual(table.contentSize, CGSize(width: 496, height: 36 + 3 * 44))
        XCTAssertEqual(table.row(1), CGRect(x: 0, y: 80, width: 496, height: 44))
    }

    func testANarrowTableGivesWhatIsLeftToItsLastColumn() {
        let table = MemoryTableLayout(natural: [50], rows: 0, width: 402)
        XCTAssertEqual(table.columns.map(\.x), [16])
        XCTAssertEqual(table.columns.map(\.width), [370])
        XCTAssertEqual(table.contentSize, CGSize(width: 402, height: 36))
        XCTAssertEqual(table.rows(in: CGRect(x: 0, y: 0, width: 402, height: 800)), 0..<0)
    }

    func testOnlyTheVisibleRowsAreAskedFor() {
        let table = MemoryTableLayout(natural: [50], rows: 10, width: 402)
        XCTAssertEqual(table.rows(in: CGRect(x: 0, y: 0, width: 402, height: 100)), 0..<2)
        XCTAssertEqual(table.rows(in: CGRect(x: 0, y: 300, width: 402, height: 100)), 6..<9)
        XCTAssertEqual(table.rows(in: CGRect(x: 0, y: 400, width: 402, height: 400)), 8..<10)
    }

    func testTheHeaderIsPinnedUnderTheBar() {
        let table = MemoryTableLayout(natural: [50], rows: 10, width: 402)
        XCTAssertEqual(table.header(offset: CGPoint(x: 0, y: -100), inset: 100), CGRect(x: 0, y: 0, width: 402, height: 36))
        XCTAssertEqual(table.header(offset: CGPoint(x: 0, y: 50), inset: 100), CGRect(x: 0, y: 150, width: 402, height: 36))
    }

    func testACellsTextAndChips() {
        let table = MemoryTableLayout(natural: [40, 300, 100], rows: 1, width: 402)
        XCTAssertEqual(table.text(column: 1, height: 44, line: 18), CGRect(x: 108, y: 13, width: 236, height: 18))
        // The second chip is cut short at the cell's padding, the third left out.
        XCTAssertEqual(table.chips(column: 1, widths: [40, 300, 20]), [
            CGRect(x: 108, y: 10, width: 69, height: 24),
            CGRect(x: 183, y: 10, width: 161, height: 24),
        ])
    }
}
