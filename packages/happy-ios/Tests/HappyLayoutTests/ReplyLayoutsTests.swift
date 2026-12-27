import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for a channel's replies and forwards: the quote
/// (`ReplyQuoteLayout`), what leads a person's bubble (`MessageLead`) and
/// the composer's reply bar (`ComposerReplyLayout`).
final class ReplyLayoutsTests: XCTestCase {
    private func fixed(_ width: CGFloat, _ height: CGFloat) -> Measurable { Measurable { _ in CGSize(width: width, height: height) } }
    /// One line `width` wide, cut at the room it is given.
    private func line(_ width: CGFloat, _ height: CGFloat) -> Measurable { Measurable { CGSize(width: min(width, $0), height: height) } }

    private func assertRect(_ a: CGRect?, _ b: CGRect, file: StaticString = #filePath, line: UInt = #line) {
        guard let a else { return XCTFail("no frame", file: file, line: line) }
        XCTAssertEqual(a.minX, b.minX, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.minY, b.minY, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.width, b.width, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.height, b.height, accuracy: 0.001, file: file, line: line)
    }

    /// The bar 2 wide, the picture 8 past it as tall as the two lines, the
    /// lines 8 past the picture, each cut 8 before the end.
    func testAQuoteWithAPictureCutsItsLinesAtTheEnd() {
        let quote = ReplyQuoteLayout(.init(author: line(500, 18), words: line(60, 16), showsThumbnail: true), origin: CGPoint(x: 10, y: 20), width: 200)
        assertRect(quote.box, CGRect(x: 10, y: 20, width: 200, height: 40))
        assertRect(quote.bar, CGRect(x: 10, y: 20, width: 2, height: 40))
        assertRect(quote.thumbnail, CGRect(x: 20, y: 23, width: 34, height: 34))
        assertRect(quote.author, CGRect(x: 62, y: 23, width: 140, height: 18))
        assertRect(quote.words, CGRect(x: 62, y: 41, width: 60, height: 16))
    }

    /// What isn't held has no author: its words alone.
    func testAQuoteWithoutAnAuthorIsItsWords() {
        let content = ReplyQuoteLayout.Content(author: nil, words: line(90, 16))
        let quote = ReplyQuoteLayout(content, origin: .zero, width: 200)
        XCTAssertNil(quote.author)
        XCTAssertNil(quote.thumbnail)
        assertRect(quote.words, CGRect(x: 10, y: 3, width: 90, height: 16))
        XCTAssertEqual(ReplyQuoteLayout.width(content, available: 300), 108)
        XCTAssertEqual(ReplyQuoteLayout.width(content, available: 50), 50)
    }

    func testNeitherIsNoLead() {
        XCTAssertNil(MessageLead(forwarded: nil, quote: nil))
    }

    /// The reader's own reply: the quote under the bubble's padding, the
    /// bubble as wide as the quote needs, the words 6 under it.
    func testTheReadersOwnReplyWidensToItsQuote() throws {
        let lead = MessageLead(forwarded: nil, quote: .init(author: line(100, 18), words: line(150, 16)))
        let plain = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false)
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, lead: lead)
        let bubble = try XCTUnwrap(layout.bubble), quote = try XCTUnwrap(layout.quote), before = try XCTUnwrap(plain.bubble), words = try XCTUnwrap(layout.text)
        let pad = try XCTUnwrap(plain.text).minX - before.minX
        XCTAssertEqual(bubble.maxX, before.maxX)
        XCTAssertEqual(bubble.width, 168 + 2 * pad)
        XCTAssertEqual(quote.box.width, 168)
        XCTAssertEqual(quote.box.minX, bubble.minX + pad)
        XCTAssertEqual(quote.box.height, 40)
        XCTAssertEqual(words.minY, quote.box.maxY + 6, accuracy: 0.001)
        XCTAssertEqual(bubble.height, before.height + 3 + 40 + 6, accuracy: 0.001)
    }

    /// Another's forward: where it came from is the line under their name.
    func testAForwardedLineGoesUnderTheName() throws {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, author: .init(name: line(60, 18), showsFace: true),
                                        lead: MessageLead(forwarded: line(170, 16), quote: nil))
        let name = try XCTUnwrap(layout.name), forwarded = try XCTUnwrap(layout.forwarded), bubble = try XCTUnwrap(layout.bubble), words = try XCTUnwrap(layout.text)
        XCTAssertEqual(forwarded.minX, name.minX)
        XCTAssertEqual(forwarded.minY, name.maxY)
        XCTAssertEqual(forwarded.size, CGSize(width: 170, height: 16))
        XCTAssertEqual(bubble.maxX - forwarded.maxX, forwarded.minX - bubble.minX)
        XCTAssertGreaterThanOrEqual(words.minY, forwarded.maxY)
        XCTAssertNil(layout.quote)
    }

    /// A picture sent alone in reply: the quote is a bar over it, the two
    /// one bubble.
    func testAPictureAloneCarriesItsQuoteInABar() throws {
        let picture = MediaFlow.Image(width: 1200, height: 900, scale: nil)
        let plain = MessageLayout.user(width: 390, text: nil, pictures: [picture], showsStatus: false)
        let layout = MessageLayout.user(width: 390, text: nil, pictures: [picture], showsStatus: false, lead: MessageLead(forwarded: nil, quote: .init(author: line(80, 18), words: line(80, 16))))
        XCTAssertNil(plain.mediaBubble)
        let bubble = try XCTUnwrap(layout.mediaBubble), quote = try XCTUnwrap(layout.quote)
        let picked = try XCTUnwrap(layout.pictures.first), before = try XCTUnwrap(plain.pictures.first)
        XCTAssertEqual(picked.size, before.size)
        XCTAssertEqual(picked.minX, before.minX)
        XCTAssertEqual(bubble.minY, before.minY)
        XCTAssertEqual(bubble.maxY, picked.maxY)
        XCTAssertTrue(bubble.contains(quote.box))
        XCTAssertLessThanOrEqual(quote.box.maxY, picked.minY)
    }

    /// 48 tall: its lines in the middle, the close button at its end.
    func testTheReplyBarCentersItsLines() {
        let layout = ComposerReplyLayout(width: 358, title: line(120, 18), words: line(900, 16), showsThumbnail: false)
        XCTAssertEqual(layout.size, CGSize(width: 358, height: 48))
        XCTAssertEqual(layout.room, 54)
        assertRect(layout.accent, CGRect(x: 16, y: 7, width: 3, height: 34))
        assertRect(layout.close, CGRect(x: 310, y: 2, width: 44, height: 44))
        assertRect(layout.title, CGRect(x: 28, y: 7, width: 282, height: 18))
        assertRect(layout.words, CGRect(x: 28, y: 25, width: 282, height: 16))
        XCTAssertNil(layout.thumbnail)
    }

    /// At a larger text size it grows around its lines, picture and all.
    func testTheReplyBarGrowsWithItsText() {
        let layout = ComposerReplyLayout(width: 358, title: line(120, 40), words: line(900, 36), showsThumbnail: true)
        XCTAssertEqual(layout.size.height, 88)
        assertRect(layout.thumbnail, CGRect(x: 28, y: 6, width: 76, height: 76))
        assertRect(layout.title, CGRect(x: 112, y: 6, width: 198, height: 40))
        assertRect(layout.words, CGRect(x: 112, y: 46, width: 198, height: 36))
        assertRect(layout.close, CGRect(x: 310, y: 22, width: 44, height: 44))
    }

    /// The bar goes over the card, 6 between them; with no bar the card
    /// keeps all of it.
    func testTheBarAndTheCardShareTheirRoom() {
        let both = CGRect(x: 16, y: 600, width: 358, height: 104)
        let split = ComposerReplyLayout.split(both, room: 54)
        assertRect(split.bar, CGRect(x: 16, y: 600, width: 358, height: 48))
        assertRect(split.card, CGRect(x: 16, y: 654, width: 358, height: 50))
        assertRect(ComposerReplyLayout.split(both, room: 0).card, both)
    }
}

extension ReplyLayoutsTests {
    func testReplySwipeDefersToBackAndScrolling() {
        XCTAssertEqual(ReplyDrag.direction(dx: -2, dy: 0), .pending)
        XCTAssertEqual(ReplyDrag.direction(dx: 5, dy: 0), .yield)
        XCTAssertEqual(ReplyDrag.direction(dx: -4, dy: 2), .yield)
        XCTAssertEqual(ReplyDrag.direction(dx: -2, dy: 5), .yield)
        XCTAssertEqual(ReplyDrag.direction(dx: -5, dy: 2), .reply)
    }

    func testReplySwipeThresholdRetreatCancellationAndReuse() {
        for own in [true, false] {
            var drag = ReplyDrag(own: own)
            let threshold: CGFloat = own ? 60 : 45
            XCTAssertFalse(drag.update(left: threshold - 1))
            XCTAssertTrue(drag.update(left: threshold))
            XCTAssertFalse(drag.answers(cancelled: true, sameMessage: true))
            XCTAssertFalse(drag.answers(cancelled: false, sameMessage: false))
            XCTAssertFalse(drag.update(left: threshold - 1))
            XCTAssertFalse(drag.answers(cancelled: false, sameMessage: true))
            XCTAssertFalse(drag.update(left: 600))
            XCTAssertEqual(drag.distance, 180)
            XCTAssertTrue(drag.answers(cancelled: false, sameMessage: true))
        }
    }
}
