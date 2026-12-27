import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class EntityIconPickerLayoutTests: XCTestCase {
    /// An iPhone 17 Pro: the title beside the icon, Upload image under
    /// them, nine colours in a row spread across, five icons a row,
    /// Remove under the grid.
    func testThePickerOnAPhone() {
        let layout = EntityIconPickerLayout(width: 402, safe: LayoutInsets(top: 0, bottom: 34), colors: 9, tiles: 50, removable: true, label: 18)
        XCTAssertEqual(layout.preview, CGRect(x: 20, y: 16, width: 64, height: 64))
        XCTAssertEqual(layout.field, CGRect(x: 98, y: 26, width: 284, height: 44))
        XCTAssertEqual(layout.upload, CGRect(x: 20, y: 96, width: 362, height: 44))
        XCTAssertEqual(layout.colorLabel, CGRect(x: 20, y: 164, width: 362, height: 18))
        XCTAssertEqual(layout.colors.map(\.minX), [20, 61, 103, 144, 185, 226, 268, 309, 350])
        XCTAssertEqual(layout.colors.first, CGRect(x: 20, y: 190, width: 32, height: 32))
        XCTAssertEqual(layout.colors.last?.maxX, 382)
        XCTAssertEqual(layout.gridLabel, CGRect(x: 20, y: 246, width: 362, height: 18))
        XCTAssertEqual(layout.tiles.count, 50)
        XCTAssertEqual(layout.tiles.prefix(6).map(\.origin), [CGPoint(x: 20, y: 272), CGPoint(x: 97, y: 272), CGPoint(x: 173, y: 272),
                                                              CGPoint(x: 250, y: 272), CGPoint(x: 326, y: 272), CGPoint(x: 20, y: 336)])
        XCTAssertEqual(layout.tiles.last, CGRect(x: 326, y: 848, width: 56, height: 56))
        XCTAssertEqual(layout.remove, CGRect(x: 20, y: 928, width: 362, height: 44))
        XCTAssertEqual(layout.contentHeight, 1030)
    }

    /// Without the server's icons: Upload image alone, no colours, no grid.
    func testUploadAloneOnAnOlderServer() {
        let layout = EntityIconPickerLayout(width: 375, safe: .zero, colors: 0, tiles: 0, removable: false, label: 18)
        XCTAssertEqual(layout.field, CGRect(x: 98, y: 26, width: 257, height: 44))
        XCTAssertEqual(layout.upload, CGRect(x: 20, y: 96, width: 335, height: 44))
        XCTAssertNil(layout.colorLabel)
        XCTAssertEqual(layout.colors, [])
        XCTAssertNil(layout.gridLabel)
        XCTAssertEqual(layout.tiles, [])
        XCTAssertNil(layout.remove)
        XCTAssertEqual(layout.contentHeight, 164)
        let removable = EntityIconPickerLayout(width: 375, safe: .zero, colors: 0, tiles: 0, removable: true, label: 18)
        XCTAssertEqual(removable.remove, CGRect(x: 20, y: 156, width: 335, height: 44))
    }

    /// The Emoji tab: the tabs under Upload image, the search field under
    /// them, then a category a section, seven emoji a row, Remove last.
    func testTheEmojiTab() {
        let layout = EntityIconPickerLayout(width: 402, safe: LayoutInsets(top: 0, bottom: 34), segments: true, colors: 0, search: true,
                                            grids: [.init(count: 10), .init(count: 0), .init(count: 3)], tile: EntityIconPickerMetrics.emojiTile,
                                            removable: true, label: 18)
        XCTAssertEqual(layout.upload, CGRect(x: 20, y: 96, width: 362, height: 44))
        XCTAssertEqual(layout.segments, CGRect(x: 20, y: 164, width: 362, height: 32))
        XCTAssertNil(layout.colorLabel)
        XCTAssertEqual(layout.search, CGRect(x: 20, y: 220, width: 362, height: 36))
        XCTAssertEqual(layout.sections.count, 2)
        XCTAssertEqual(layout.sections[0].label, CGRect(x: 20, y: 280, width: 362, height: 18))
        XCTAssertEqual(layout.sections[0].tiles.prefix(8).map(\.minX), [20, 73, 126, 179, 232, 285, 338, 20])
        XCTAssertEqual(layout.sections[0].tiles[7], CGRect(x: 20, y: 358, width: 44, height: 44))
        XCTAssertEqual(layout.sections[0].tiles.last, CGRect(x: 126, y: 358, width: 44, height: 44))
        XCTAssertEqual(layout.sections[1].label, CGRect(x: 20, y: 426, width: 362, height: 18))
        XCTAssertEqual(layout.sections[1].tiles.last, CGRect(x: 126, y: 452, width: 44, height: 44))
        XCTAssertEqual(layout.remove, CGRect(x: 20, y: 520, width: 362, height: 44))
        XCTAssertEqual(layout.contentHeight, 622)
    }

    /// The Icons tab among others: the tabs, then the colours over the icons.
    func testTheIconsTabUnderTheTabs() {
        let layout = EntityIconPickerLayout(width: 402, safe: .zero, segments: true, colors: 9, search: false, grids: [.init(count: 50)],
                                            tile: EntityIconPickerMetrics.tile, removable: false, label: 18)
        XCTAssertEqual(layout.segments, CGRect(x: 20, y: 164, width: 362, height: 32))
        XCTAssertEqual(layout.colorLabel, CGRect(x: 20, y: 220, width: 362, height: 18))
        XCTAssertEqual(layout.colors.first, CGRect(x: 20, y: 246, width: 32, height: 32))
        XCTAssertNil(layout.search)
        XCTAssertEqual(layout.gridLabel, CGRect(x: 20, y: 302, width: 362, height: 18))
        XCTAssertEqual(layout.tiles.first, CGRect(x: 20, y: 328, width: 56, height: 56))
    }

    /// Sideways, the sides keep off the notch; a narrow row shrinks its dots.
    func testSidesAndANarrowRow() {
        let sideways = EntityIconPickerLayout(width: 874, safe: LayoutInsets(left: 62, right: 62), colors: 9, tiles: 3, removable: false, label: 18)
        XCTAssertEqual(sideways.preview.minX, 82)
        XCTAssertEqual(sideways.colors.last?.maxX, 792)
        let narrow = EntityIconPickerLayout(width: 240, safe: .zero, colors: 9, tiles: 3, removable: false, label: 18)
        XCTAssertEqual(narrow.colors.first?.width, 16)
        XCTAssertEqual(narrow.colors.last?.maxX, 220)
        XCTAssertEqual(narrow.tiles.map(\.minX), [20, 92, 164])
    }
}
