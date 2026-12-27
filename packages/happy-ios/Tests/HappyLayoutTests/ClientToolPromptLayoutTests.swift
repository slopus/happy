import Foundation
import HappyLayout
import XCTest

final class ClientToolPromptLayoutTests: XCTestCase {
    private let safe = LayoutInsets(top: 60, bottom: 34)
    private func layout(_ size: CGSize, note: CGFloat? = nil, value: CGFloat = 22) -> ClientToolPromptLayout {
        ClientToolPromptLayout(size: size, safeArea: safe, title: 28, rows: [.init(label: 16, value: 22), .init(label: 16, value: value)], note: note, buttons: [50, 50, 50])
    }

    func testAPhoneSheetThatFitsItsRequest() {
        let fitting = layout(CGSize(width: 402, height: 500), note: 32)
        XCTAssertEqual(fitting.fittingHeight, 472)
        let whole = layout(CGSize(width: 402, height: 472 + 34), note: 32)
        XCTAssertEqual(whole.title, CGRect(x: 20, y: 8, width: 362, height: 28))
        XCTAssertEqual(whole.card, CGRect(x: 20, y: 52, width: 362, height: 122))
        XCTAssertEqual(whole.rows, [
            .init(label: CGRect(x: 14, y: 14, width: 334, height: 16), value: CGRect(x: 14, y: 32, width: 334, height: 22)),
            .init(label: CGRect(x: 14, y: 68, width: 334, height: 16), value: CGRect(x: 14, y: 86, width: 334, height: 22)),
        ])
        XCTAssertEqual(whole.note, CGRect(x: 20, y: 186, width: 362, height: 32))
        XCTAssertEqual(whole.contentHeight, 218)
        XCTAssertEqual(whole.scroll, CGRect(x: 0, y: 60, width: 402, height: 218))
        XCTAssertEqual(whole.buttons, [
            CGRect(x: 20, y: 294, width: 362, height: 50),
            CGRect(x: 20, y: 352, width: 362, height: 50),
            CGRect(x: 20, y: 410, width: 362, height: 50),
        ])
    }

    func testALongDraftScrollsAboveTheAnswers() {
        let long = layout(CGSize(width: 402, height: 700), value: 2_000)
        XCTAssertEqual(long.scroll, CGRect(x: 0, y: 60, width: 402, height: 412))
        XCTAssertGreaterThan(long.contentHeight, long.scroll.height)
        XCTAssertEqual(long.buttons.last?.maxY, 700 - 34 - 12)
        XCTAssertNil(long.note)
    }

    func testAWideSheetKeepsAReadableColumn() {
        let wide = layout(CGSize(width: 1_000, height: 700))
        XCTAssertEqual(wide.title, CGRect(x: 240, y: 8, width: 520, height: 28))
        XCTAssertEqual(ClientToolPromptLayout.rowWidth(width: 1_000, safeArea: safe), 492)
    }
}
