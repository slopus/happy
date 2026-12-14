import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// The context ring after the model and effort chips: it takes its slot
/// from the spacer, so the card is the same size with it or without.
final class ContextRingLayoutTests: XCTestCase {
    private func card(ring: CGFloat?) -> AgentInputCardLayout {
        AgentInputCardLayout(.init(width: 386, textContentHeight: 30, hasText: false, showsAdd: true,
                                   model: .init(labelSize: CGSize(width: 90, height: 18)),
                                   effort: .init(labelSize: CGSize(width: 40, height: 18)),
                                   separator: CGSize(width: 6, height: 18), ring: ring))
    }

    func testTheRingNeverGrowsOrMovesTheCard() {
        let without = card(ring: nil)
        let with = card(ring: ContextRingLayout.Metrics.slot)
        XCTAssertEqual(with.size, without.size)
        XCTAssertEqual(with.primary, without.primary)
        XCTAssertEqual(with.middleContent.model?.frame.width, without.middleContent.model?.frame.width)
        XCTAssertNil(without.middleContent.ring)
    }

    func testTheRingSitsJustAfterTheEffortChipCentredInTheRow() throws {
        let layout = card(ring: ContextRingLayout.Metrics.slot)
        let ring = try XCTUnwrap(layout.middleContent.ring)
        let effort = try XCTUnwrap(layout.middleContent.effort)
        let gap = MobileComposerMetrics.mobile.middleGeometry.gap ?? 0
        XCTAssertEqual(effort.frame.maxX + gap, ring.minX)
        XCTAssertEqual(ring.maxX, layout.middle.width, accuracy: 0.001)
        XCTAssertEqual(ring.size, CGSize(width: 28, height: 28))
        XCTAssertEqual(ring.midY, layout.middle.height / 2)
    }

    func testTheArcAndTheTick() throws {
        let ring = ContextRingLayout(slot: CGSize(width: 28, height: 28), fraction: 0.4, compactFraction: 0.5)
        XCTAssertEqual(ring.circle, CGRect(x: 8.25, y: 8.25, width: 11.5, height: 11.5))
        XCTAssertEqual(ring.end, 0.4)
        // Half way round is six o'clock: straight down from the centre.
        let tick = try XCTUnwrap(ring.tick)
        XCTAssertEqual(tick.from.x, 14, accuracy: 0.001)
        XCTAssertEqual(tick.to.x, 14, accuracy: 0.001)
        XCTAssertEqual(tick.from.y, 14 + 5.75 - 1.25, accuracy: 0.001)
        XCTAssertEqual(tick.to.y, 14 + 5.75 + 1.25, accuracy: 0.001)
        XCTAssertEqual(ContextRingLayout(slot: CGSize(width: 28, height: 28), fraction: 1.4, compactFraction: nil).end, 1)
        XCTAssertNil(ContextRingLayout(slot: CGSize(width: 28, height: 28), fraction: 0.2, compactFraction: 1).tick)
    }
}
