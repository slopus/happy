#if canImport(UIKit)
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

@MainActor
final class OnboardingChatOptionTests: XCTestCase {
    func testWrappedAnswerFillsItsTapTargetAndClearsTheNextAnswer() {
        let options = ["Customer support and community management for our mobile and desktop apps", "Internal operations"]
            .map { RoundButton(title: $0, size: .normal, display: .inverted) }
        let column = OnboardingChatLayout.column(width: 375, safeArea: .zero)
        let layout = OnboardingChatLayout.options(options.map { $0.label.measurable }, column: column)
        for (button, frame) in zip(options, layout.frames) {
            button.frame = frame
            button.layoutIfNeeded()
            XCTAssertEqual(button.bounds, button.background.frame)
            XCTAssertTrue(button.bounds.contains(button.label.frame))
        }
        XCTAssertGreaterThan(options[0].bounds.height, options[1].bounds.height)
        XCTAssertEqual(options[0].frame.maxY + 8, options[1].frame.minY)
        XCTAssertEqual(options[1].frame.maxY + 12, layout.height)
    }
}
#endif
