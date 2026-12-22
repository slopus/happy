import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class EntityIconPickerLayoutTests: XCTestCase {
    /// An iPhone 17 Pro: the title beside the icon, nine colours a row
    /// spread across, five tiles a row, Remove under the grid.
    func testThePickerOnAPhone() {
        let layout = EntityIconPickerLayout(width: 402, safe: LayoutInsets(top: 0, bottom: 34), colors: 9, tiles: 51, removable: true, label: 18)
        XCTAssertEqual(layout.preview, CGRect(x: 20, y: 16, width: 64, height: 64))
        XCTAssertEqual(layout.field, CGRect(x: 98, y: 26, width: 284, height: 44))
        XCTAssertEqual(layout.shapeLabel, CGRect(x: 20, y: 104, width: 362, height: 18))
        XCTAssertEqual(layout.shapes.map(\.minX), [20, 61, 103, 144, 185, 226, 268, 309, 350])
        XCTAssertEqual(layout.shapes.first, CGRect(x: 20, y: 130, width: 32, height: 32))
        XCTAssertEqual(layout.shapes.last?.maxX, 382)
        XCTAssertEqual(layout.fillLabel, CGRect(x: 20, y: 186, width: 362, height: 18))
        XCTAssertEqual(layout.fills.first, CGRect(x: 20, y: 212, width: 32, height: 32))
        XCTAssertEqual(layout.fills.map(\.minX), layout.shapes.map(\.minX))
        XCTAssertEqual(layout.gridLabel, CGRect(x: 20, y: 268, width: 362, height: 18))
        XCTAssertEqual(layout.tiles.count, 51)
        XCTAssertEqual(layout.tiles.prefix(6).map(\.origin), [CGPoint(x: 20, y: 294), CGPoint(x: 97, y: 294), CGPoint(x: 173, y: 294),
                                                              CGPoint(x: 250, y: 294), CGPoint(x: 326, y: 294), CGPoint(x: 20, y: 358)])
        XCTAssertEqual(layout.tiles.last, CGRect(x: 20, y: 934, width: 56, height: 56))
        XCTAssertEqual(layout.remove, CGRect(x: 20, y: 1014, width: 362, height: 44))
        XCTAssertEqual(layout.contentHeight, 1116)
    }

    /// Without the server's icons: no colours, Upload alone, nothing to remove.
    func testUploadAloneOnAnOlderServer() {
        let layout = EntityIconPickerLayout(width: 375, safe: .zero, colors: 0, tiles: 1, removable: false, label: 18)
        XCTAssertNil(layout.shapeLabel)
        XCTAssertNil(layout.fillLabel)
        XCTAssertEqual(layout.shapes, [])
        XCTAssertEqual(layout.fills, [])
        XCTAssertEqual(layout.field, CGRect(x: 98, y: 26, width: 257, height: 44))
        XCTAssertEqual(layout.gridLabel, CGRect(x: 20, y: 104, width: 335, height: 18))
        XCTAssertEqual(layout.tiles, [CGRect(x: 20, y: 130, width: 56, height: 56)])
        XCTAssertNil(layout.remove)
        XCTAssertEqual(layout.contentHeight, 210)
    }

    /// Sideways, the sides keep off the notch; a narrow row shrinks its dots.
    func testSidesAndANarrowRow() {
        let sideways = EntityIconPickerLayout(width: 874, safe: LayoutInsets(left: 62, right: 62), colors: 9, tiles: 3, removable: false, label: 18)
        XCTAssertEqual(sideways.preview.minX, 82)
        XCTAssertEqual(sideways.shapes.last?.maxX, 792)
        let narrow = EntityIconPickerLayout(width: 240, safe: .zero, colors: 9, tiles: 3, removable: false, label: 18)
        XCTAssertEqual(narrow.shapes.first?.width, 16)
        XCTAssertEqual(narrow.shapes.last?.maxX, 220)
        XCTAssertEqual(narrow.tiles.map(\.minX), [20, 92, 164])
    }

    func testTheIconSitsInTheMiddleOfItsTile() {
        XCTAssertEqual(EntityIconPickerLayout.icon(in: CGRect(x: 20, y: 130, width: 56, height: 56)), CGRect(x: 28, y: 138, width: 40, height: 40))
    }
}
