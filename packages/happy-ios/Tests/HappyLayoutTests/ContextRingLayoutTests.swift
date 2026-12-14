import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// The context ring before the model chip: it takes its slot from the
/// spacer, so the card is the same size with it or without, and the chip
/// stays where it was.
final class ContextRingLayoutTests: XCTestCase {
    private func card(ring: CGFloat?) -> AgentInputCardLayout {
        AgentInputCardLayout(.init(width: 386, textContentHeight: 30, hasText: false, showsAdd: true,
                                   model: .init(labelSize: CGSize(width: 90, height: 18)), ring: ring))
    }

    func testTheRingNeverGrowsOrMovesTheCard() {
        let without = card(ring: nil)
        let with = card(ring: ContextRingLayout.Metrics.slot)
        XCTAssertEqual(with.size, without.size)
        XCTAssertEqual(with.primary, without.primary)
        XCTAssertEqual(with.middleContent.model, without.middleContent.model)
        XCTAssertNil(without.middleContent.ring)
    }

    func testTheRingSitsJustBeforeTheModelChipCentredInTheRow() throws {
        let layout = card(ring: ContextRingLayout.Metrics.slot)
        let ring = try XCTUnwrap(layout.middleContent.ring)
        let model = try XCTUnwrap(layout.middleContent.model)
        let gap = MobileComposerMetrics.mobile.middleGeometry.gap ?? 0
        XCTAssertEqual(ring.maxX + gap, model.frame.minX)
        XCTAssertEqual(ring.size, CGSize(width: 28, height: 28))
        XCTAssertEqual(ring.midY, layout.middle.height / 2)
    }

    func testTheArcAndTheTick() throws {
        let ring = ContextRingLayout(slot: CGSize(width: 28, height: 28), fraction: 0.4, compactFraction: 0.5)
        XCTAssertEqual(ring.circle, CGRect(x: 6.875, y: 6.875, width: 14.25, height: 14.25))
        XCTAssertEqual(ring.end, 0.4)
        // Half way round is six o'clock: straight down from the centre.
        let tick = try XCTUnwrap(ring.tick)
        XCTAssertEqual(tick.from.x, 14, accuracy: 0.001)
        XCTAssertEqual(tick.to.x, 14, accuracy: 0.001)
        XCTAssertEqual(tick.from.y, 14 + 7.125 - 1.375, accuracy: 0.001)
        XCTAssertEqual(tick.to.y, 14 + 7.125 + 1.375, accuracy: 0.001)
        XCTAssertEqual(ContextRingLayout(slot: CGSize(width: 28, height: 28), fraction: 1.4, compactFraction: nil).end, 1)
        XCTAssertNil(ContextRingLayout(slot: CGSize(width: 28, height: 28), fraction: 0.2, compactFraction: 1).tick)
    }
}
