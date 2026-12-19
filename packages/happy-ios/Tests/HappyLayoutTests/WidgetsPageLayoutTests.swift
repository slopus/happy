import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// The Widgets page: the placeholder first, then each widget's name,
/// description, card and buttons down one column.
final class WidgetsPageLayoutTests: XCTestCase {
    func testTheColumnIsInsetAndCentredUnderItsMaximum() {
        XCTAssertEqual(WidgetsPageLayout.column(width: 390, maxWidth: 800).x, 16)
        XCTAssertEqual(WidgetsPageLayout.column(width: 390, maxWidth: 800).width, 358)
        XCTAssertEqual(WidgetsPageLayout.column(width: 1000, maxWidth: 800).x, 100)
        XCTAssertEqual(WidgetsPageLayout.column(width: 1000, maxWidth: 800).width, 800)
    }

    func testTheEmptyPageIsThePlaceholderAlone() {
        let result = WidgetsPageLayout.layout(width: 390, maxWidth: 800, top: 10, bottom: 20, placeholderTitle: 22, placeholderDetail: 40, sections: [])
        // 22 + 4 + 40 words, 16 above and below.
        XCTAssertEqual(result.placeholder, CGRect(x: 16, y: 10, width: 358, height: 98))
        XCTAssertEqual(result.placeholderGlyph, CGRect(x: 32, y: 45, width: 28, height: 28))
        XCTAssertEqual(result.placeholderTitle, CGRect(x: 72, y: 26, width: 286, height: 22))
        XCTAssertEqual(result.placeholderDetail, CGRect(x: 72, y: 52, width: 286, height: 40))
        XCTAssertEqual(WidgetsPageLayout.placeholderTextWidth(column: 358), 286)
        XCTAssertTrue(result.sections.isEmpty)
        XCTAssertEqual(result.contentHeight, 128)
    }

    func testEachWidgetStacksItsNameDescriptionCardAndButtons() {
        let sections = [
            WidgetsPageLayout.Section(title: 22, description: 20, card: 120, buttons: [110, 50]),
            WidgetsPageLayout.Section(title: 22, description: 0, card: 80, buttons: [110]),
        ]
        let result = WidgetsPageLayout.layout(width: 390, maxWidth: 800, top: 0, bottom: 0, placeholderTitle: 22, placeholderDetail: 40, sections: sections)
        let first = result.sections[0]
        XCTAssertEqual(first.title, CGRect(x: 16, y: 126, width: 358, height: 22))
        XCTAssertEqual(first.description, CGRect(x: 16, y: 150, width: 358, height: 20))
        XCTAssertEqual(first.card, CGRect(x: 16, y: 178, width: 358, height: 120))
        XCTAssertEqual(first.buttons, [CGRect(x: 16, y: 302, width: 110, height: 44), CGRect(x: 146, y: 302, width: 50, height: 44)])
        let second = result.sections[1]
        XCTAssertNil(second.description, "no description, no gap for one")
        XCTAssertEqual(second.title.minY, 374)
        XCTAssertEqual(second.card, CGRect(x: 16, y: 404, width: 358, height: 80))
        XCTAssertEqual(result.contentHeight, 532)
    }

    func testAButtonNeverRunsPastTheColumn() {
        let result = WidgetsPageLayout.layout(width: 200, maxWidth: 800, top: 0, bottom: 0, placeholderTitle: 20, placeholderDetail: 20,
                                              sections: [WidgetsPageLayout.Section(title: 20, description: 0, card: 50, buttons: [120, 120])])
        XCTAssertEqual(result.sections[0].buttons[1].maxX, 184)
    }
}
