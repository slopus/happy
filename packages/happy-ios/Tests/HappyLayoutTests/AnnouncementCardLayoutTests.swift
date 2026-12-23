import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class AnnouncementCardLayoutTests: XCTestCase {
    private func words(_ length: CGFloat, lineHeight: CGFloat = 20) -> Measurable {
        Measurable { width in
            guard length > 0 else { return .zero }
            let lines = max(1, ceil(length / max(1, width)))
            return CGSize(width: min(width, length), height: lines * lineHeight)
        }
    }

    /// Under the bar, 8 down and 16 in; the icon 16 in, twice a row's mark
    /// (60) and centred down; the words 12 after it, centred down too; the
    /// close button a 48 square at the top right.
    func testWithTheIconOnAPhone() {
        let layout = AnnouncementCardLayout(size: CGSize(width: 402, height: 874), safeArea: LayoutInsets(top: 116, bottom: 34), hasIcon: true,
                                            title: words(200), body: words(200))
        XCTAssertEqual(layout.frame, CGRect(x: 16, y: 124, width: 370, height: 84))
        XCTAssertEqual(layout.icon, CGRect(x: 16, y: 12, width: 60, height: 60))
        XCTAssertEqual(layout.title, CGRect(x: 88, y: 21, width: 234, height: 20))
        XCTAssertEqual(layout.body, CGRect(x: 88, y: 43, width: 234, height: 20))
        XCTAssertEqual(layout.close, CGRect(x: 322, y: 0, width: 48, height: 48))
        XCTAssertEqual(layout.room, 92, "the content under it moves down by its height and the gap")
    }

    /// Words taller than the icon grow the card; nothing is cut.
    func testLongWordsGrowIt() {
        let layout = AnnouncementCardLayout(size: CGSize(width: 375, height: 667), safeArea: LayoutInsets(top: 64), hasIcon: true,
                                            title: words(400), body: words(500))
        XCTAssertEqual(layout.title.height, 40)
        XCTAssertEqual(layout.body.height, 60)
        XCTAssertEqual(layout.frame.height, 126, "two and three lines, 2 between and 12 over and under")
        XCTAssertEqual(layout.icon.minY, 33, "the icon centred down")
    }

    /// Without an icon the words start 16 in.
    func testWithoutAnIcon() {
        let layout = AnnouncementCardLayout(size: CGSize(width: 402, height: 874), safeArea: LayoutInsets(top: 116), title: words(80), body: words(0))
        XCTAssertEqual(layout.frame.height, 48)
        XCTAssertEqual(layout.icon, .zero)
        XCTAssertEqual(layout.title, CGRect(x: 16, y: 14, width: 306, height: 20))
    }

    /// No wider than 440, centred in what the safe area's sides leave.
    func testOnATablet() {
        let layout = AnnouncementCardLayout(size: CGSize(width: 1024, height: 768), safeArea: LayoutInsets(top: 74), hasIcon: true, title: words(80), body: words(200))
        XCTAssertEqual(layout.frame, CGRect(x: 292, y: 82, width: 440, height: 84))
    }

    /// No room at all: nothing negative.
    func testNoRoom() {
        let layout = AnnouncementCardLayout(size: .zero, safeArea: .zero, hasIcon: true, title: words(80), body: words(200))
        XCTAssertGreaterThanOrEqual(layout.frame.width, 0)
        XCTAssertGreaterThanOrEqual(layout.title.width, 0)
    }
}
