import XCTest
@testable import HappyLayout

final class DesktopPreviewLayoutTests: XCTestCase {
    private let caption = CGSize(width: 80, height: 12)

    /// Local: the dots and caption, the toggle with Local chosen, and Self
    /// host on this computer under it, each 89% of a 280 card, centred (rounded).
    func testLocalHasTheToggleOverTheButton() {
        let layout = DesktopPreviewLayout(width: 345, caption: caption, toggleLabels: [CGSize(width: 30, height: 12), CGSize(width: 32, height: 12)],
                                          label: CGSize(width: 150, height: 13), icon: false)
        XCTAssertEqual(layout.size, CGSize(width: 280, height: 8 + 12 + 8 + 24 + 6 + 28 + 12))
        XCTAssertEqual(layout.dots, [CGRect(x: 10, y: 11, width: 6, height: 6), CGRect(x: 20, y: 11, width: 6, height: 6), CGRect(x: 30, y: 11, width: 6, height: 6)])
        XCTAssertEqual(layout.caption, CGRect(x: 100, y: 8, width: 80, height: 12))
        XCTAssertEqual(layout.toggle, CGRect(x: 16, y: 28, width: 249, height: 24))
        XCTAssertEqual(layout.thumb, CGRect(x: 18, y: 30, width: 122.5, height: 20))
        XCTAssertEqual(layout.toggleLabels, [CGRect(x: 64, y: 34, width: 30, height: 12), CGRect(x: 186, y: 34, width: 32, height: 12)])
        XCTAssertEqual(layout.button, CGRect(x: 16, y: 58, width: 249, height: 28))
        XCTAssertEqual(layout.icon, .zero)
        XCTAssertEqual(layout.label, CGRect(x: 50, y: 7.5, width: 150, height: 13))
        XCTAssertEqual(layout.labelScale, 1)
    }

    /// Happy Cloud: no toggle; the mark before Resume mobile onboarding,
    /// the two centred together.
    func testCloudHasTheMarkBeforeTheWords() {
        let layout = DesktopPreviewLayout(width: 280, caption: caption, toggleLabels: [], label: CGSize(width: 160, height: 13), icon: true)
        XCTAssertEqual(layout.toggle, .zero)
        XCTAssertEqual(layout.button, CGRect(x: 16, y: 28, width: 249, height: 28))
        XCTAssertEqual(layout.icon, CGRect(x: 36, y: 7, width: 14, height: 14))
        XCTAssertEqual(layout.label.minX, layout.icon.maxX + 4)
        XCTAssertEqual(layout.size.height, 28 + 28 + 12)
    }

    /// Words wider than the button (large text) shrink into it, never past its padding.
    func testWideWordsShrinkIntoTheButton() {
        let layout = DesktopPreviewLayout(width: 200, caption: caption, toggleLabels: [], label: CGSize(width: 400, height: 20), icon: true)
        XCTAssertEqual(layout.button.width, 178)
        XCTAssertEqual(layout.labelScale, (178 - 16 - 18) / 400, accuracy: 0.0001)
        XCTAssertEqual(layout.icon.minX, 8)
        XCTAssertEqual(layout.label.maxX, 178 - 8, accuracy: 0.001)
    }
}
