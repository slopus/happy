import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// The 3D viewer's screen, and the card a message that names an artifact
/// closes with.
final class ModelViewerLayoutTests: XCTestCase {
    private let phone = LayoutInsets(top: 47, bottom: 34)

    func testThePhonesBarSpansTheFootWithItsSizeAbove() {
        let layout = ModelViewerLayout(size: CGSize(width: 390, height: 844), safeArea: phone, buttons: 6,
                                       stats: CGSize(width: 100, height: 18), notice: { _ in CGSize(width: 200, height: 40) })
        XCTAssertEqual(layout.stage, CGRect(x: 0, y: 0, width: 390, height: 844))
        // 12 in from either side, 52 tall, on the home indicator's inset.
        XCTAssertEqual(layout.bar, CGRect(x: 12, y: 758, width: 366, height: 52))
        // Six equal shares of the 358 inside its padding, a 44 square in each.
        XCTAssertEqual(layout.buttons.count, 6)
        XCTAssertEqual(layout.buttons.first, CGRect(x: 12, y: 4, width: 44, height: 44))
        XCTAssertEqual(layout.buttons.last, CGRect(x: 310, y: 4, width: 44, height: 44))
        // The pill 8 above the bar, at its leading end, its words padded 10 by 5.
        XCTAssertEqual(layout.stats, CGRect(x: 24, y: 722, width: 120, height: 28))
        XCTAssertEqual(layout.statsText, CGRect(x: 10, y: 5, width: 100, height: 18))
        // The notice in the middle of what the header and the bar leave.
        XCTAssertEqual(layout.notice, CGRect(x: 95, y: 383, width: 200, height: 40))
    }

    func testAWideScreensBarStopsAt520AndCentres() {
        let layout = ModelViewerLayout(size: CGSize(width: 1194, height: 834), safeArea: LayoutInsets(top: 24, bottom: 20), buttons: 6,
                                       stats: CGSize(width: 100, height: 18), notice: { _ in .zero })
        XCTAssertEqual(layout.bar, CGRect(x: 337, y: 762, width: 520, height: 52))
        XCTAssertEqual(layout.stats.minX, 349)
    }

    func testALongNoticeWrapsInsideItsPadding() {
        var offered: CGFloat = 0
        let layout = ModelViewerLayout(size: CGSize(width: 390, height: 844), safeArea: phone, buttons: 6, stats: .zero,
                                       notice: { width in offered = width; return CGSize(width: 900, height: 60) })
        XCTAssertEqual(offered, 342)
        XCTAssertEqual(layout.notice, CGRect(x: 24, y: 373, width: 342, height: 60))
    }

    // MARK: A message's artifact card

    func testAnArtifactCardClosesTheBubbleOnItsSide() throws {
        let layout = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), artifactCard: true, showsStatus: false)
        let bubble = try XCTUnwrap(layout.bubble)
        let card = try XCTUnwrap(layout.artifactCard)
        // As wide as a file's card, flush with the bubble's edge, 8 under it.
        XCTAssertEqual(card.maxX, bubble.maxX)
        XCTAssertEqual(card.minY, bubble.maxY + MessageLayout.Metrics.blockGap)
        XCTAssertEqual(card.height, ArtifactCardLayout.height(width: card.width))
        XCTAssertEqual(layout.size.height, card.maxY + MessageLayout.Metrics.marginV)
        XCTAssertNil(MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), showsStatus: false).artifactCard)
    }
}
