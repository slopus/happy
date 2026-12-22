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
        let layout = AgentReplyLayout(width: 390, faces: true, name: CGSize(width: 60, height: 18), quote: nil, parts: [.markdown([.text(fixed(100, 24))])],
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
        let layout = AgentReplyLayout(width: 390, faces: true, name: nil, quote: CGSize(width: 200, height: 18), parts: [.card],
                                      time: CGSize(width: 50, height: 14), showsFace: false, top: 1, bottom: 1)
        let quoteTop = 1 + (5.5 - 11 / 6) + 3
        XCTAssertNil(layout.name)
        assertRect(layout.quote, CGRect(x: 59, y: quoteTop, width: 308, height: 24))
        assertRect(layout.quoteBar, CGRect(x: 59, y: quoteTop, width: 2, height: 24))
        assertRect(layout.quoteText, CGRect(x: 69, y: quoteTop + 3, width: 200, height: 18))
        guard case .card(let card)? = layout.parts.first else { return XCTFail("no card") }
        assertRect(card, CGRect(x: 59, y: quoteTop + 24 + 6, width: 308, height: ResultCardLayout.height))
        assertRect(layout.time, CGRect(x: 317, y: card.maxY + 4, width: 50, height: 14))
        assertRect(layout.bubble, CGRect(x: 48, y: 1, width: 330, height: 126))
        XCTAssertNil(layout.face)
        XCTAssertEqual(layout.size.height, 128, accuracy: 0.001)
    }

    /// A DM with one other person shows no faces: the bubble starts 20 in.
    func testWithoutFacesItStartsAtThePlainEdge() {
        let layout = AgentReplyLayout(width: 390, faces: false, name: CGSize(width: 60, height: 18), quote: nil, parts: [.page(height: 100)],
                                      time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
        XCTAssertEqual(layout.bubble.minX, 20)
        XCTAssertEqual(layout.bubble.width, 358)
        guard case .page(let page)? = layout.parts.first else { return XCTFail("no page") }
        XCTAssertEqual(page.minX, 31)
        XCTAssertEqual(page.width, 336)
        XCTAssertNil(layout.face)
    }

    /// How the turn ended sits at the foot's start on the time's line, and
    /// a short answer's bubble grows to keep both.
    func testHowTheTurnEndedSharesTheTimesLine() {
        let gap = MessageLayout.Metrics.messagingTimeGap
        func layout(_ ended: CGSize?, width: CGFloat = 390) -> AgentReplyLayout {
            AgentReplyLayout(width: width, faces: false, name: nil, quote: nil, parts: [.markdown([.text(fixed(100, 24))])],
                             time: CGSize(width: 50, height: 14), ended: ended, showsFace: false, top: 4, bottom: 4)
        }
        let plain = layout(nil), ended = layout(CGSize(width: 110, height: 16))
        XCTAssertNil(plain.ended)
        XCTAssertEqual(ended.bubble.width, 110 + gap + 50 + 1 + 22, "one over, as every bubble of words has")
        XCTAssertEqual(ended.ended?.minX, 31)
        XCTAssertEqual(ended.ended?.midY, ended.time.midY)
        XCTAssertEqual(ended.time.maxX, ended.bubble.maxX - 11)
        XCTAssertEqual(ended.size.height, plain.size.height + 2, "the line is the taller of the two")
        // Too narrow for both, the time stays whole.
        let narrow = layout(CGSize(width: 110, height: 16), width: 180)
        XCTAssertEqual(narrow.ended?.maxX ?? 0, narrow.time.minX - gap, accuracy: 0.001)
    }

    /// The agent's work: a row planned at `rowWidth`, 16 in from its side,
    /// moved so its words start where a bubble's do, and hugged.
    func testAQuietBubbleHugsItsRow() {
        XCTAssertEqual(QuietBubbleLayout.rowWidth(width: 390), 390 - 20 - 12 - 22 + 32)
        let layout = QuietBubbleLayout(width: 390, right: 116, height: 32, top: 4, bottom: 1)
        assertRect(layout.bubble, CGRect(x: 20, y: 4, width: 122, height: 32))
        XCTAssertEqual(layout.offset, CGPoint(x: 15, y: 4))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 37))
        let whole = QuietBubbleLayout(width: 390, right: nil, height: 24, foot: 8, top: 1, bottom: 4)
        assertRect(whole.bubble, CGRect(x: 20, y: 1, width: 358, height: 32))
        let faced = QuietBubbleLayout(width: 390, faces: true, showsFace: true, right: 116, height: 32, top: 4, bottom: 1)
        assertRect(faced.bubble, CGRect(x: 48, y: 4, width: 122, height: 32))
        XCTAssertEqual(faced.face, CGRect(x: 12, y: 8, width: 28, height: 28))
        XCTAssertNil(layout.face)
        let wide = QuietBubbleLayout(width: 1200, maxContentWidth: 800, right: 5_000, height: 32, top: 0, bottom: 0)
        assertRect(wide.bubble, CGRect(x: 220, y: 0, width: 480, height: 32))
    }
}
