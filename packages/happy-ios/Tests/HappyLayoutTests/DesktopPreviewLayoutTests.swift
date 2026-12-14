import XCTest
@testable import HappyLayout

final class DesktopPreviewLayoutTests: XCTestCase {
    private let caption = CGSize(width: 180, height: 12)
    private let toggle = [CGSize(width: 50, height: 12), CGSize(width: 28, height: 12)]

    private func layout(width: CGFloat = 345, selfHost: CGSize = CGSize(width: 140, height: 13), target: DesktopPreviewLayout.Target = .selfHost) -> DesktopPreviewLayout {
        DesktopPreviewLayout(width: width, caption: caption, toggleLabels: toggle, selfHost: selfHost, or: CGSize(width: 10, height: 11),
                             resume: CGSize(width: 130, height: 13), target: target)
    }

    /// The window: its bar with the dots and title, then the welcome's
    /// mark, toggle, Self host on this computer, "or" and Resume mobile
    /// onboarding, the controls one width, 68% of the window's, centred.
    func testItIsDesktopsWelcomeInAWindow() {
        let layout = layout()
        XCTAssertEqual(layout.size, CGSize(width: 345, height: 20 + 10 + 16 + 8 + 22 + 7 + 26 + 2 + 11 + 2 + 26 + 12))
        XCTAssertEqual(layout.bar, CGRect(x: 0, y: 0, width: 345, height: 20))
        XCTAssertEqual(layout.dots.first, CGRect(x: 10, y: 7, width: 6, height: 6))
        XCTAssertEqual(layout.caption, CGRect(x: 83, y: 4, width: 180, height: 12))
        XCTAssertEqual(layout.mark, CGRect(x: 165, y: 30, width: 16, height: 16))
        XCTAssertEqual(layout.toggle, CGRect(x: 55, y: 54, width: 235, height: 22))
        XCTAssertEqual(layout.thumb, CGRect(x: 57, y: 56, width: 115.5, height: 18))
        XCTAssertEqual(layout.selfHost.frame, CGRect(x: 55, y: 83, width: 235, height: 26))
        XCTAssertEqual(layout.or, CGRect(x: 168, y: 111, width: 10, height: 11))
        XCTAssertEqual(layout.resume.frame, CGRect(x: 55, y: 124, width: 235, height: 26))
        XCTAssertEqual(layout.selfHost.icon, .zero)
        XCTAssertEqual(layout.resume.icon, CGRect(x: 44, y: 7, width: 13, height: 13))
        XCTAssertEqual(layout.resume.label.minX, layout.resume.icon.maxX + 4)
        XCTAssertEqual(layout.selfHost.frame.width, layout.resume.frame.width)
    }

    /// The cursor's tip is on the pointed button's right part, past its
    /// words and short of its end.
    func testTheCursorPointsAtTheButtonPastItsWords() {
        for target in [DesktopPreviewLayout.Target.selfHost, .resume] {
            let layout = layout(target: target)
            let button = target == .selfHost ? layout.selfHost : layout.resume
            let tip = layout.cursor.origin
            XCTAssertTrue(button.frame.contains(tip), "\(target)")
            XCTAssertGreaterThanOrEqual(tip.x, button.frame.minX + button.label.maxX + 8)
            XCTAssertGreaterThan(tip.x, button.frame.midX)
            XCTAssertLessThanOrEqual(tip.x, button.frame.maxX - 8)
        }
    }

    /// Words wider than their button (large text) shrink into it, never past its padding.
    func testWideWordsShrinkIntoTheButton() {
        let layout = layout(width: 200, selfHost: CGSize(width: 400, height: 20))
        XCTAssertEqual(layout.selfHost.frame.width, 136)
        XCTAssertEqual(layout.selfHost.labelScale, (136 - 16) / 400, accuracy: 0.0001)
        XCTAssertEqual(layout.selfHost.label.maxX, 136 - 8, accuracy: 0.001)
        XCTAssertLessThanOrEqual(layout.cursor.minX, layout.selfHost.frame.maxX - 8)
    }

    /// Compact (a short phone): no mark, and the rest 24 higher.
    func testCompactLeavesOutTheMark() {
        let full = layout(), compact = DesktopPreviewLayout(width: 345, caption: caption, toggleLabels: toggle, selfHost: CGSize(width: 140, height: 13),
                                                           or: CGSize(width: 10, height: 11), resume: CGSize(width: 130, height: 13), target: .resume, compact: true)
        XCTAssertEqual(compact.mark, .zero)
        XCTAssertEqual(compact.toggle, full.toggle.offsetBy(dx: 0, dy: -24))
        XCTAssertEqual(compact.size.height, full.size.height - 24)
    }
}
