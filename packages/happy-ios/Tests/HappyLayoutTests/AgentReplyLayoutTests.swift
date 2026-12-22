import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for Happy's message in a channel (`AgentReplyLayout`):
/// another person's bubble at the left, Happy's name over the first of a
/// run, the quote of what it answers, the agent's runs and the time.
final class AgentReplyLayoutTests: XCTestCase {
    private func fixed(_ width: CGFloat, _ height: CGFloat) -> Measurable { Measurable { _ in CGSize(width: width, height: height) } }

    private func assertRect(_ a: CGRect?, _ b: CGRect, file: StaticString = #filePath, line: UInt = #line) {
        guard let a else { return XCTFail("no frame", file: file, line: line) }
        XCTAssertEqual(a.minX, b.minX, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.minY, b.minY, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.width, b.width, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.height, b.height, accuracy: 0.001, file: file, line: line)
    }

    /// The bubble's runs reach as far as the row leaves them: 48 in past the
    /// face's lane (20 with no faces), 12 from the far side, 11 padding each side.
    func testItsRunsTakeTheRoomTheRowLeaves() {
        XCTAssertEqual(AgentReplyLayout.inner(width: 390, faces: true), 390 - 48 - 12 - 22)
        XCTAssertEqual(AgentReplyLayout.inner(width: 390, faces: false), 390 - 20 - 12 - 22)
        XCTAssertEqual(AgentReplyLayout.inner(width: 1200, maxContentWidth: 800, faces: true), 480 - 22)
    }

    /// Words alone: the bubble hugs the widest of them, the name and the
    /// time; the name 6 under its top, the words under it, the time on a
    /// line of its own 4 under them, Happy's face beside its foot.
    func testWordsAloneHugTheirWidthUnderHappysName() {
        let layout = AgentReplyLayout(width: 390, faces: true, name: CGSize(width: 60, height: 18), parts: [.markdown([.text(fixed(100, 24))])],
                                      time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
        assertRect(layout.name, CGRect(x: 59, y: 10, width: 60, height: 18))
        guard case .markdown(let markdown, let origin)? = layout.parts.first else { return XCTFail("no words") }
        XCTAssertEqual(origin.x, 59)
        XCTAssertEqual(origin.y, 4 + 6 + 18 + 2 / 3, accuracy: 0.001)
        XCTAssertEqual(markdown.size.width, 101)
        assertRect(layout.time, CGRect(x: 110, y: 4 + 6 + 18 + CGFloat(2) / 3 + 24 + 4, width: 50, height: 14))
        assertRect(layout.bubble, CGRect(x: 48, y: 4, width: 123, height: 74))
        assertRect(layout.face, CGRect(x: 12, y: 50, width: 28, height: 28))
        XCTAssertNil(layout.quote)
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 82))
    }

    /// Inside a run, with a quote and a card: no name, the quote 3 under the
    /// padding, its bar 2 wide and its words 8 past it, the card 6 under
    /// it across the bubble's widest, and no face.
    func testAQuotedReplyWithACardTakesTheWidest() {
        let layout = AgentReplyLayout(width: 390, faces: true, name: nil, lead: MessageLead(forwarded: nil, quote: .init(author: nil, words: fixed(200, 18))), parts: [.card],
                                      time: CGSize(width: 50, height: 14), showsFace: false, top: 1, bottom: 1)
        let quoteTop = 1 + (5.5 - 11 / 6) + 3
        XCTAssertNil(layout.name)
        assertRect(layout.quote?.box, CGRect(x: 59, y: quoteTop, width: 308, height: 24))
        assertRect(layout.quote?.bar, CGRect(x: 59, y: quoteTop, width: 2, height: 24))
        assertRect(layout.quote?.words, CGRect(x: 69, y: quoteTop + 3, width: 200, height: 18))
        guard case .card(let card)? = layout.parts.first else { return XCTFail("no card") }
        assertRect(card, CGRect(x: 59, y: quoteTop + 24 + 6, width: 308, height: ResultCardLayout.height))
        assertRect(layout.time, CGRect(x: 317, y: card.maxY + 4, width: 50, height: 14))
        assertRect(layout.bubble, CGRect(x: 48, y: 1, width: 330, height: 126))
        XCTAssertNil(layout.face)
        XCTAssertEqual(layout.size.height, 128, accuracy: 0.001)
    }

    /// A DM with one other person shows no faces: the bubble starts 20 in.
    func testWithoutFacesItStartsAtThePlainEdge() {
        let layout = AgentReplyLayout(width: 390, faces: false, name: CGSize(width: 60, height: 18), parts: [.page(height: 100)],
                                      time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
        XCTAssertEqual(layout.bubble.minX, 20)
        XCTAssertEqual(layout.bubble.width, 358)
        guard case .page(let page)? = layout.parts.first else { return XCTFail("no page") }
        XCTAssertEqual(page.minX, 31)
        XCTAssertEqual(page.width, 336)
        XCTAssertNil(layout.face)
    }

    /// The reader's own forward of Happy's message: at the right, 12 from
    /// the edge, where it came from under the padding, and no face.
    func testTheReadersOwnForwardHugsTheRight() {
        let layout = AgentReplyLayout(width: 390, faces: true, own: true, name: nil, lead: MessageLead(forwarded: fixed(140, 18), quote: nil),
                                      parts: [.markdown([.text(fixed(100, 24))])], time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
        assertRect(layout.bubble, CGRect(x: 390 - 12 - 163, y: 4, width: 163, height: layout.bubble.height))
        assertRect(layout.forwarded, CGRect(x: 226, y: 10, width: 140, height: 18))
        assertRect(layout.time, CGRect(x: 226 + 91, y: 4 + 6 + 18 + CGFloat(2) / 3 + 24 + 4, width: 50, height: 14))
        XCTAssertNil(layout.face)
        XCTAssertNil(layout.name)
    }
}
