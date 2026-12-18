import XCTest
@testable import HappyLayout

final class SetupStepCardLayoutTests: XCTestCase {
    private typealias M = SetupStepCardLayout.Metrics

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

    func testALongSecondActionLeavesThePrimaryItsWords() {
        let layout = SetupStepCardLayout(width: 259, body: 40, secondary: 400)
        // 40% of the 231 inside.
        XCTAssertEqual(layout.secondary?.width, 92)
        XCTAssertEqual(layout.primary.width, 139)
    }
}
