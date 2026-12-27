import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// The server's home cards over new work's composer: a greeting over a
/// stack, centred between the bar and the composer, that opens into a
/// list of whole cards running on under the composer.
final class HomeCardsLayoutTests: XCTestCase {
    private typealias M = HomeCardsLayout.Metrics
    /// Two lines of greeting, 22 and 34 high, at any width.
    private let greeting = Measurable { CGSize(width: $0, height: 56) }

    private func collapsed(width: CGFloat = 402, sides: LayoutInsets = .zero, top: CGFloat = 116, bottom: CGFloat, count: Int = 3) -> HomeCardsLayout.Collapsed {
        HomeCardsLayout.collapsed(width: width, sides: sides, top: top, bottom: bottom, greeting: greeting, titleHeight: 20, textHeight: 18, count: count)
    }

    func testTheCollapsedBlockIsCentredBetweenTheBarAndTheComposer() {
        for bottom: CGFloat in [780, 420] {
            let layout = collapsed(bottom: bottom)
            XCTAssertTrue(layout.fits, "bottom \(bottom)")
            XCTAssertEqual(layout.block.midY, (116 + bottom) / 2, accuracy: 0.001, "bottom \(bottom)")
            XCTAssertEqual(layout.block, CGRect(x: M.side, y: layout.block.minY, width: 402 - 2 * M.side, height: 56 + M.greetingToStack + M.pillHeight + 2 * M.behindDrop))
        }
    }

    func testTheGreetingStandsOverThePillAndTwoCardsPeekUnderIt() {
        let layout = collapsed(bottom: 780, count: 5)
        let width = 402 - 2 * M.side
        XCTAssertEqual(layout.greeting, CGRect(x: 0, y: 0, width: width, height: 56))
        XCTAssertEqual(layout.stack, CGRect(x: 0, y: 56 + M.greetingToStack, width: width, height: M.pillHeight + 2 * M.behindDrop))
        XCTAssertEqual(layout.pill, CGRect(x: 0, y: 0, width: width, height: M.pillHeight))
        XCTAssertEqual(layout.behind, [
            CGRect(x: M.behindInset, y: M.behindDrop, width: width - 2 * M.behindInset, height: M.pillHeight),
            CGRect(x: 2 * M.behindInset, y: 2 * M.behindDrop, width: width - 4 * M.behindInset, height: M.pillHeight),
        ], "never more than two behind, however many cards")
    }

    func testOneCardHasNothingBehindIt() throws {
        let layout = collapsed(bottom: 780, count: 1)
        let stack = try XCTUnwrap(layout.stack)
        XCTAssertEqual(layout.behind, [])
        XCTAssertEqual(stack.size, layout.pill.size)
        XCTAssertEqual(layout.block.height, stack.maxY)
        XCTAssertEqual(collapsed(bottom: 780, count: 2).behind.count, 1)
    }

    func testThePillsIconTitleAndTextAreCentredDownIt() {
        let inside = collapsed(bottom: 780).inside
        let width = 402 - 2 * M.side
        XCTAssertEqual(inside.icon, CGRect(x: M.pillPadding, y: (M.pillHeight - M.pillIcon) / 2, width: M.pillIcon, height: M.pillIcon))
        let x = M.pillPadding + M.pillIcon + M.iconToText
        let top = (M.pillHeight - (20 + M.titleToText + 18)) / 2
        XCTAssertEqual(inside.title, CGRect(x: x, y: top, width: width - x - M.pillPadding, height: 20))
        XCTAssertEqual(inside.text, CGRect(x: x, y: top + 20 + M.titleToText, width: width - x - M.pillPadding, height: 18))
    }

    func testAPillWithoutTextCentresItsTitle() {
        let inside = HomeCardsLayout.Pill(width: 300, titleHeight: 20, textHeight: 18, hasText: false)
        XCTAssertEqual(inside.title.midY, M.pillHeight / 2)
        XCTAssertEqual(inside.text.height, 0)
    }

    /// Greeting 56, 24, and the stack of 98: 178 in all.
    func testShortOfRoomItGivesWayInsideTheRoom() {
        func layout(_ room: CGFloat) -> HomeCardsLayout.Collapsed { collapsed(top: 100, bottom: 100 + room) }
        XCTAssertTrue(layout(202).fits)
        // Its margins close up first.
        let tight = layout(186)
        XCTAssertFalse(tight.fits)
        XCTAssertEqual(tight.greeting?.height, 56)
        XCTAssertEqual(tight.block, CGRect(x: 16, y: 104, width: 370, height: 178))
        // Then the greeting goes, and the cards stand in the middle.
        let bare = layout(185)
        XCTAssertNil(bare.greeting)
        XCTAssertEqual(bare.stack, CGRect(x: 0, y: 0, width: 370, height: 98))
        XCTAssertEqual(bare.block, CGRect(x: 16, y: 143.5, width: 370, height: 98))
        // Then the cards behind, then the pill.
        let pill = layout(97)
        XCTAssertEqual(pill.behind, [])
        XCTAssertEqual(pill.stack, CGRect(x: 0, y: 0, width: 370, height: 80))
        XCTAssertEqual(pill.block, CGRect(x: 16, y: 108.5, width: 370, height: 80))
        XCTAssertNotNil(layout(80).stack)
        XCTAssertNil(layout(79).stack)
    }

    func testItIsNeverOverTheBarOrTheComposer() {
        for room in stride(from: CGFloat(0), through: 400, by: 1) {
            let layout = collapsed(top: 80, bottom: 80 + room)
            XCTAssertGreaterThanOrEqual(layout.block.minY, 80, "\(room)")
            XCTAssertLessThanOrEqual(layout.block.maxY, 80 + room, "\(room)")
        }
    }

    func testTheColumnKeepsToTheSafeAreaAndAMaximumWidth() {
        let wide = collapsed(width: 1024, bottom: 780)
        XCTAssertEqual(wide.block, CGRect(x: (1024 - M.maxWidth) / 2, y: wide.block.minY, width: M.maxWidth, height: wide.block.height))
        let sideways = collapsed(width: 874, sides: LayoutInsets(left: 62, right: 62), bottom: 300)
        XCTAssertEqual(sideways.block.minX, 62 + (750 - M.maxWidth) / 2)
    }

    func testAWholeCardHasItsTitleBesideTheIconTextUnderAndTheButtonAcross() {
        let card = HomeCardsLayout.Card(width: 370, title: .fixed(width: 200, height: 44), text: .fixed(width: 300, height: 60))
        let inner = 370 - 2 * M.cardPadding
        XCTAssertEqual(card.icon, CGRect(x: M.cardPadding, y: M.cardPadding, width: M.cardIcon, height: M.cardIcon))
        let titleX = M.cardPadding + M.cardIcon + M.cardIconToTitle
        XCTAssertEqual(card.title, CGRect(x: titleX, y: M.cardPadding, width: 370 - titleX - M.cardPadding, height: 44), "a title taller than the icon runs down from its top")
        let textY = M.cardPadding + 44 + M.cardTitleToText
        XCTAssertEqual(card.text, CGRect(x: M.cardPadding, y: textY, width: inner, height: 60))
        XCTAssertEqual(card.button, CGRect(x: M.cardPadding, y: textY + 60 + M.cardTextToButton, width: inner, height: M.buttonHeight))
        XCTAssertEqual(card.size, CGSize(width: 370, height: card.button.maxY + M.cardPadding))
    }

    func testAOneLineTitleSitsCentredOnTheIcon() {
        let card = HomeCardsLayout.Card(width: 370, title: .fixed(width: 100, height: 22), text: nil)
        XCTAssertEqual(card.title.midY, card.icon.midY)
        XCTAssertEqual(card.text.height, 0)
        XCTAssertEqual(card.button.minY, card.icon.maxY + M.cardTextToButton)
    }

    func testTheExpandedListRunsUnderTheComposerWithCloseAtItsTopRight() {
        let cards: [(title: Measurable, text: Measurable?)] = [
            (.fixed(width: 100, height: 22), .fixed(width: 100, height: 40)),
            (.fixed(width: 100, height: 44), nil),
        ]
        let layout = HomeCardsLayout.expanded(width: 402, height: 874, top: 116, bottom: 760, cards: cards)
        let width = 402 - 2 * M.side
        XCTAssertEqual(layout.list, CGRect(x: 0, y: 0, width: 402, height: 874))
        XCTAssertEqual(layout.insetTop, 116)
        XCTAssertEqual(layout.insetBottom, 874 - 760 + M.margin, "the last card scrolls clear of the composer")
        XCTAssertEqual(layout.close, CGRect(x: M.side + width - M.closeSize, y: 0, width: M.closeSize, height: M.closeSize))
        let first = HomeCardsLayout.Card(width: width, title: cards[0].title, text: cards[0].text)
        let second = HomeCardsLayout.Card(width: width, title: cards[1].title, text: nil)
        XCTAssertEqual(layout.cards, [
            CGRect(x: M.side, y: M.closeSize + M.closeToCards, width: width, height: first.size.height),
            CGRect(x: M.side, y: M.closeSize + M.closeToCards + first.size.height + M.cardGap, width: width, height: second.size.height),
        ])
        XCTAssertEqual(layout.insides, [first, second])
        XCTAssertEqual(layout.contentHeight, layout.cards[1].maxY)
    }
}
