import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// Where the person picks the card (an iPad, an iPhone Duo): the full
/// card's collapse button before send, and the compact card's options
/// button always there for the way back.
final class RowToggleLayoutTests: XCTestCase {
    private let width: CGFloat = 600

    private func card(compact: Bool, chips: Bool = true, toggles: Bool = true, zenMode: Bool = false) -> AgentInputCardLayout {
        AgentInputCardLayout(.init(
            width: width,
            textContentHeight: 0,
            hasText: false,
            showsAdd: true,
            model: chips ? .init(labelSize: CGSize(width: 60, height: 17)) : nil,
            effort: chips ? .init(labelSize: CGSize(width: 40, height: 17)) : nil,
            separator: chips ? CGSize(width: 5, height: 17) : .zero,
            zenMode: zenMode,
            compact: compact,
            offersRowToggle: toggles
        ))
    }

    func testTheFullCardsCollapseStandsWhereTheCompactCardsOptionsDo() throws {
        let full = card(compact: false)
        let collapse = try XCTUnwrap(full.collapse)
        XCTAssertEqual(collapse, CGRect(x: 498, y: 52, width: 42, height: 42))
        XCTAssertEqual(collapse.maxX, full.primary.minX - 8)
        XCTAssertEqual(collapse.midY, full.primary.midY)
        XCTAssertEqual(collapse.minX, try XCTUnwrap(card(compact: true).options).minX)
        // The chips end before it; the card is no taller.
        XCTAssertEqual(full.middle.maxX, collapse.minX - 2)
        XCTAssertEqual(full.size.height, card(compact: false, toggles: false).size.height)
        XCTAssertLessThanOrEqual(try XCTUnwrap(full.middleContent.effort).frame.maxX, full.middle.width)
    }

    func testWithoutTheToggleTheFullCardIsAsItWas() {
        let plain = card(compact: false, toggles: false)
        XCTAssertNil(plain.collapse)
        XCTAssertEqual(plain.middle.maxX, plain.primary.minX - 8 - 2)
    }

    func testTheCompactCardKeepsItsOptionsForTheWayBack() {
        XCTAssertNotNil(card(compact: true, chips: false).options)
        XCTAssertNotNil(card(compact: true, zenMode: true).options)
        XCTAssertNil(card(compact: true, chips: false, toggles: false).options)
        XCTAssertNil(card(compact: true).collapse)
    }
}

/// An iPhone Duo's vertical bar insets one side only: the transcript and
/// the card give the other side as much, so both stay centred.
final class EvenSidesLayoutTests: XCTestCase {
    func testEvenSidesTakeTheDeeperSide() {
        XCTAssertEqual(LayoutInsets(top: 10, left: 30, bottom: 20, right: 0).evenSides, LayoutInsets(top: 10, left: 30, bottom: 20, right: 30))
        XCTAssertEqual(LayoutInsets(left: 62, right: 62).evenSides, LayoutInsets(left: 62, right: 62))
        XCTAssertEqual(LayoutInsets.zero.evenSides, .zero)
    }

    func testTheChatStaysCentredBesideAVerticalBar() {
        let size = CGSize(width: 700, height: 900)
        let bar = LayoutInsets(top: 0, left: 40, bottom: 20, right: 0)
        let screen = ChatScreenLayout(size: size, safeArea: bar, keyboardTop: size.height) { _ in 100 }
        XCTAssertEqual(screen.list, CGRect(x: 40, y: 0, width: 620, height: 900))
        XCTAssertEqual(screen.list.midX, size.width / 2)
        XCTAssertEqual(screen.card, CGRect(x: 48, y: 772, width: 604, height: 100))
        XCTAssertEqual(screen.card.midX, size.width / 2)
        XCTAssertEqual(ChatScreenLayout.transcript(size: size, safeArea: bar), screen.list)
        // A readable column, narrower than the screen, is centred too.
        let narrow = ChatScreenLayout(size: size, safeArea: bar, keyboardTop: size.height, maxContentWidth: 400) { _ in 100 }
        XCTAssertEqual(narrow.card.midX, size.width / 2)
    }
}
