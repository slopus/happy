import XCTest
@testable import HappyLayout

final class DesktopPreviewLayoutTests: XCTestCase {
    private let caption = CGSize(width: 180, height: 12)
    private let toggle = [CGSize(width: 50, height: 12), CGSize(width: 28, height: 12)]

    private func layout(width: CGFloat = 345, resume: CGSize = CGSize(width: 130, height: 13), target: DesktopPreviewLayout.Target = .selfHost,
                        compact: Bool = false) -> DesktopPreviewLayout {
        DesktopPreviewLayout(width: width, caption: caption, toggleLabels: toggle, selfHost: CGSize(width: 120, height: 13), or: CGSize(width: 10, height: 11),
                             resume: resume, target: target, compact: compact)
    }

    /// The window as wide as it is offered: its bar with the dots and
    /// title, then the toggle, Self host on this computer, "or" and Resume
    /// mobile onboarding, one width, the widest words with 20 either side.
    func testItIsDesktopsWelcomeInAWindow() {
        let layout = layout()
        XCTAssertEqual(layout.size, CGSize(width: 345, height: 20 + 18 + 22 + 8 + 26 + 2 + 11 + 2 + 26 + 18))
        XCTAssertEqual(layout.bar, CGRect(x: 0, y: 0, width: 345, height: 20))
        XCTAssertEqual(layout.dots.first, CGRect(x: 10, y: 7, width: 6, height: 6))
        XCTAssertEqual(layout.caption, CGRect(x: 83, y: 4, width: 180, height: 12))
        XCTAssertEqual(layout.toggle, CGRect(x: 88, y: 38, width: 170, height: 22))
        XCTAssertEqual(layout.thumb, CGRect(x: 90, y: 40, width: 83, height: 18))
        XCTAssertEqual(layout.selfHost.frame, CGRect(x: 88, y: 68, width: 170, height: 26))
        XCTAssertEqual(layout.or, CGRect(x: 168, y: 96, width: 10, height: 11))
        XCTAssertEqual(layout.resume.frame, CGRect(x: 88, y: 109, width: 170, height: 26))
        XCTAssertEqual(layout.resume.label, CGRect(x: 20, y: 6.5, width: 130, height: 13))
        XCTAssertEqual(layout.selfHost.label, CGRect(x: 25, y: 6.5, width: 120, height: 13))
    }

    /// A toggle's words wider than the buttons' widen all three alike.
    func testTheToggleAndTheButtonsAreOneWidth() {
        let wide = DesktopPreviewLayout(width: 345, caption: caption, toggleLabels: [CGSize(width: 90, height: 12), CGSize(width: 40, height: 12)],
                                        selfHost: CGSize(width: 120, height: 13), or: CGSize(width: 10, height: 11), resume: CGSize(width: 130, height: 13), target: .resume)
        XCTAssertEqual(wide.toggle.width, 2 * (90 + 20) + 4)
        XCTAssertEqual(wide.selfHost.frame.width, wide.toggle.width)
        XCTAssertEqual(wide.resume.frame.width, wide.toggle.width)
    }

    /// The cursor's tip is inside the pointed button, past its words and short of its end.
    func testTheCursorPointsAtTheButtonPastItsWords() {
        for target in [DesktopPreviewLayout.Target.selfHost, .resume] {
            let layout = layout(target: target)
            let button = target == .selfHost ? layout.selfHost : layout.resume
            let tip = layout.cursor.origin
            XCTAssertTrue(button.frame.contains(tip), "\(target)")
            XCTAssertGreaterThanOrEqual(tip.x, button.frame.minX + button.label.maxX + 6)
            XCTAssertLessThanOrEqual(tip.x, button.frame.maxX - 6)
        }
    }

    /// Words wider than the window allows (large text) shrink into the button, never past its padding.
    func testWideWordsShrinkIntoTheButton() {
        let layout = layout(width: 200, resume: CGSize(width: 400, height: 20))
        XCTAssertEqual(layout.resume.frame.width, 180)
        XCTAssertEqual(layout.resume.labelScale, (180 - 40) / 400, accuracy: 0.0001)
        XCTAssertEqual(layout.resume.label.maxX, 180 - 20, accuracy: 0.001)
    }

    /// Compact (a short phone): 6 less sky above and below.
    func testCompactHasLessSky() {
        let full = layout(), compact = layout(compact: true)
        XCTAssertEqual(compact.toggle, full.toggle.offsetBy(dx: 0, dy: -6))
        XCTAssertEqual(compact.size.height, full.size.height - 12)
    }
}
