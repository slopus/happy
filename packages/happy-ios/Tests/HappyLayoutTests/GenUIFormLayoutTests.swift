import Foundation
import HappyLayout
import XCTest

/// A Gen UI form's frames (the cluster's FORMS.md): fixed by the field's
/// props and the text size, never by what is typed or picked.
final class GenUIFormLayoutTests: XCTestCase {
    func testAFieldStacksItsLabelItsBoxAndTheLineUnderIt() {
        let field = GenUIFieldLayout(width: 326, label: 20, control: GenUIFormMetrics.fieldHeight, note: 18)
        XCTAssertEqual(field.label, CGRect(x: 0, y: 0, width: 326, height: 20))
        XCTAssertEqual(field.control, CGRect(x: 0, y: 28, width: 326, height: 44))
        XCTAssertEqual(field.note, CGRect(x: 0, y: 78, width: 326, height: 18))
        XCTAssertEqual(field.size, CGSize(width: 326, height: 96))
        // Nothing under it: no gap either.
        XCTAssertEqual(GenUIFieldLayout(width: 326, label: 20, control: 104, note: 0).size.height, 132)
    }

    func testAToggleKeepsItsSwitchTrailingAndCentred() {
        let short = GenUIToggleLayout(width: 326) { _ in 20 }
        XCTAssertEqual(short.control, CGRect(x: 275, y: 0, width: 51, height: 31))
        XCTAssertEqual(short.text, CGRect(x: 0, y: 5.5, width: 263, height: 20))
        let tall = GenUIToggleLayout(width: 326) { _ in 42 }
        XCTAssertEqual(tall.control.minY, 5.5)
        XCTAssertEqual(tall.size.height, 42)
    }

    func testAnOptionIsAFingerTallWithItsIndicatorAndGlyphLeading() {
        let plain = GenUIOptionLayout(width: 326) { _ in 20 }
        XCTAssertEqual(plain.indicator, CGRect(x: 0, y: 12, width: 20, height: 20))
        XCTAssertEqual(plain.text, CGRect(x: 32, y: 12, width: 294, height: 20))
        XCTAssertEqual(plain.size.height, 44)
        let described = GenUIOptionLayout(width: 326, icon: 20) { _ in 40 }
        XCTAssertEqual(described.icon, CGRect(x: 32, y: 21, width: 20, height: 20))
        XCTAssertEqual(described.text, CGRect(x: 64, y: 11, width: 262, height: 40))
        XCTAssertEqual(described.size.height, 62)
    }

    func testCardsGoTwoToARowOnAPhoneAndThreeOnAWideColumn() {
        let phone = GenUICardsLayout(width: 326, count: 3) { index, _ in index == 1 ? 160 : 150 }
        XCTAssertEqual(phone.columns, 2)
        XCTAssertEqual(phone.cardWidth, 158)
        XCTAssertEqual(phone.frames, [
            CGRect(x: 0, y: 0, width: 158, height: 160), CGRect(x: 168, y: 0, width: 158, height: 160),
            CGRect(x: 0, y: 170, width: 158, height: 150),
        ])
        XCTAssertEqual(phone.size.height, 320)
        let wide = GenUICardsLayout(width: 668, count: 3) { _, _ in 200 }
        XCTAssertEqual(wide.columns, 3)
        XCTAssertEqual(wide.frames.map(\.minY), [0, 0, 0])
        XCTAssertEqual(GenUICardsLayout(width: 326, count: 0) { _, _ in 1 }.size, CGSize(width: 326, height: 0))
    }
}
