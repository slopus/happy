import XCTest
@testable import HappyLayout

final class SetupStepCardLayoutTests: XCTestCase {
    private typealias M = SetupStepCardLayout.Metrics

    func testSkipAfterTheSecondaryAtTheFootsEnd() {
        // Other (37 wide) and Skip (30): each word in its own room, Skip last; the pill takes the rest.
        let layout = SetupStepCardLayout(width: 334, body: 60, secondary: 37, tertiary: 30)
        XCTAssertEqual(layout.foot, CGRect(x: 14, y: 136, width: 306, height: 44))
        XCTAssertEqual(layout.tertiary, CGRect(x: 250, y: 136, width: 70, height: 44))
        XCTAssertEqual(layout.secondary, CGRect(x: 173, y: 136, width: 77, height: 44))
        XCTAssertEqual(layout.primary, CGRect(x: 14, y: 136, width: 159, height: 44))
        // Two words share less of the foot: each at most 30% of it.
        let long = SetupStepCardLayout(width: 334, body: 60, secondary: 400, tertiary: 400)
        XCTAssertEqual(long.secondary?.width, 91)
        XCTAssertEqual(long.tertiary?.width, 91)
        XCTAssertEqual(long.primary.width, 124)
        XCTAssertNil(SetupStepCardLayout(width: 334, body: 60, secondary: 37).tertiary)
    }

    func testFramesAtAnIPhoneColumn() {
        // Three lines of body (60), a second action whose words are 37 wide.
        let layout = SetupStepCardLayout(width: 334, body: 60, secondary: 37)
        XCTAssertEqual(layout.tile, CGRect(x: 14, y: 14, width: 40, height: 40))
        XCTAssertEqual(layout.title, CGRect(x: 66, y: 14, width: 254, height: 22))
        XCTAssertEqual(layout.status, CGRect(x: 66, y: 36, width: 254, height: 18))
        XCTAssertEqual(layout.body, CGRect(x: 14, y: 64, width: 306, height: 60))
        XCTAssertEqual(layout.foot, CGRect(x: 14, y: 136, width: 306, height: 44))
        XCTAssertEqual(layout.secondary, CGRect(x: 243, y: 136, width: 77, height: 44))
        XCTAssertEqual(layout.primary, CGRect(x: 14, y: 136, width: 229, height: 44))
        XCTAssertEqual(layout.size, CGSize(width: 334, height: 194))
        // The result, in the foot's own coordinates.
        XCTAssertEqual(layout.resultGlyph, CGRect(x: 14, y: 13, width: 18, height: 18))
        XCTAssertEqual(layout.resultText, CGRect(x: 40, y: 12, width: 252, height: 20))
        XCTAssertEqual(layout.resultLong, CGRect(x: 40, y: 6, width: 252, height: 32))
    }

    /// A card's size is its width's and its words': the phase changes what
    /// is in the foot, never the foot, so finishing a step moves nothing.
    func testTheFootIsOneBoxWhateverItHolds() {
        for width in [CGFloat(259), 288, 334, 360] {
            for body in [CGFloat(20), 40, 60] {
                let open = SetupStepCardLayout(width: width, body: body, secondary: 44)
                let alone = SetupStepCardLayout(width: width, body: body)
                XCTAssertEqual(open.size, alone.size)
                XCTAssertEqual(open.foot, alone.foot)
                XCTAssertEqual(open.foot.height, 44)
                XCTAssertEqual(open.size.height, open.foot.maxY + M.padding)
                // The actions fill the foot between them.
                XCTAssertEqual(open.primary.minX, open.foot.minX)
                XCTAssertEqual(open.secondary?.maxX, open.foot.maxX)
                XCTAssertEqual(open.primary.maxX + M.gap, open.secondary?.minX)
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
        XCTAssertEqual(SetupStepCardLayout(width: 334, body: 20).body.height, 20)
        XCTAssertEqual(SetupStepCardLayout(width: 334, body: 38).body.height, 40)
        XCTAssertEqual(SetupStepCardLayout(width: 334, body: 60).body.height, 60)
        XCTAssertEqual(SetupStepCardLayout(width: 334, body: 100).body.height, 60)
        XCTAssertEqual(SetupStepCardLayout(width: 334, body: 0).body.height, 20)
        XCTAssertEqual(SetupStepCardLayout.bodyWidth(334), 306)
    }

    /// The computer's two long actions, one over the other, in a foot as
    /// tall as both; and the agent's own words, whole.
    func testAStackedFootAndTheAgentsWholeBody() {
        let layout = SetupStepCardLayout(width: 334, title: 44, body: 137, whole: true, stack: .init(primary: 44, secondary: 56))
        XCTAssertEqual(layout.title, CGRect(x: 66, y: 14, width: 254, height: 44))
        XCTAssertEqual(layout.status, CGRect(x: 66, y: 58, width: 254, height: 18))
        XCTAssertEqual(layout.body, CGRect(x: 14, y: 86, width: 306, height: 137))
        XCTAssertEqual(layout.foot, CGRect(x: 14, y: 235, width: 306, height: 102))
        XCTAssertEqual(layout.primary, CGRect(x: 14, y: 235, width: 306, height: 44))
        XCTAssertEqual(layout.secondary, CGRect(x: 14, y: 281, width: 306, height: 56))
        XCTAssertEqual(layout.size, CGSize(width: 334, height: 351))
        // The result: every step's 44 pt box, in the middle of the two actions' room.
        let result = layout.stackedResult(.fixed(width: 100, height: 20))
        XCTAssertEqual(result.box, CGRect(x: 14, y: 264, width: 306, height: 44))
        XCTAssertEqual(result.glyph, layout.resultGlyph)
        XCTAssertEqual(result.text, layout.resultText)
        // Words of two lines get the room for them, never more than the foot's.
        XCTAssertEqual(layout.stackedResult(.fixed(width: 252, height: 40)).box, CGRect(x: 14, y: 254, width: 306, height: 64))
        XCTAssertEqual(layout.stackedResult(.fixed(width: 252, height: 200)).box, layout.foot)
        // Without any of it, a card is as it was.
        XCTAssertEqual(SetupStepCardLayout(width: 334, title: 20, body: 60, secondary: 37), SetupStepCardLayout(width: 334, body: 60, secondary: 37))
    }

    /// A step written out in its message has only the foot under it: the
    /// same 44 pt box across the message's width, whatever it holds.
    func testAStepWrittenInItsMessageIsOnlyTheFoot() {
        let open = SetupStepCardLayout.foot(width: 300, secondary: 37)
        XCTAssertEqual(open.size, CGSize(width: 300, height: 44))
        XCTAssertEqual(open.foot, CGRect(x: 0, y: 0, width: 300, height: 44))
        XCTAssertEqual(open.primary, CGRect(x: 0, y: 0, width: 223, height: 44))
        XCTAssertEqual(open.secondary, CGRect(x: 223, y: 0, width: 77, height: 44))
        for rect in [open.tile, open.title, open.status, open.body] { XCTAssertEqual(rect, .zero) }
        // Its result, in the foot's own coordinates, as a card's.
        XCTAssertEqual(open.resultGlyph, CGRect(x: 14, y: 13, width: 18, height: 18))
        XCTAssertEqual(open.resultText, CGRect(x: 40, y: 12, width: 246, height: 20))
        // With or without a second action, it is the same box.
        let alone = SetupStepCardLayout.foot(width: 300)
        XCTAssertEqual(alone.size, open.size)
        XCTAssertEqual(alone.foot, open.foot)
        XCTAssertEqual(alone.primary, alone.foot)
        XCTAssertNil(alone.secondary)
    }

    func testALongSecondActionLeavesThePrimaryItsWords() {
        let layout = SetupStepCardLayout(width: 259, body: 40, secondary: 400)
        // 40% of the 231 inside.
        XCTAssertEqual(layout.secondary?.width, 92)
        XCTAssertEqual(layout.primary.width, 139)
    }

    /// The AI step's finds are a row each between the body and the foot,
    /// which moves down by theirs alone; the rest stays where it was.
    func testFoundSignInsAreARowEachOverTheFoot() {
        let plain = SetupStepCardLayout(width: 334, body: 40, secondary: 37)
        let found = SetupStepCardLayout(width: 334, body: 40, secondary: 37, found: 2)
        XCTAssertEqual(plain.rows, [])
        XCTAssertEqual(found.rows, [CGRect(x: 14, y: 116, width: 306, height: 48), CGRect(x: 14, y: 172, width: 306, height: 48)])
        XCTAssertEqual(plain.foot, CGRect(x: 14, y: 116, width: 306, height: 44))
        XCTAssertEqual(found.foot, CGRect(x: 14, y: 228, width: 306, height: 44))
        XCTAssertEqual(found.size, CGSize(width: 334, height: plain.size.height + 112))
        for (a, b) in [(found.tile, plain.tile), (found.title, plain.title), (found.body, plain.body)] { XCTAssertEqual(a, b) }
        XCTAssertEqual(found.primary.width, plain.primary.width)
        // In a row: its name over where it was, the action at its end.
        XCTAssertEqual(found.rowTitle, CGRect(x: 14, y: 6, width: 220, height: 20))
        XCTAssertEqual(found.rowDetail, CGRect(x: 14, y: 26, width: 220, height: 16))
        XCTAssertEqual(found.rowAction, CGRect(x: 234, y: 0, width: 72, height: 48))
        // Only the foot, for a step written in its message: no rows.
        XCTAssertEqual(SetupStepCardLayout.foot(width: 300).rows, [])
    }
}
