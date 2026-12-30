import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class ChatRowSlideTests: XCTestCase {
    func testABubbleKeepsToItsTrailingEdgeAndWordsToTheirLeadingOne() {
        // A panel wider than the column narrows: both its margins do too.
        XCTAssertEqual(ChatRowSlide.offset(from: rect(700, 0, 184, 40), to: rect(616, 0, 184, 40), width: 816), 84)
        XCTAssertEqual(ChatRowSlide.offset(from: rect(116, 0, 768, 80), to: rect(24, 0, 768, 80), width: 816), 92)
        // One narrower than it: the agent's words don't move at their leading edge.
        XCTAssertEqual(ChatRowSlide.offset(from: rect(16, 0, 568, 80), to: rect(16, 0, 368, 120), width: 400), 0)
        XCTAssertEqual(ChatRowSlide.offset(from: rect(384, 0, 200, 40), to: rect(184, 0, 200, 40), width: 400), 200)
        // A bubble that wraps anew: its trailing edge still.
        XCTAssertEqual(ChatRowSlide.offset(from: rect(184, 0, 400, 40), to: rect(84, 0, 300, 66), width: 400), 200)
        // A bubble at the left, someone else's or a right-to-left screen's.
        XCTAssertEqual(ChatRowSlide.offset(from: rect(16, 0, 200, 40), to: rect(16, 0, 200, 40), width: 400), 0)
    }

    func testACentredLabelStaysInTheMiddle() {
        XCTAssertEqual(ChatRowSlide.offset(from: rect(250, 0, 100, 20), to: rect(150, 0, 100, 20), width: 400), 100)
    }

    func testAMessageRewrapsWhenItsSizeChangesNotItsPlace() {
        XCTAssertFalse(ChatRowSlide.rewraps(from: rect(700, 0, 184, 40), to: rect(616, 0, 184, 40)))
        XCTAssertTrue(ChatRowSlide.rewraps(from: rect(184, 0, 400, 40), to: rect(84, 0, 300, 66)))
        XCTAssertFalse(ChatRowSlide.rewraps(from: .null, to: rect(84, 0, 300, 66)))
    }

    func testNothingShownNeverSlides() {
        XCTAssertEqual(ChatRowSlide.offset(from: .null, to: rect(16, 0, 200, 40), width: 400), 0)
    }
}
