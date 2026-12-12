import XCTest
@testable import HappyLayout

final class DesktopSignInCardLayoutTests: XCTestCase {
    /// The column on an iPhone 17 Pro: 393 less 24 a side.
    private let width: CGFloat = 345

    /// Text 9 wide a letter and 22 a line, wrapped to at most two lines.
    private func text(_ letters: Int) -> Measurable {
        Measurable { width in
            let natural = CGFloat(letters) * 9
            guard natural > width, width > 0 else { return CGSize(width: natural, height: 22) }
            return CGSize(width: width, height: 44)
        }
    }

    private func card(_ values: [Int] = [18, 11, 5], opens: Int? = nil, width: CGFloat? = nil) -> DesktopSignInCardLayout {
        let names = [8, 7, 6]
        return DesktopSignInCardLayout(width: width ?? self.width, items: values.indices.map {
            .init(label: text(names[$0]), value: text(values[$0]), opens: $0 == opens)
        }, pixel: 1.0 / 3)
    }

    /// Three rows of 50: the name 18 in, the value ending 18 from the end,
    /// both on the row's middle line.
    func testShortValuesAreOneLineRowsNameLeftValueRight() {
        let card = card()
        XCTAssertEqual(card.height, 150)
        XCTAssertEqual(card.rows.map(\.frame), [0, 50, 100].map { CGRect(x: 0, y: $0, width: 345, height: 50) })
        XCTAssertEqual(card.rows[0].label, CGRect(x: 18, y: 14, width: 72, height: 22))
        XCTAssertEqual(card.rows[0].value, CGRect(x: 345 - 18 - 162, y: 14, width: 162, height: 22))
        XCTAssertEqual(card.rows[2].label, CGRect(x: 18, y: 114, width: 54, height: 22))
        XCTAssertEqual(card.rows[2].value, CGRect(x: 345 - 18 - 45, y: 114, width: 45, height: 22))
        XCTAssertTrue(card.rows.allSatisfy { $0.chevron == .zero })
    }

    /// A hairline over every row but the first, from the text to the card's end.
    func testHairlinesBetweenRowsStartAtTheText() {
        let card = card()
        XCTAssertEqual(card.separators, [50, 100].map { CGRect(x: 18, y: $0, width: 327, height: 1.0 / 3) })
    }

    /// The room kept before the values are known is what short values take.
    func testTheSteadyHeightIsThreeOneLineRows() {
        XCTAssertEqual(DesktopSignInCardLayout.height(rows: 3, line: 22), card().height)
        // Bigger text: a line of 30 and its padding.
        XCTAssertEqual(DesktopSignInCardLayout.height(rows: 3, line: 30), 3 * 56)
    }

    /// A value too long for the room beside its name wraps to a second
    /// line: the row grows, the name stays on the value's first line, and
    /// the rows after it move down.
    func testALongValueTakesTwoLinesAndGrowsItsRow() {
        let card = card([40, 11, 5])
        // 309 of text: the name's 72, the gap's 16, and 221 for the value.
        XCTAssertEqual(card.rows[0].frame, CGRect(x: 0, y: 0, width: 345, height: 70))
        XCTAssertEqual(card.rows[0].label, CGRect(x: 18, y: 13, width: 72, height: 22))
        XCTAssertEqual(card.rows[0].value, CGRect(x: 106, y: 13, width: 221, height: 44))
        XCTAssertEqual(card.rows[1].frame.minY, 70)
        XCTAssertEqual(card.separators[0].minY, 70)
        XCTAssertEqual(card.height, 170)
    }

    /// The row that opens something ends in a chevron, its value before it.
    func testARowThatOpensEndsInAChevron() {
        let card = card(opens: 1)
        let row = card.rows[1]
        XCTAssertEqual(row.chevron, CGRect(x: 345 - 18 - 10, y: 50, width: 10, height: 50))
        XCTAssertEqual(row.value, CGRect(x: 345 - 18 - 10 - 8 - 99, y: 64, width: 99, height: 22))
        XCTAssertEqual(row.label.minX, 18)
        // The other rows are as they were.
        XCTAssertEqual(card.rows[0], self.card().rows[0])
        XCTAssertEqual(card.rows[2], self.card().rows[2])
    }

    /// A name never takes more than 45% of the text's width, so a value
    /// always has room.
    func testANameLeavesTheValueRoom() {
        let card = DesktopSignInCardLayout(width: 200, items: [.init(label: text(30), value: text(4))], pixel: 0.5)
        // 164 of text: the name gets 73 and wraps in this stand-in.
        XCTAssertEqual(card.rows[0].label.width, 73)
        XCTAssertEqual(card.rows[0].value.maxX, 182)
        XCTAssertGreaterThanOrEqual(card.rows[0].value.minX, card.rows[0].label.maxX + 16)
    }

    func testNoRoomAndNoRowsAreEmpty() {
        XCTAssertEqual(DesktopSignInCardLayout(width: 345, items: []).height, 0)
        let none = card(width: 0)
        XCTAssertTrue(none.rows.allSatisfy { $0.label.width == 0 && $0.value.width == 0 })
    }
}
