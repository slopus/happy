import Foundation
import HappyLayout
import XCTest

final class BrowserLayoutTests: XCTestCase {
    func testSpaceBackAndUnobstructedContentInsets() {
        let portrait = SpacePageLayout(width: 402, safe: .init(top: 62, bottom: 34), rightToLeft: false)
        XCTAssertEqual(portrait.back, CGRect(x: 16, y: 70, width: 44, height: 44))
        XCTAssertEqual(portrait.insets, LayoutInsets(top: 122, bottom: 34))
        let landscape = SpacePageLayout(width: 874, safe: .init(top: -1, left: 42, bottom: 20, right: 62), rightToLeft: true)
        XCTAssertEqual(landscape.back, CGRect(x: 752, y: 8, width: 44, height: 44))
        XCTAssertEqual(landscape.insets, LayoutInsets(top: 60, left: 42, bottom: 20, right: 62))
    }

    func testSpaceActionsAndViewersSitAtTheOtherEndLevelWithBack() {
        let portrait = SpacePageLayout(width: 402, safe: .init(top: 62, bottom: 34), rightToLeft: false)
        XCTAssertEqual(portrait.actions, CGRect(x: 342, y: 70, width: 44, height: 44))
        XCTAssertEqual(portrait.viewers, CGRect(x: 246, y: 74, width: 88, height: 36))
        let landscape = SpacePageLayout(width: 874, safe: .init(top: -1, left: 42, bottom: 20, right: 62), rightToLeft: true)
        XCTAssertEqual(landscape.actions, CGRect(x: 58, y: 8, width: 44, height: 44))
        XCTAssertEqual(landscape.viewers, CGRect(x: 110, y: 12, width: 88, height: 36))
    }
    func testPageRunsUnderTheHeaderToTheBottomEdge() {
        let result = BrowserLayout(size: CGSize(width: 402, height: 874), top: 116)
        XCTAssertEqual(result.web, CGRect(x: 0, y: 0, width: 402, height: 874))
        XCTAssertEqual(result.failure, CGRect(x: 0, y: 0, width: 402, height: 874))
        XCTAssertEqual(result.progress, CGRect(x: 0, y: 116, width: 402, height: 2.5))
        // The page is told the header covers its top; the home indicator is its own safe area.
        XCTAssertEqual(result.obscured, LayoutInsets(top: 116))
    }

    func testLandscapeAndTheHeaderNeverMoveThePage() {
        let landscape = BrowserLayout(size: CGSize(width: 874, height: 402), top: 68)
        XCTAssertEqual(landscape.web, CGRect(x: 0, y: 0, width: 874, height: 402))
        XCTAssertEqual(landscape.progress, CGRect(x: 0, y: 68, width: 874, height: 2.5))
        // Before the header is there, only the bar is elsewhere.
        let bare = BrowserLayout(size: CGSize(width: 402, height: 874), top: 0)
        XCTAssertEqual(bare.web, CGRect(x: 0, y: 0, width: 402, height: 874))
        XCTAssertEqual(bare.progress, CGRect(x: 0, y: 0, width: 402, height: 2.5))
        XCTAssertEqual(BrowserLayout(size: CGSize(width: 100, height: 50), top: 80).progress, CGRect(x: 0, y: 50, width: 100, height: 2.5))
        XCTAssertEqual(landscape.obscured, LayoutInsets(top: 68))
        XCTAssertEqual(bare.obscured, LayoutInsets())
        XCTAssertEqual(BrowserLayout(size: CGSize(width: 100, height: 50), top: 80).obscured, LayoutInsets(top: 50))
    }

    func testProgressFill() {
        let bar = CGSize(width: 402, height: 2.5)
        XCTAssertEqual(BrowserLayout.progressFill(bar: bar, value: 0.25), CGRect(x: 0, y: 0, width: 100.5, height: 2.5))
        XCTAssertEqual(BrowserLayout.progressFill(bar: bar, value: 1.5), CGRect(x: 0, y: 0, width: 402, height: 2.5))
        XCTAssertEqual(BrowserLayout.progressFill(bar: bar, value: -1), CGRect(x: 0, y: 0, width: 0, height: 2.5))
        XCTAssertEqual(BrowserLayout.progressFill(bar: bar, value: .nan), CGRect(x: 0, y: 0, width: 0, height: 2.5))
    }

    private let title = Measurable { _ in CGSize(width: 250, height: 25) }
    private let message = Measurable { width in CGSize(width: width, height: 60) }

    func testFailureOnAPhone() {
        let insets = LayoutInsets(top: 116, bottom: 34)
        XCTAssertEqual(BrowserFailureLayout.textWidth(size: CGSize(width: 402, height: 874), insets: insets), 320)
        let result = BrowserFailureLayout(size: CGSize(width: 402, height: 874), insets: insets, title: title, message: message, button: CGSize(width: 140, height: 48))
        XCTAssertEqual(result.icon, CGRect(x: 175, y: 337.5, width: 52, height: 52))
        XCTAssertEqual(result.title, CGRect(x: 41, y: 405.5, width: 320, height: 25))
        XCTAssertEqual(result.message, CGRect(x: 41, y: 438.5, width: 320, height: 60))
        XCTAssertEqual(result.button, CGRect(x: 131, y: 522.5, width: 140, height: 48))
    }

    func testFailureInLandscapeCentresBetweenTheSideInsets() {
        let result = BrowserFailureLayout(size: CGSize(width: 874, height: 402), insets: LayoutInsets(top: 68, left: 62, bottom: 21, right: 62), title: title, message: message, button: CGSize(width: 140, height: 48))
        XCTAssertEqual(result.icon, CGRect(x: 411, y: 84, width: 52, height: 52))
        XCTAssertEqual(result.title, CGRect(x: 277, y: 152, width: 320, height: 25))
        XCTAssertEqual(result.message, CGRect(x: 277, y: 185, width: 320, height: 60))
        XCTAssertEqual(result.button, CGRect(x: 367, y: 269, width: 140, height: 48))
    }

    func testTallFailureStartsUnderTheHeader() {
        let long = Measurable { width in CGSize(width: width, height: 400) }
        let result = BrowserFailureLayout(size: CGSize(width: 874, height: 402), insets: LayoutInsets(top: 68, left: 62, bottom: 21, right: 62), title: title, message: long, button: CGSize(width: 140, height: 48))
        XCTAssertEqual(result.icon.minY, 68)
        XCTAssertEqual(result.button.minY, 68 + 52 + 16 + 25 + 8 + 400 + 24)
    }

    func testFailureWithoutMessageAndANarrowScreen() {
        let result = BrowserFailureLayout(size: CGSize(width: 320, height: 568), insets: LayoutInsets(top: 64), title: title, message: Measurable { _ in .zero }, button: CGSize(width: 300, height: 48))
        XCTAssertEqual(BrowserFailureLayout.textWidth(size: CGSize(width: 320, height: 568), insets: LayoutInsets(top: 64)), 256)
        // 52 + 16 + 25 + 24 + 48 = 165, centred in 504 and lifted 24.
        XCTAssertEqual(result.icon, CGRect(x: 134, y: 209.5, width: 52, height: 52))
        XCTAssertEqual(result.title, CGRect(x: 32, y: 277.5, width: 256, height: 25))
        XCTAssertEqual(result.message, CGRect(x: 32, y: 302.5, width: 256, height: 0))
        XCTAssertEqual(result.button, CGRect(x: 32, y: 326.5, width: 256, height: 48))
    }

    func testWaitingWordsSitUnderTheLoadingSpinner() {
        let words = Measurable.fixed(width: 150, height: 20)
        let phone = ConnectionWaitLayout(size: CGSize(width: 402, height: 874), insets: LayoutInsets(top: 116, bottom: 34), text: words)
        XCTAssertEqual(phone.spinner, CGRect(x: 191, y: 468, width: 20, height: 20))
        XCTAssertEqual(phone.spinner, ArtifactMediaLayout.spinner(size: CGSize(width: 402, height: 874), safeArea: LayoutInsets(top: 116, bottom: 34)))
        XCTAssertEqual(phone.text, CGRect(x: 41, y: 500, width: 320, height: 20))
        let side = ConnectionWaitLayout(size: CGSize(width: 320, height: 568), insets: LayoutInsets(top: 64, left: 40), text: words)
        XCTAssertEqual(side.spinner.midX, 180)
        XCTAssertEqual(side.text, CGRect(x: 72, y: 338, width: 216, height: 20))
    }

    func testAnAppUnderABarStartsBelowIt() {
        XCTAssertEqual(BrowserLayout(size: CGSize(width: 402, height: 874), top: 116).underBar, CGRect(x: 0, y: 116, width: 402, height: 758))
        XCTAssertEqual(BrowserLayout(size: CGSize(width: 402, height: 60), top: 116).underBar.height, 0)
    }
}
