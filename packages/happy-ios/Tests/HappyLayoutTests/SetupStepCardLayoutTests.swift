import XCTest
@testable import HappyLayout

final class SetupStepCardLayoutTests: XCTestCase {
    private typealias M = SetupStepCardLayout.Metrics

    func testThePrimaryIsLastAfterOtherAndSkip() {
        // Other (37 wide) and Skip (30): each word in its own room, level with the card's words; the pill takes the rest, to the end.
        let layout = SetupStepCardLayout(width: 334, body: 54, secondary: 37, tertiary: 30)
        XCTAssertEqual(layout.foot, CGRect(x: 16, y: 134, width: 302, height: 44))
        XCTAssertEqual(layout.secondary, CGRect(x: -4, y: 134, width: 77, height: 44))
        XCTAssertEqual(layout.tertiary, CGRect(x: 73, y: 134, width: 70, height: 44))
        XCTAssertEqual(layout.primary, CGRect(x: 143, y: 134, width: 175, height: 44))
        // Two words share less of the foot: each at most 30% of it.
        let long = SetupStepCardLayout(width: 334, body: 54, secondary: 400, tertiary: 400)
        XCTAssertEqual(long.secondary?.width, 90)
        XCTAssertEqual(long.tertiary?.width, 90)
        XCTAssertEqual(long.primary.width, 142)
        XCTAssertNil(SetupStepCardLayout(width: 334, body: 54, secondary: 37).tertiary)
    }

    func testFramesAtAnIPhoneColumn() {
        // Three lines of body (54), a second action whose words are 37 wide.
        let layout = SetupStepCardLayout(width: 334, body: 54, secondary: 37)
        XCTAssertEqual(layout.tile, CGRect(x: 16, y: 16, width: 40, height: 40))
        XCTAssertEqual(layout.title, CGRect(x: 68, y: 16, width: 250, height: 22))
        XCTAssertEqual(layout.status, CGRect(x: 68, y: 38, width: 250, height: 18))
        XCTAssertEqual(layout.body, CGRect(x: 16, y: 68, width: 302, height: 54))
        XCTAssertEqual(layout.foot, CGRect(x: 16, y: 134, width: 302, height: 44))
        XCTAssertEqual(layout.secondary, CGRect(x: -4, y: 134, width: 77, height: 44))
        XCTAssertEqual(layout.primary, CGRect(x: 73, y: 134, width: 245, height: 44))
        XCTAssertEqual(layout.size, CGSize(width: 334, height: 194))
        // The result, in the foot's own coordinates.
        XCTAssertEqual(layout.resultGlyph, CGRect(x: 16, y: 13, width: 18, height: 18))
        XCTAssertEqual(layout.resultText, CGRect(x: 42, y: 12, width: 244, height: 20))
        XCTAssertEqual(layout.resultLong, CGRect(x: 42, y: 4, width: 244, height: 36))
    }

    /// A card's size is its width's and its words': the phase changes what
    /// is in the foot, never the foot, so finishing a step moves nothing.
    func testTheFootIsOneBoxWhateverItHolds() {
        for width in [CGFloat(259), 288, 334, 360] {
            for body in [CGFloat(18), 36, 54] {
                let open = SetupStepCardLayout(width: width, body: body, secondary: 44)
                let alone = SetupStepCardLayout(width: width, body: body)
                XCTAssertEqual(open.size, alone.size)
                XCTAssertEqual(open.foot, alone.foot)
                XCTAssertEqual(open.foot.height, 44)
                XCTAssertEqual(open.size.height, open.foot.maxY + M.padding)
                // The actions fill the foot between them.
                XCTAssertEqual(open.secondary?.minX, open.foot.minX - M.secondaryPadding)
                XCTAssertEqual(open.primary.minX, open.secondary?.maxX)
                XCTAssertEqual(open.primary.maxX, open.foot.maxX)
                XCTAssertEqual(alone.primary, alone.foot)
                // The result stays inside the foot.
                let box = CGRect(origin: .zero, size: open.foot.size)
                XCTAssertTrue(box.contains(open.resultGlyph))
                XCTAssertTrue(box.contains(open.resultText))
                XCTAssertTrue(box.contains(open.resultLong))
            }
        }
    }

    func testTheBodyTakesItsLinesUpToThree() {
        for (height, room) in [(18, 18), (34, 36), (54, 54), (100, 54), (0, 18)] as [(CGFloat, CGFloat)] {
            XCTAssertEqual(SetupStepCardLayout(width: 334, body: height).body.height, room)
        }
        XCTAssertEqual(SetupStepCardLayout.bodyWidth(334), 302)
    }

    /// The computer's two long actions, one over the other, in a foot as
    /// tall as both; and the agent's own words, whole.
    func testAStackedFootAndTheAgentsWholeBody() {
        let layout = SetupStepCardLayout(width: 334, title: 44, body: 137, whole: true, stack: .init(primary: 44, secondary: 56))
        XCTAssertEqual(layout.title, CGRect(x: 68, y: 16, width: 250, height: 44))
        XCTAssertEqual(layout.status, CGRect(x: 68, y: 60, width: 250, height: 18))
        XCTAssertEqual(layout.body, CGRect(x: 16, y: 90, width: 302, height: 137))
        XCTAssertEqual(layout.foot, CGRect(x: 16, y: 239, width: 302, height: 102))
        XCTAssertEqual(layout.primary, CGRect(x: 16, y: 297, width: 302, height: 44))
        XCTAssertEqual(layout.secondary, CGRect(x: 16, y: 239, width: 302, height: 56))
        XCTAssertEqual(layout.size, CGSize(width: 334, height: 357))
        // The result: every step's 44 pt box, in the middle of the two actions' room.
        let result = layout.stackedResult(.fixed(width: 100, height: 20))
        XCTAssertEqual(result.box, CGRect(x: 16, y: 268, width: 302, height: 44))
        XCTAssertEqual(result.glyph, layout.resultGlyph)
        XCTAssertEqual(result.text, layout.resultText)
        // Words of two lines get the room for them, never more than the foot's.
        XCTAssertEqual(layout.stackedResult(.fixed(width: 244, height: 40)).box, CGRect(x: 16, y: 258, width: 302, height: 64))
        XCTAssertEqual(layout.stackedResult(.fixed(width: 244, height: 200)).box, layout.foot)
        // One action alone keeps no room for a second.
        let alone = SetupStepCardLayout(width: 334, title: 44, body: 137, whole: true, stack: .init(primary: 44))
        XCTAssertEqual(alone.primary, CGRect(x: 16, y: 239, width: 302, height: 44))
        XCTAssertEqual(alone.foot, alone.primary)
        XCTAssertNil(alone.secondary)
        XCTAssertEqual(alone.size.height, 299)
        // Without any of it, a card is as it was.
        XCTAssertEqual(SetupStepCardLayout(width: 334, title: 20, body: 60, secondary: 37), SetupStepCardLayout(width: 334, body: 60, secondary: 37))
    }

    /// A step written out in its message has only the foot under it: the
    /// same 44 pt box across the message's width, whatever it holds.
    func testAStepWrittenInItsMessageIsOnlyTheFoot() {
        let open = SetupStepCardLayout.foot(width: 300, secondary: 37)
        XCTAssertEqual(open.size, CGSize(width: 300, height: 44))
        XCTAssertEqual(open.foot, CGRect(x: 0, y: 0, width: 300, height: 44))
        XCTAssertEqual(open.primary, CGRect(x: 77, y: 0, width: 223, height: 44))
        XCTAssertEqual(open.secondary, CGRect(x: 0, y: 0, width: 77, height: 44))
        for rect in [open.tile, open.title, open.status, open.body] { XCTAssertEqual(rect, .zero) }
        // Its result, in the foot's own coordinates, as a card's.
        XCTAssertEqual(open.resultGlyph, CGRect(x: 16, y: 13, width: 18, height: 18))
        XCTAssertEqual(open.resultText, CGRect(x: 42, y: 12, width: 242, height: 20))
        // With or without a second action, it is the same box.
        let alone = SetupStepCardLayout.foot(width: 300)
        XCTAssertEqual(alone.size, open.size)
        XCTAssertEqual(alone.foot, open.foot)
        XCTAssertEqual(alone.primary, alone.foot)
        XCTAssertNil(alone.secondary)
    }

    func testALongSecondActionLeavesThePrimaryItsWords() {
        let layout = SetupStepCardLayout(width: 259, body: 40, secondary: 400)
        // 40% of the 227 inside.
        XCTAssertEqual(layout.secondary?.width, 90)
        XCTAssertEqual(layout.primary.width, 157)
    }

    /// The AI step's finds are a row each between the body and the foot,
    /// which moves down by theirs alone; the rest stays where it was.
    func testFoundSignInsAreARowEachOverTheFoot() {
        let plain = SetupStepCardLayout(width: 334, body: 36, secondary: 37)
        let found = SetupStepCardLayout(width: 334, body: 36, secondary: 37, found: 2)
        XCTAssertEqual(plain.rows, [])
        XCTAssertEqual(found.rows, [CGRect(x: 16, y: 116, width: 302, height: 56), CGRect(x: 16, y: 180, width: 302, height: 56)])
        XCTAssertEqual(plain.foot, CGRect(x: 16, y: 116, width: 302, height: 44))
        XCTAssertEqual(found.foot, CGRect(x: 16, y: 248, width: 302, height: 44))
        XCTAssertEqual(found.size, CGSize(width: 334, height: plain.size.height + 132))
        for (a, b) in [(found.tile, plain.tile), (found.title, plain.title), (found.body, plain.body)] { XCTAssertEqual(a, b) }
        XCTAssertEqual(found.primary.width, plain.primary.width)
        // In a row: its mark, its name over where it was, the action at its end.
        XCTAssertEqual(found.rowMark, CGRect(x: 12, y: 12, width: 32, height: 32))
        XCTAssertEqual(found.rowTitle, CGRect(x: 56, y: 9, width: 174, height: 20))
        XCTAssertEqual(found.rowDetail, CGRect(x: 56, y: 29, width: 174, height: 18))
        XCTAssertEqual(found.rowAction, CGRect(x: 230, y: 0, width: 72, height: 56))
        // Only the foot, for a step written in its message: no rows.
        XCTAssertEqual(SetupStepCardLayout.foot(width: 300).rows, [])
    }
}
