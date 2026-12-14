import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class QuestionDockLayoutTests: XCTestCase {
    func testTwoOptionsGoSideBySide() {
        let layout = QuestionDockLayout(width: 370, labelHeight: 16, questionHeight: 22, buttons: .row(2))
        XCTAssertEqual(layout.label, CGRect(x: 14, y: 14, width: 342, height: 16))
        XCTAssertEqual(layout.question, CGRect(x: 14, y: 34, width: 342, height: 22))
        XCTAssertEqual(layout.buttons, [
            CGRect(x: 14, y: 66, width: 167, height: 40),
            CGRect(x: 189, y: 66, width: 167, height: 40),
        ])
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 120))
    }

    func testThreeOptionsGoOneUnderAnother() {
        let layout = QuestionDockLayout(width: 370, labelHeight: 16, questionHeight: 44, buttons: .column(3))
        XCTAssertEqual(layout.buttons, [
            CGRect(x: 14, y: 88, width: 342, height: 40),
            CGRect(x: 14, y: 136, width: 342, height: 40),
            CGRect(x: 14, y: 184, width: 342, height: 40),
        ])
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 238))
    }

    /// The agent's words go between the label and the question, 8 above it.
    func testTheAgentsWordsSitOverTheQuestion() {
        let layout = QuestionDockLayout(width: 370, labelHeight: 16, contextHeight: 38, questionHeight: 22, buttons: .row(2))
        XCTAssertEqual(layout.context, CGRect(x: 14, y: 34, width: 342, height: 38))
        XCTAssertEqual(layout.question, CGRect(x: 14, y: 80, width: 342, height: 22))
        XCTAssertEqual(layout.buttons[0], CGRect(x: 14, y: 112, width: 167, height: 40))
        XCTAssertEqual(layout.size, CGSize(width: 370, height: 166))
        XCTAssertNil(QuestionDockLayout(width: 370, labelHeight: 16, questionHeight: 22, buttons: .row(2)).context)
    }

    /// A few words above it still dock; a long text, a code block or a
    /// table is answered in the transcript.
    func testOnlyAShortContextIsDocked() {
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: nil), .row(2))
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: "  \n "), .row(2))
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: "The fence is **wood**."), .row(2))
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: "One.\n\nTwo.\n\nThree.\n\nFour."), .row(2))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: "One.\nTwo.\nThree.\nFour.\nFive."))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: String(repeating: "a", count: 281)))
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: String(repeating: "a", count: 280)), .row(2))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: "```\nrm -rf build\n```"))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2, context: "| a | b |\n| - | - |"))
    }

    func testOnlyOneTickFromAFewOptionsIsDocked() {
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2), .row(2))
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 4), .column(4))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 1))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 5))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: true, options: 2))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 2, multiSelect: false, options: 2))
    }
}
