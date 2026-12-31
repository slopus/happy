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
        // The words take what the 64 square and its 12 gap leave of the 281 past the bar.
        XCTAssertEqual(offered, [205])
        XCTAssertEqual(card.bar, rect(0, 0, 3, 114))
        XCTAssertEqual(card.site, rect(11, 8, 205, 18))
        XCTAssertEqual(card.title, rect(11, 28, 205, 40))
        XCTAssertEqual(card.description, rect(11, 70, 205, 36))
        XCTAssertEqual(card.image, rect(228, 8, 64, 64))
        XCTAssertEqual(card.frame, rect(0, 0, 300, 114))
        XCTAssertNil(card.play)
    }

    func testAWidePictureSpansTheCardUnderTheWords() {
        let content = Content(kind: .page, image: CGSize(width: 1200, height: 630), title: .fixed(CGSize(width: 200, height: 20)), description: nil)
        let card = LinkPreviewCardLayout(content: content, width: 300)
        XCTAssertEqual(card.style, .large)
        XCTAssertNil(card.description)
        XCTAssertEqual(card.title, rect(11, 28, 281, 20))
        XCTAssertEqual(card.image, rect(11, 56, 281, 148))
        XCTAssertEqual(card.frame, rect(0, 0, 300, 212))
    }

    func testARecordingsPosterSpansTheCardWithItsBadge() {
        let content = Content(kind: .video, image: CGSize(width: 200, height: 200), title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let card = LinkPreviewCardLayout(content: content, width: 300)
        XCTAssertEqual(card.style, .large)
        XCTAssertEqual(card.image, rect(11, 56, 281, 281))
        XCTAssertEqual(card.play, rect(129.5, 174.5, 44, 44))
    }

    func testAPageWithoutAPictureIsItsWords() {
        let content = Content(kind: .page, image: nil, title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let card = LinkPreviewCardLayout(content: content, width: 300, origin: CGPoint(x: 5, y: 7))
        XCTAssertEqual(card.style, .text)
        XCTAssertNil(card.image)
        XCTAssertEqual(card.frame, rect(5, 7, 300, 56))
        XCTAssertEqual(card.title, rect(16, 35, 281, 20))
    }

    func testAPictureLinkIsThePictureNoWiderThanIt() {
        let wide = LinkPreviewCardLayout(content: Content(kind: .image, image: CGSize(width: 800, height: 600), title: nil, description: nil), width: 300)
        XCTAssertEqual(wide.style, .image)
        XCTAssertEqual(wide.frame, rect(0, 0, 300, 225))
        XCTAssertEqual(wide.image, wide.frame)
        XCTAssertNil(wide.bar)
        let small = LinkPreviewCardLayout(content: Content(kind: .image, image: CGSize(width: 120, height: 90), title: nil, description: nil), width: 300)
        XCTAssertEqual(small.frame, rect(0, 0, 120, 90))
        // A tall one stops at 320, as narrow as that makes it, never under 64.
        let tall = LinkPreviewCardLayout(content: Content(kind: .image, image: CGSize(width: 400, height: 2000), title: nil, description: nil), width: 300)
        XCTAssertEqual(tall.frame, rect(0, 0, 64, 320))
    }

    func testALinkCardClosesTheWordsInsideTheBubbleTheTimeUnderIt() throws {
        let content = Content(kind: .page, image: nil, title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let delivery = MessageStatusLayout(time: CGSize(width: 40, height: 14), marks: false)
        let layout = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), linkCard: content, showsStatus: false,
                                        delivery: delivery, bubbles: .messaging(faces: false))
        let bubble = try XCTUnwrap(layout.bubble)
        let text = try XCTUnwrap(layout.text)
        let card = try XCTUnwrap(layout.linkCard)
        let time = try XCTUnwrap(layout.delivery)
        // In the bubble, at the words' edge, as wide as the bubble's column.
        XCTAssertTrue(bubble.holds(card.frame), "\(card.frame) leaves \(bubble)")
        XCTAssertEqual(card.frame.minX, text.minX)
        XCTAssertEqual(card.frame.maxX, bubble.maxX - MessageLayout.Metrics.messagingPaddingH)
        XCTAssertEqual(card.frame.minY, text.maxY + LinkPreviewCardLayout.above)
        XCTAssertEqual(card.frame.height, 56)
        // The time on a line of its own under it.
        XCTAssertGreaterThanOrEqual(time.minY, card.frame.maxY + LinkPreviewCardLayout.below - 0.001)
        XCTAssertTrue(bubble.holds(time), "\(time) leaves \(bubble)")
        // An artifact the message links to has its own card instead.
        let both = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 100, height: 24)), artifactCard: true, linkCard: content, showsStatus: false)
        XCTAssertNil(both.linkCard)
        XCTAssertNotNil(both.artifactCard)
    }

    func testAPictureLinkWidensTheBubbleOnlyToThePicture() throws {
        let content = Content(kind: .image, image: CGSize(width: 120, height: 90), title: nil, description: nil)
        let layout = MessageLayout.user(width: 390, text: .fixed(CGSize(width: 60, height: 24)), linkCard: content, showsStatus: false,
                                        author: .init(name: nil), bubbles: .messaging(faces: true))
        let bubble = try XCTUnwrap(layout.bubble)
        let card = try XCTUnwrap(layout.linkCard)
        XCTAssertEqual(card.frame.size, CGSize(width: 120, height: 90))
        XCTAssertEqual(bubble.width, 120 + 1 + 2 * MessageLayout.Metrics.messagingPaddingH)
        XCTAssertTrue(bubble.contains(card.frame))
    }
}
