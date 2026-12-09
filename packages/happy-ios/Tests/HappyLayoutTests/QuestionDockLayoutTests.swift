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

    func testOnlyOneTickFromAFewOptionsIsDocked() {
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 2), .row(2))
        XCTAssertEqual(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 4), .column(4))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 1))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: false, options: 5))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 1, multiSelect: true, options: 2))
        XCTAssertNil(QuestionDockLayout.buttons(prompts: 2, multiSelect: false, options: 2))
    }
}
