import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// A web link's card under a person's message (desktop's `linkPreviewCardLayout`).
final class LinkPreviewCardLayoutTests: XCTestCase {
    private typealias Content = LinkPreviewCardLayout.Content

    private func rect(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) -> CGRect {
        CGRect(x: x, y: y, width: width, height: height)
    }

    func testASmallPictureIsASquareBesideTheWords() {
        var offered: [CGFloat] = []
        let title = Measurable { width in offered.append(width); return CGSize(width: 200, height: 40) }
        let content = Content(kind: .page, image: CGSize(width: 300, height: 300), title: title, description: .fixed(CGSize(width: 180, height: 36)))
        let card = LinkPreviewCardLayout(content: content, width: 300)
        XCTAssertEqual(card.style, .compact)
        // The words take what the 64 square and its 12 gap leave of the 280 inside.
        XCTAssertEqual(offered, [204])
        XCTAssertEqual(card.site, rect(10, 10, 204, 16))
        XCTAssertEqual(card.title, rect(10, 28, 204, 40))
        XCTAssertEqual(card.description, rect(10, 70, 204, 36))
        XCTAssertEqual(card.image, rect(226, 10, 64, 64))
        XCTAssertEqual(card.frame, rect(0, 0, 300, 116))
        XCTAssertNil(card.play)
    }

    func testAWidePictureSpansTheCardUnderTheWords() {
        let content = Content(kind: .page, image: CGSize(width: 1200, height: 630), title: .fixed(CGSize(width: 200, height: 20)), description: nil)
        let card = LinkPreviewCardLayout(content: content, width: 300)
        XCTAssertEqual(card.style, .large)
        XCTAssertNil(card.description)
        XCTAssertEqual(card.title, rect(10, 28, 280, 20))
        XCTAssertEqual(card.image, rect(10, 56, 280, 147))
        XCTAssertEqual(card.frame, rect(0, 0, 300, 213))
    }

    func testARecordingsPosterSpansTheCardWithItsBadge() {
        let content = Content(kind: .video, image: CGSize(width: 200, height: 200), title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let card = LinkPreviewCardLayout(content: content, width: 300)
        XCTAssertEqual(card.style, .large)
        XCTAssertEqual(card.image, rect(10, 56, 280, 280))
        XCTAssertEqual(card.play, rect(128, 174, 44, 44))
    }

    func testAPageWithoutAPictureIsItsWords() {
        let content = Content(kind: .page, image: nil, title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let card = LinkPreviewCardLayout(content: content, width: 300, origin: CGPoint(x: 5, y: 7))
        XCTAssertEqual(card.style, .text)
        XCTAssertNil(card.image)
        XCTAssertEqual(card.frame, rect(5, 7, 300, 58))
        XCTAssertEqual(card.title, rect(15, 35, 280, 20))
    }

    func testAPictureLinkIsThePictureNoWiderThanIt() {
        let wide = LinkPreviewCardLayout(content: Content(kind: .image, image: CGSize(width: 800, height: 600), title: nil, description: nil), width: 300)
        XCTAssertEqual(wide.style, .image)
        XCTAssertEqual(wide.frame, rect(0, 0, 300, 225))
        XCTAssertEqual(wide.image, wide.frame)
        let small = LinkPreviewCardLayout(content: Content(kind: .image, image: CGSize(width: 120, height: 90), title: nil, description: nil), width: 300)
        XCTAssertEqual(small.frame, rect(0, 0, 120, 90))
        // A tall one stops at 320, as narrow as that makes it, never under 64.
        let tall = LinkPreviewCardLayout(content: Content(kind: .image, image: CGSize(width: 400, height: 2000), title: nil, description: nil), width: 300)
        XCTAssertEqual(tall.frame, rect(0, 0, 64, 320))
    }

    func testALinkCardClosesTheBubbleOnItsSide() throws {
        let content = Content(kind: .page, image: nil, title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let layout = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), linkCard: content, showsStatus: false)
        let bubble = try XCTUnwrap(layout.bubble)
        let card = try XCTUnwrap(layout.linkCard)
        // As wide as an artifact's, flush with the bubble's edge, 8 under it.
        XCTAssertEqual(card.frame.maxX, bubble.maxX)
        XCTAssertEqual(card.frame.minY, bubble.maxY + MessageLayout.Metrics.blockGap)
        XCTAssertEqual(card.frame.height, 58)
        XCTAssertEqual(layout.size.height, card.frame.maxY + MessageLayout.Metrics.marginV)
        // An artifact the message links to has the card's place.
        let both = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), artifactCard: true, linkCard: content, showsStatus: false)
        XCTAssertNil(both.linkCard)
        XCTAssertNotNil(both.artifactCard)
    }

    func testAnotherPersonsPictureLinkStartsAtTheirEdge() throws {
        let content = Content(kind: .image, image: CGSize(width: 120, height: 90), title: nil, description: nil)
        let layout = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), linkCard: content, showsStatus: false,
                                        author: .init(name: nil), bubbles: .messaging(faces: true))
        let bubble = try XCTUnwrap(layout.bubble)
        let card = try XCTUnwrap(layout.linkCard)
        XCTAssertEqual(card.frame.minX, bubble.minX)
        XCTAssertEqual(card.frame.size, CGSize(width: 120, height: 90))
    }
}
