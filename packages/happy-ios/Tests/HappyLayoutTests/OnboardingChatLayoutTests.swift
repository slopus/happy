import XCTest
@testable import HappyLayout

final class OnboardingChatLayoutTests: XCTestCase {
    private let column = CGRect(x: 16, y: 0, width: 343, height: 0)

    func testThreeShortOptionsKeepTheirRowsOnSE() {
        let layout = OnboardingChatLayout.options([54, 86, 90].map { .fixed(width: $0, height: 20) }, column: column)
        XCTAssertEqual(layout.frames, [
            CGRect(x: 16, y: 8, width: 98, height: 44),
            CGRect(x: 122, y: 8, width: 130, height: 44),
            CGRect(x: 16, y: 60, width: 134, height: 44),
        ])
        XCTAssertEqual(layout.height, 116)
        XCTAssertEqual(OnboardingChatLayout.options([], column: column).height, 0)
    }

    func testNextRowClearsTheWholeWrappedButton() {
        let wraps = Measurable { CGSize(width: 600, height: $0 < 600 ? 60 : 20) }
        let layout = OnboardingChatLayout.options([wraps, .fixed(width: 130, height: 20), wraps], column: column)
        XCTAssertEqual(layout.frames, [
            CGRect(x: 16, y: 8, width: 343, height: 76),
            CGRect(x: 16, y: 92, width: 174, height: 44),
            CGRect(x: 16, y: 144, width: 343, height: 76),
        ])
        XCTAssertEqual(layout.height, 232)
    }

    func testLongAnswersScrollBelowTheQuestionEvenAsTheKeyboardLeaves() {
        let options = OnboardingChatLayout.options(Array(repeating: .fixed(width: 800, height: 100), count: 8), column: column)
        XCTAssertEqual(options.height, 1004)
        XCTAssertEqual(options.frames.last, CGRect(x: 16, y: 876, width: 343, height: 116))
        let size = CGSize(width: 375, height: 667)
        let screen = OnboardingChatLayout.screen(size: size, safeArea: .zero, keyboardTop: nil, footer: options.height, barBottom: 74)
        XCTAssertEqual(screen.transcript, CGRect(x: 0, y: 0, width: 375, height: 194))
        XCTAssertEqual(screen.footer, CGRect(x: 0, y: 194, width: 375, height: 473))
        let typing = OnboardingChatLayout.screen(size: size, safeArea: .zero, keyboardTop: 407, footer: options.height, barBottom: 74)
        XCTAssertEqual(typing.transcript, screen.transcript)
        XCTAssertEqual(typing.footer, CGRect(x: 0, y: 194, width: 375, height: 213))
    }

    func testShortOptionsAndTextFieldStayAtTheBottom() {
        let size = CGSize(width: 402, height: 874)
        let safe = LayoutInsets(top: 116, bottom: 34)
        let options = OnboardingChatLayout.screen(size: size, safeArea: safe, keyboardTop: nil, footer: 116, barBottom: 116)
        XCTAssertEqual(options.footer, CGRect(x: 0, y: 724, width: 402, height: 116))
        let text = OnboardingChatLayout.screen(size: size, safeArea: safe, keyboardTop: 546, footer: 70, barBottom: 116)
        XCTAssertEqual(text.footer, CGRect(x: 0, y: 476, width: 402, height: 70))
    }
}
