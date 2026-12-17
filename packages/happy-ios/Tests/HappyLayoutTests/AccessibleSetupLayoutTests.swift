import XCTest
@testable import HappyLayout

final class AccessibleSetupLayoutTests: XCTestCase {
    private let size = CGSize(width: 375, height: 667)
    private let safe = LayoutInsets(top: 20, left: 0, bottom: 0, right: 0)

    func testActionsGrowOnlyAsFarAsTheSafeColumn() {
        let short = Measurable.fixed(width: 120, height: 22)
        let long = Measurable.fixed(width: 500, height: 79)
        XCTAssertEqual(StartLayout.actionWidth(size: size, safeArea: safe, titles: [short]), 280)
        XCTAssertEqual(StartLayout.actionWidth(size: size, safeArea: safe, titles: [short], matching: 307), 307)
        XCTAssertEqual(StartLayout.actionWidth(size: size, safeArea: safe, titles: [short, long]), 327)
        let shifted = LayoutInsets(top: 0, left: 12, bottom: 20, right: 8)
        XCTAssertEqual(StartLayout.actionWidth(size: size, safeArea: shifted, titles: [long]), 307)
    }

    func testOnlyWrappingActionsGrowAndKeepTheirFrameWhileLoading() {
        let label = Measurable { width in CGSize(width: width, height: width < 400 ? 158 : 79) }
        let action = RoundButtonLayout(.init(width: 327, label: label, wrapsTitle: true))
        let busy = RoundButtonLayout(.init(width: 327, label: label, loading: .overlay(spinner: CGSize(width: 24, height: 24)), wrapsTitle: true))
        XCTAssertEqual(action.size, CGSize(width: 327, height: 174))
        XCTAssertEqual(action.label, CGRect(x: 12, y: 8, width: 303, height: 158))
        XCTAssertEqual(action.cornerRadius, 25)
        XCTAssertEqual(busy.label, action.label)
        XCTAssertEqual(busy.size, action.size)
        XCTAssertEqual(busy.spinner, CGRect(x: 151.5, y: 75, width: 24, height: 24))
        let ordinary = RoundButtonLayout(.init(width: 327, label: .fixed(width: 300, height: 22)))
        XCTAssertEqual(ordinary.label, CGRect(x: 24, y: 14, width: 279, height: 22))
    }

    func testDesktopUsesItsOwnThreeHeightsAndScrollsToTheLastAction() {
        let insets = LayoutInsets(top: 20, left: 0, bottom: 34, right: 0)
        let start = StartLayout(size: size, safeArea: insets, button: CGSize(width: 327, height: 160), cloud: CGSize(width: 327, height: 140),
                                separator: CGSize(width: 50, height: 72), toggle: 200)
        let desktop = InstallDesktopLayout(size: size, safeArea: insets, barBottom: 64, start: start, title: .fixed(width: 250, height: 50),
                                           numbers: [], steps: [], button: CGSize(width: 327, height: 174), note: CGSize(width: 320, height: 143),
                                           secondary: CGSize(width: 327, height: 252))
        XCTAssertEqual(desktop.button.minY, start.button.minY - (200 - 48))
        XCTAssertEqual(desktop.note, CGRect(x: 28, y: desktop.button.minY + 186, width: 320, height: 143))
        XCTAssertEqual(desktop.secondary, CGRect(x: 24, y: desktop.button.minY + 341, width: 327, height: 252))
        XCTAssertEqual(desktop.contentHeight, desktop.secondary.maxY + 24 + 34)
    }

    func testDeniedScannerUsesFullWordsAndFitsTheSmallPhone() {
        let words = Measurable { CGSize(width: $0, height: $0 < 330 ? 471.5 : 393) }
        let action = Measurable.fixed(width: 343, height: 173.5)
        let layout = QRScannerLayout(.init(size: size, safeArea: safe, mode: .message(text: words, button: action)))
        XCTAssertEqual(layout.message, CGRect(x: 16, y: 80, width: 343, height: 393))
        XCTAssertEqual(layout.button, CGRect(x: 16, y: 485, width: 343, height: 173.5))
        XCTAssertEqual(layout.messageViewport, CGRect(x: 0, y: 80, width: 375, height: 587))
        XCTAssertEqual(layout.messageContentSize, layout.messageViewport.size)
    }

    func testLongerScannerMessageScrollsBetweenTheControlsAndBottomInset() throws {
        let insets = LayoutInsets(top: 59, left: 16, bottom: 34, right: 10)
        let layout = QRScannerLayout(.init(size: size, safeArea: insets,
                                            mode: .message(text: .fixed(width: 300, height: 720), button: .fixed(width: 290, height: 180))))
        XCTAssertEqual(layout.messageViewport, CGRect(x: 16, y: 119, width: 349, height: 514))
        XCTAssertEqual(layout.messageContentSize, CGSize(width: 349, height: 920))
        let action = layout.inMessageScroll(try XCTUnwrap(layout.button))
        XCTAssertEqual(action, CGRect(x: 16, y: 732, width: 317, height: 180))
        XCTAssertEqual(action.maxY + 8, layout.messageContentSize.height)
    }
}
