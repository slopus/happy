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
    /// face's lane (12 with no faces), 36 from the far side, 11 padding each side.
    func testItsRunsTakeTheRoomTheRowLeaves() {
        XCTAssertEqual(AgentReplyLayout.inner(width: 390, faces: true), 390 - 48 - 36 - 22)
        XCTAssertEqual(AgentReplyLayout.inner(width: 390, faces: false), 390 - 12 - 36 - 22)
        XCTAssertEqual(AgentReplyLayout.inner(width: 390, faces: true, own: true), 390 - 12 - 36 - 22, "the reader's own is as wide as the agent's")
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
        assertRect(layout.quote?.box, CGRect(x: 59, y: quoteTop, width: 284, height: 24))
        assertRect(layout.quote?.bar, CGRect(x: 59, y: quoteTop, width: 2, height: 24))
        assertRect(layout.quote?.words, CGRect(x: 69, y: quoteTop + 3, width: 200, height: 18))
        guard case .card(let card)? = layout.parts.first else { return XCTFail("no card") }
        assertRect(card, CGRect(x: 59, y: quoteTop + 24 + 6, width: 284, height: ResultCardLayout.height))
        assertRect(layout.time, CGRect(x: 293, y: card.maxY + 4, width: 50, height: 14))
        assertRect(layout.bubble, CGRect(x: 48, y: 1, width: 306, height: 126))
        XCTAssertNil(layout.face)
        XCTAssertEqual(layout.size.height, 128, accuracy: 0.001)
    }

    /// A DM with one other person shows no faces: the bubble starts 12 in.
    func testWithoutFacesItStartsAtThePlainEdge() {
        let layout = AgentReplyLayout(width: 390, faces: false, name: CGSize(width: 60, height: 18), parts: [.page(height: 100)],
                                      time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
        XCTAssertEqual(layout.bubble.minX, 12)
        XCTAssertEqual(layout.bubble.width, 342)
        guard case .page(let page)? = layout.parts.first else { return XCTFail("no page") }
        XCTAssertEqual(page.minX, 23)
        XCTAssertEqual(page.width, 320)
        XCTAssertNil(layout.face)
    }

    /// A finished activity's card is in no bubble: from the composer's edge
    /// to its other, the face beside its foot where one shows.
    func testAnActivitysCardHasTheComposersEdges() {
        let plain = AgentCardLayout(width: 390, faces: false, height: 200, showsFace: true, top: 4, bottom: 4)
        assertRect(plain.card, CGRect(x: 12, y: 4, width: 366, height: 200))
        XCTAssertNil(plain.face)
        XCTAssertNil(plain.name)
        XCTAssertEqual(plain.size, CGSize(width: 390, height: 208))
        XCTAssertEqual(plain.message.parts, [.page(plain.card)])
        XCTAssertEqual(plain.artifactMessage.parts, [.card(plain.card)])
        XCTAssertEqual(plain.artifactMessage.size, plain.size)
        let framed = ArtifactCardLayout(frame: plain.card), flush = ArtifactCardLayout(frame: plain.card, bordered: false)
        assertRect(flush.slot, CGRect(x: 12, y: 4, width: 366, height: framed.slot.maxY - 4))
        XCTAssertEqual(flush.title, framed.title)
        XCTAssertEqual(flush.detail, framed.detail)
        let faced = AgentCardLayout(width: 390, faces: true, name: CGSize(width: 60, height: 18), height: 200, showsFace: true, top: 4, bottom: 4)
        assertRect(faced.name, CGRect(x: 59, y: 4, width: 60, height: 18))
        assertRect(faced.card, CGRect(x: 48, y: 26, width: 330, height: 200))
        assertRect(faced.face, CGRect(x: 12, y: 198, width: 28, height: 28))
        XCTAssertEqual(faced.size.height, 230)
        let wide = AgentCardLayout(width: 1200, maxContentWidth: 800, faces: false, height: 200, showsFace: false, top: 4, bottom: 4)
        assertRect(wide.card, CGRect(x: 212, y: 4, width: 480, height: 200))
    }

    /// Pictures and files stand between the bubbles, as wide as a card
    /// is, the foot alone in a bubble under one that ends the message.
    func testAttachmentsPartTheBubble() throws {
        let words = MessageLayout.Part.markdown([.text(fixed(100, 24))])
        let layout = AgentReplyLayout(width: 390, faces: false, tables: [words, .file, words, .file], time: CGSize(width: 50, height: 14), showsFace: false, top: 4, bottom: 4)
        XCTAssertEqual(layout.bubbles.count, 3)
        guard case .card(let first) = layout.parts[1], case .card(let last) = layout.parts[3] else { return XCTFail("no cards") }
        for file in [first, last] {
            XCTAssertEqual(file.minX, 12)
            XCTAssertEqual(file.width, 366)
            XCTAssertEqual(file.height, ResultCardLayout.height)
        }
        XCTAssertEqual(first.minY, layout.bubbles[0].frame.maxY + 8)
        XCTAssertEqual(layout.bubbles[1].frame.minY, first.maxY + 8)
        XCTAssertEqual(last.minY, layout.bubbles[1].frame.maxY + 8)
        XCTAssertEqual(layout.bubbles[2].frame.minY, last.maxY + 8)
        XCTAssertTrue(layout.bubbles[2].frame.contains(layout.time))
    }

    /// How the turn ended sits at the foot's start on the time's line, and
    /// a short answer's bubble grows to keep both.
    func testHowTheTurnEndedSharesTheTimesLine() {
        let gap = MessageLayout.Metrics.messagingTimeGap
        func layout(_ ended: CGSize?, width: CGFloat = 390) -> AgentReplyLayout {
            AgentReplyLayout(width: width, faces: false, name: nil, parts: [.markdown([.text(fixed(100, 24))])],
                             time: CGSize(width: 50, height: 14), ended: ended, showsFace: false, top: 4, bottom: 4)
        }
        let plain = layout(nil), ended = layout(CGSize(width: 110, height: 16))
        XCTAssertNil(plain.ended)
        XCTAssertEqual(ended.bubble.width, 110 + gap + 50 + 1 + 22, "one over, as every bubble of words has")
        XCTAssertEqual(ended.ended?.minX, 23)
        XCTAssertEqual(ended.ended?.midY, ended.time.midY)
        XCTAssertEqual(ended.time.maxX, ended.bubble.maxX - 11)
        XCTAssertEqual(ended.size.height, plain.size.height + 2, "the line is the taller of the two")
        // Too narrow for both, the time stays whole.
        let narrow = layout(CGSize(width: 110, height: 16), width: 180)
        XCTAssertEqual(narrow.ended?.maxX ?? 0, narrow.time.minX - gap, accuracy: 0.001)
    }

    private func table(_ columns: [CGFloat]) -> MarkdownLayout.Block {
        .table(.init(columnWidths: columns, rows: [columns.map { _ in fixed(40, 24) }, columns.map { _ in fixed(40, 24) }]))
    }

    private func tabled(_ blocks: [MarkdownLayout.Block], faces: Bool = true, width: CGFloat = 390, max: CGFloat = .greatestFiniteMagnitude) -> AgentReplyLayout {
        AgentReplyLayout(width: width, maxContentWidth: max, faces: faces, tables: [.markdown(blocks)], time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
    }

    private func blocks(_ layout: AgentReplyLayout) -> [MarkdownLayout.Placed] {
        layout.parts.flatMap { part -> [MarkdownLayout.Placed] in if case .markdown(let markdown, _) = part { markdown.blocks } else { [] } }
    }

    /// A table is a card of its own, 8 from the bubbles its message parts
    /// into; too wide for the screen, its strip is the whole row, the card
    /// starting where the bubbles do and stopping 12 short of the far side.
    func testATableIsACardThatScrollsAcrossTheWholeScreen() {
        let layout = tabled([.text(fixed(100, 24)), table([200, 200, 200]), .text(fixed(60, 24))])
        XCTAssertEqual(layout.bubbles.count, 2)
        XCTAssertEqual(layout.bubbles.map(\.opens), [true, false])
        XCTAssertEqual(layout.bubbles.map(\.closes), [false, true])
        let placed = blocks(layout)
        XCTAssertEqual(placed.count, 3)
        guard case .table(let card) = placed[1] else { return XCTFail("no table") }
        let over = layout.bubbles[0].frame, under = layout.bubbles[1].frame
        XCTAssertEqual(over.minX, 48)
        XCTAssertEqual(over.height, 24 + 11, accuracy: 0.001, "no room for a foot it hasn't")
        XCTAssertEqual(card.frame.minX, 0)
        XCTAssertEqual(card.frame.width, 390)
        XCTAssertEqual(card.frame.minY, over.maxY + 8, accuracy: 0.001)
        XCTAssertEqual(card.card?.minX, 48)
        XCTAssertEqual(card.card?.width, 600)
        XCTAssertEqual(card.contentSize.width, 48 + 600 + 12)
        XCTAssertEqual(card.cells[0][0].minX, 48 + 12)
        XCTAssertEqual(under.minY, card.frame.minY + (card.card?.height ?? 0) + 8, accuracy: 0.001)
        XCTAssertEqual(under.minX, 48)
        XCTAssertEqual(layout.time.maxX, under.maxX - 11, accuracy: 0.001)
        XCTAssertEqual(layout.face?.maxY ?? 0, under.maxY, accuracy: 0.001)
        XCTAssertEqual(layout.size.height, under.maxY + 4, accuracy: 0.001)
        // On an iPad it starts at the column and still crosses the screen.
        let wide = tabled([table([360, 360, 360])], width: 1200, max: 800)
        guard case .table(let pad)? = blocks(wide).first else { return XCTFail("no table") }
        XCTAssertEqual(pad.card?.minX, 200 + 48)
        XCTAssertEqual(pad.frame, CGRect(x: 0, y: 4, width: 1200, height: (pad.card?.height ?? 0) + 1))
    }

    /// One that fits stands where a bubble does and scrolls nothing; one
    /// that ends the message has the foot in a bubble under it.
    func testATableThatFitsStandsStillAndOneAtTheEndHasTheFootUnderIt() {
        let layout = tabled([table([100, 100])], faces: false)
        guard case .table(let card)? = blocks(layout).first else { return XCTFail("no table") }
        XCTAssertEqual(card.frame.minX, 12)
        XCTAssertEqual(card.frame.width, 200)
        XCTAssertEqual(card.contentSize.width, 200)
        XCTAssertEqual(card.card?.minX, 0)
        XCTAssertEqual(layout.bubbles.count, 1)
        XCTAssertEqual(layout.bubble.width, 50 + 1 + 22)
        XCTAssertEqual(layout.bubble.minY, 4 + (card.card?.height ?? 0) + 8, accuracy: 0.001)
        XCTAssertTrue(layout.bubble.contains(layout.time))
    }

    /// An automation's name is in the message's first bubble, in one of its
    /// own over a table that opens it; its face is beside the last.
    func testAnAutomationsNameIsOverTheFirstBubble() {
        let name = CGSize(width: 60, height: 18), time = CGSize(width: 50, height: 14)
        let table = table([100, 100])
        func layout(_ blocks: [MarkdownLayout.Block]) -> AgentReplyLayout {
            AgentReplyLayout(width: 390, faces: true, name: name, tables: [.markdown(blocks)], time: time, showsFace: true, top: 4, bottom: 4)
        }
        // No table: as a member's.
        let words = layout([.text(fixed(100, 24))])
        XCTAssertEqual(words.bubbles.count, 1)
        assertRect(words.name, CGRect(x: 59, y: 10, width: 60, height: 18))
        // Parted by a table: in the first bubble alone, the face by the last.
        let parted = layout([.text(fixed(100, 24)), table, .text(fixed(100, 24))])
        XCTAssertEqual(parted.bubbles.count, 2)
        assertRect(parted.name, CGRect(x: 59, y: 10, width: 60, height: 18))
        XCTAssertEqual(parted.face?.maxY ?? 0, parted.bubbles[1].frame.maxY, accuracy: 0.001)
        // Opened by a table: a bubble of its own over it.
        let opened = layout([table, .text(fixed(100, 24))])
        XCTAssertEqual(opened.bubbles.count, 2)
        XCTAssertTrue(opened.bubbles[0].frame.contains(opened.name ?? .null))
        guard case .table(let card)? = blocks(opened).first else { return XCTFail("no table") }
        XCTAssertGreaterThan(card.frame.minY, opened.bubbles[0].frame.maxY)
        XCTAssertLessThan(card.frame.maxY, opened.bubbles[1].frame.minY)
    }

    /// With no table the message is laid out as before.
    func testWordsWithNoTableAreOneBubble() {
        let blocks: [MarkdownLayout.Block] = [.text(fixed(100, 24)), .quote([table([100, 100])])]
        let layout = tabled(blocks)
        XCTAssertEqual(layout, AgentReplyLayout(width: 390, faces: true, name: nil, parts: [.markdown(blocks)], time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4))
        XCTAssertEqual(layout.bubbles.map(\.frame), [layout.bubble])
    }

    /// The agent's work: a row planned at `rowWidth`, 16 in from its side,
    /// moved so its words start where a bubble's do, and hugged.
    func testAQuietBubbleHugsItsRow() {
        XCTAssertEqual(QuietBubbleLayout.rowWidth(width: 390), 390 - 12 - 12 - 22 + 32)
        let layout = QuietBubbleLayout(width: 390, right: 116, height: 32, top: 4, bottom: 1)
        assertRect(layout.bubble, CGRect(x: 12, y: 4, width: 122, height: 32))
        XCTAssertEqual(layout.offset, CGPoint(x: 7, y: 4))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 37))
        let whole = QuietBubbleLayout(width: 390, right: nil, height: 24, foot: 8, top: 1, bottom: 4)
        assertRect(whole.bubble, CGRect(x: 12, y: 1, width: 366, height: 32))
        // What it asks stops where its words do.
        XCTAssertEqual(QuietBubbleLayout.rowWidth(width: 390, words: true), 390 - 12 - 36 - 22 + 32)
        let asks = QuietBubbleLayout(width: 390, words: true, right: nil, height: 24, top: 1, bottom: 4)
        assertRect(asks.bubble, CGRect(x: 12, y: 1, width: 342, height: 24))
        let faced = QuietBubbleLayout(width: 390, faces: true, showsFace: true, right: 116, height: 32, top: 4, bottom: 1)
        assertRect(faced.bubble, CGRect(x: 48, y: 4, width: 122, height: 32))
        XCTAssertEqual(faced.face, CGRect(x: 12, y: 8, width: 28, height: 28))
        XCTAssertNil(layout.face)
        let wide = QuietBubbleLayout(width: 1200, maxContentWidth: 800, right: 5_000, height: 32, top: 0, bottom: 0)
        assertRect(wide.bubble, CGRect(x: 212, y: 0, width: 480, height: 32))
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
