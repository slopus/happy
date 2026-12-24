import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class WarningToastLayoutTests: XCTestCase {
    private func label(_ lineHeight: CGFloat = 20, perLine: CGFloat = 400, words: CGFloat) -> Measurable {
        Measurable { width in
            let lines = max(1, ceil(words / max(1, min(width, perLine))))
            return CGSize(width: min(width, words), height: lines * lineHeight)
        }
    }

    /// Under the bar, in the safe area: 8 down, 16 in, its words 16 in
    /// and centred down a 44 card, the close button a 44 square at the right.
    func testAOneLineToastOnAPhone() {
        let layout = WarningToastLayout(size: CGSize(width: 390, height: 844), safeArea: LayoutInsets(top: 91, bottom: 34), label: label(words: 160))
        XCTAssertEqual(layout.frame, CGRect(x: 16, y: 99, width: 358, height: 44))
        XCTAssertEqual(layout.label, CGRect(x: 16, y: 12, width: 298, height: 20))
        XCTAssertEqual(layout.close, CGRect(x: 314, y: 0, width: 44, height: 44))
    }

    /// More words, or a larger text size: as many lines as they need, 12
    /// over and under them, from the same top; the close button stays at
    /// the top right.
    func testALongerOneGrowsDownAndCutsNothing() {
        let size = CGSize(width: 390, height: 844), safeArea = LayoutInsets(top: 91, bottom: 34)
        let layout = WarningToastLayout(size: size, safeArea: safeArea, label: label(words: 800))
        XCTAssertEqual(layout.frame, CGRect(x: 16, y: 99, width: 358, height: 84), "three lines of 20, and 12 each side")
        XCTAssertEqual(layout.label, CGRect(x: 16, y: 12, width: 298, height: 60))
        XCTAssertEqual(layout.close, CGRect(x: 314, y: 0, width: 44, height: 44))
        let large = WarningToastLayout(size: size, safeArea: safeArea, label: label(32, words: 800))
        XCTAssertEqual(large.frame.minY, 99)
        XCTAssertEqual(large.label.height, 96, "every line of the larger text")
        XCTAssertEqual(large.frame.height, 120)
    }

    /// No wider than 440, centred in what the safe area's sides leave.
    func testOnATabletAndAPhoneHeldSideways() {
        let tablet = WarningToastLayout(size: CGSize(width: 1024, height: 768), safeArea: LayoutInsets(top: 74), label: label(words: 160))
        XCTAssertEqual(tablet.frame, CGRect(x: 292, y: 82, width: 440, height: 44))
        let sideways = WarningToastLayout(size: CGSize(width: 844, height: 390), safeArea: LayoutInsets(top: 44, left: 47, bottom: 21, right: 47), label: label(words: 160))
        XCTAssertEqual(sideways.frame, CGRect(x: 202, y: 52, width: 440, height: 44))
        let narrow = WarningToastLayout(size: CGSize(width: 320, height: 568), safeArea: LayoutInsets(top: 64, left: 0, bottom: 0, right: 0), label: label(words: 160))
        XCTAssertEqual(narrow.frame, CGRect(x: 16, y: 72, width: 288, height: 44))
        XCTAssertEqual(narrow.label.width, 228)
    }

    /// No room at all: nothing negative.
    func testNoRoom() {
        let layout = WarningToastLayout(size: .zero, safeArea: .zero, label: label(words: 160))
        XCTAssertEqual(layout.frame.width, 0)
        XCTAssertEqual(layout.label.width, 0)
    }
}
