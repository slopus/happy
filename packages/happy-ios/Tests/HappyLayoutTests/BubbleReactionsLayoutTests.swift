import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for a message's reactions inside its bubble.
final class BubbleReactionsLayoutTests: XCTestCase {
    private typealias M = BubbleReactionsLayout.Metrics
    /// 8 + 20 + 4 + 8 + 10: a chip 50 wide.
    private let chip = BubbleReactionsLayout.Label(emoji: CGSize(width: 20, height: 20), count: CGSize(width: 8, height: 17))
    private let time = MessageStatusLayout(time: CGSize(width: 40, height: 14), marks: false)

    private func chips(_ count: Int) -> [BubbleReactionsLayout.Label] { Array(repeating: chip, count: count) }

    private func assertRect(_ a: CGRect?, _ b: CGRect, file: StaticString = #filePath, line: UInt = #line) {
        guard let a else { return XCTFail("no frame", file: file, line: line) }
        XCTAssertEqual(a.minX, b.minX, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.minY, b.minY, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.width, b.width, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(a.height, b.height, accuracy: 0.001, file: file, line: line)
    }

    private func user(_ text: CGSize, chips count: Int, own: Bool = true, link: LinkPreviewCardLayout.Content? = nil) -> MessageLayout {
        MessageLayout.user(width: 390, text: .fixed(text), linkCard: link, showsStatus: false, delivery: time, trailing: .fixed(CGSize(width: text.width, height: 0)),
                           author: own ? nil : .init(name: nil, showsFace: true), reactions: chips(count), bubbles: .messaging(faces: true), top: 0, bottom: 0)
    }

    func testNoReactionsLayNothingOut() {
        XCTAssertNil(BubbleReactionsLayout(labels: [], available: 300))
        XCTAssertNil(user(CGSize(width: 40, height: 24), chips: 0).reactions)
        XCTAssertEqual(user(CGSize(width: 40, height: 24), chips: 0).bubble?.height, 35)
    }

    func testAChipHoldsItsEmojiAndCount() throws {
        let layout = try XCTUnwrap(BubbleReactionsLayout(labels: chips(2), available: 300))
        assertRect(layout.chips[0].frame, CGRect(x: -3, y: 0, width: 50, height: 28))
        assertRect(layout.chips[0].emoji, CGRect(x: 5, y: 4, width: 20, height: 20))
        assertRect(layout.chips[0].count, CGRect(x: 29, y: 5.5, width: 8, height: 17))
        assertRect(layout.chips[1].frame, CGRect(x: 53, y: 0, width: 50, height: 28))
        XCTAssertEqual(layout.width, 100)
        XCTAssertEqual(layout.lastLine, 103)
        XCTAssertEqual(layout.height, 28)
    }

    func testTheyWrapAtTheColumnSixApart() throws {
        // 50 and 6 between: three take 162, which 156 and the overhangs hold.
        let fits = try XCTUnwrap(BubbleReactionsLayout(labels: chips(3), available: 156))
        XCTAssertEqual(fits.height, 28)
        let wraps = try XCTUnwrap(BubbleReactionsLayout(labels: chips(3), available: 155))
        assertRect(wraps.chips[2].frame, CGRect(x: -3, y: 34, width: 50, height: 28))
        XCTAssertEqual(wraps.height, 62)
        XCTAssertEqual(wraps.lastLine, 47)
    }

    /// At a large text size the pill grows with its emoji.
    func testAPillIsAsTallAsItsEmojiNeeds() throws {
        let label = BubbleReactionsLayout.Label(emoji: CGSize(width: 34, height: 34), count: CGSize(width: 16, height: 30))
        let layout = try XCTUnwrap(BubbleReactionsLayout(labels: [label], available: 300))
        assertRect(layout.chips[0].frame, CGRect(x: -3, y: 0, width: 72, height: 40))
    }

    /// "Ok" with one chip: the bubble widens for the chip and the time
    /// beside it, and the time is by the chip, not by the word.
    func testAShortOwnMessageWidensForTheChipAndTheTime() throws {
        let layout = user(CGSize(width: 20, height: 24), chips: 1)
        let bubble = try XCTUnwrap(layout.bubble), chip = try XCTUnwrap(layout.reactions?.chips.first).frame, delivery = try XCTUnwrap(layout.delivery)
        // The chip's end at 47, the gap's 7 more, the time's box 45, and one over.
        XCTAssertEqual(bubble.width, 47 + 7 + 45 + 1 + 22, accuracy: 0.001)
        XCTAssertEqual(bubble.maxX, 378)
        XCTAssertEqual(chip.minX, bubble.minX + 8, accuracy: 0.001, "the leading edge, the reader's own too")
        XCTAssertEqual(chip.minY, try XCTUnwrap(layout.text).maxY + 6, accuracy: 0.001)
        XCTAssertEqual(bubble.maxY - chip.maxY, 8, accuracy: 0.001)
        XCTAssertEqual(delivery.maxY, bubble.maxY - 32 / 3, accuracy: 0.001, "where it is in any bubble")
        XCTAssertEqual(delivery.maxX, bubble.maxX - 10, accuracy: 0.001)
        XCTAssertGreaterThanOrEqual(delivery.minX + MessageStatusLayout.Metrics.gap, chip.maxX + 12)
        XCTAssertEqual(layout.size.height, bubble.maxY, accuracy: 0.001)
    }

    func testAWideMessageKeepsItsWidth() {
        XCTAssertEqual(user(CGSize(width: 300, height: 48), chips: 2).bubble?.width, 323)
    }

    /// Five chips fill the last line: the time goes under them.
    func testTheTimeTakesTheNextLineWhereItDoesNotFit() throws {
        // Another person's content is 308 wide at most: five end at 271.
        let layout = user(CGSize(width: 20, height: 24), chips: 5, own: false)
        let bubble = try XCTUnwrap(layout.bubble), last = try XCTUnwrap(layout.reactions?.chips.last).frame, delivery = try XCTUnwrap(layout.delivery)
        XCTAssertEqual(delivery.minY, last.maxY + 4, accuracy: 0.001)
        XCTAssertEqual(bubble.maxY, delivery.maxY + 32 / 3, accuracy: 0.001)
        XCTAssertEqual(delivery.maxX, bubble.maxX - 10, accuracy: 0.001)
        XCTAssertLessThanOrEqual(last.maxX, bubble.maxX - 8)
    }

    /// Many wrap within the widest bubble, the face beside its foot.
    func testManyWrapWithinTheWidestBubble() throws {
        let layout = user(CGSize(width: 20, height: 24), chips: 14, own: false)
        let bubble = try XCTUnwrap(layout.bubble), reactions = try XCTUnwrap(layout.reactions)
        XCTAssertLessThanOrEqual(bubble.width, 330)
        XCTAssertEqual(Set(reactions.chips.map(\.frame.minY)).count, 3)
        XCTAssertTrue(reactions.chips.allSatisfy { bubble.insetBy(dx: 7.99, dy: 0).contains($0.frame) })
        XCTAssertEqual(layout.face?.maxY, bubble.maxY)
    }

    func testTheyGoUnderALinksCard() throws {
        let link = LinkPreviewCardLayout.Content(kind: .page, image: nil, title: .fixed(CGSize(width: 100, height: 20)), description: nil)
        let layout = user(CGSize(width: 100, height: 24), chips: 1, link: link)
        XCTAssertEqual(try XCTUnwrap(layout.reactions?.chips.first).frame.minY, try XCTUnwrap(layout.linkCard).frame.maxY + 6, accuracy: 0.001)
    }

    func testPicturesAloneHaveNoBubbleForThem() {
        let layout = MessageLayout.user(width: 390, text: nil, pictures: [.init(width: 800, height: 600)], showsStatus: false, reactions: chips(1), bubbles: .messaging(faces: true))
        XCTAssertNil(layout.reactions)
    }

    // MARK: An agent's

    private func agent(_ parts: [MessageLayout.Part], chips count: Int, ended: CGSize? = nil, own: Bool = false) -> AgentReplyLayout {
        AgentReplyLayout(width: 390, faces: true, own: own, name: nil, parts: parts, reactions: chips(count), time: CGSize(width: 50, height: 14), ended: ended, showsFace: true, top: 4, bottom: 4)
    }

    private func words(_ width: CGFloat) -> MessageLayout.Part { .markdown([.text(.fixed(CGSize(width: width, height: 24)))]) }

    func testAnAgentsTimeSharesTheChipsLine() throws {
        let layout = agent([words(20)], chips: 1)
        let chip = try XCTUnwrap(layout.reactions?.chips.first).frame
        XCTAssertEqual(layout.bubble.width, 47 + 12 + 50 + 1 + 22, accuracy: 0.001)
        XCTAssertEqual(chip.minX, layout.bubble.minX + 8, accuracy: 0.001)
        XCTAssertEqual(layout.bubble.maxY - chip.maxY, 8, accuracy: 0.001)
        XCTAssertEqual(layout.time.maxX, layout.bubble.maxX - 11, accuracy: 0.001)
        XCTAssertEqual(layout.time.maxY, layout.bubble.maxY - (5.5 + 11.0 / 6), accuracy: 0.001)
        XCTAssertEqual(layout.face?.maxY, layout.bubble.maxY)
        XCTAssertEqual(layout.size.height, layout.bubble.maxY + 4, accuracy: 0.001)
    }

    func testAnAgentsFootGoesUnderChipsItDoesNotFitBeside() throws {
        let layout = agent([words(20)], chips: 5, ended: CGSize(width: 110, height: 14))
        let last = try XCTUnwrap(layout.reactions?.chips.last).frame
        XCTAssertEqual(layout.time.minY, last.maxY + 4, accuracy: 0.001)
        XCTAssertEqual(layout.ended?.minX, 59)
        XCTAssertEqual(layout.ended?.midY, layout.time.midY)
        let beside = agent([words(20)], chips: 1, ended: CGSize(width: 110, height: 14))
        XCTAssertEqual(try XCTUnwrap(beside.ended).maxX, beside.time.minX - 12, accuracy: 0.001)
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(beside.ended).minX, try XCTUnwrap(beside.reactions?.chips.first).frame.maxX + 12)
    }

    func testTheReadersOwnForwardStartsThemAtItsLeadingEdge() throws {
        let layout = agent([words(200)], chips: 1, own: true)
        XCTAssertEqual(layout.bubble.maxX, 378)
        XCTAssertEqual(try XCTUnwrap(layout.reactions?.chips.first).frame.minX, layout.bubble.minX + 8, accuracy: 0.001)
    }

    /// Tables part an agent's bubble: the chips are in the last, made for
    /// them under a table that ends the message.
    func testUnderATableTheyAreInTheLastBubble() throws {
        let cell = Measurable.fixed(CGSize(width: 40, height: 24))
        let table = MarkdownLayout.Block.table(.init(columnWidths: [40, 40], rows: [[cell, cell], [cell, cell]]))
        let layout = AgentReplyLayout(width: 390, faces: true, tables: [.markdown([.text(cell), table])], reactions: chips(2), time: CGSize(width: 50, height: 14), showsFace: true, top: 4, bottom: 4)
        XCTAssertEqual(layout.bubbles.count, 2)
        let bubble = layout.bubbles[1].frame, reactions = try XCTUnwrap(layout.reactions)
        XCTAssertTrue(reactions.chips.allSatisfy { bubble.contains($0.frame) })
        XCTAssertEqual(reactions.chips[0].frame.minY - bubble.minY, 8, accuracy: 0.001)
        XCTAssertEqual(bubble.maxY - reactions.chips[0].frame.maxY, 8, accuracy: 0.001)
        let bare = AgentReplyLayout(width: 390, faces: true, tables: [.markdown([.text(cell), table])], reactions: chips(2), time: .zero, showsFace: false, top: 4, bottom: 4)
        XCTAssertEqual(bare.bubbles.count, 2, "with no time, a bubble for them all the same")
    }

    // MARK: Colours

    private func over(_ top: RGBA, _ ground: RGBA) -> RGBA {
        func mix(_ a: Double, _ b: Double) -> Double { a * top.alpha + b * (1 - top.alpha) }
        return RGBA(red: mix(top.red, ground.red), green: mix(top.green, ground.green), blue: mix(top.blue, ground.blue), alpha: 1)
    }

    private func contrast(_ a: RGBA, _ b: RGBA) -> Double {
        func luminance(_ c: RGBA) -> Double {
            func linear(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear(c.red) + 0.7152 * linear(c.green) + 0.0722 * linear(c.blue)
        }
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    func testCountsReadOnTheirChips() {
        for dark in [false, true] {
            func colour(_ token: ColorToken) -> RGBA { dark ? token.dark : token.light }
            func check(_ ink: ColorToken, _ fill: ColorToken, on ground: ColorToken, atLeast: Double) {
                let ratio = contrast(colour(ink), over(colour(fill), colour(ground)))
                XCTAssertGreaterThanOrEqual(ratio, atLeast, "dark \(dark)")
            }
            check(Palette.bubbleReactionText, Palette.bubbleReaction, on: Palette.otherBubble, atLeast: 4.5)
            check(Palette.bubbleReactionMineText, Palette.bubbleReactionMine, on: Palette.otherBubble, atLeast: 4.5)
            check(Palette.ownBubbleReactionMineText, Palette.ownBubbleReactionMine, on: Palette.ownBubble, atLeast: 4.5)
            // White on 18% white over the blue, as the design has it: bold 14.
            check(Palette.ownBubbleReactionText, Palette.ownBubbleReaction, on: Palette.ownBubble, atLeast: 3)
        }
    }
}
