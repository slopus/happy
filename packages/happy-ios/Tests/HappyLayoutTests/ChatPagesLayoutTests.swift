import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// An agent chat's pages: side by side, the tab bar at the foot under the
/// card, and the strip over the card while the transcript is away.
final class ChatPagesLayoutTests: XCTestCase {
    private let size = CGSize(width: 402, height: 874)
    private let safeArea = LayoutInsets(top: 62, bottom: 34)
    /// The full card with one line of text.
    private let cardHeight: CGFloat = 102

    func testPagesSitSideBySideOneScreenApart() {
        let layout = ChatPagesLayout(size: size, count: 3, tabBarHeight: 83)
        XCTAssertEqual(layout.pages, [
            CGRect(x: 0, y: 0, width: 402, height: 874),
            CGRect(x: 402, y: 0, width: 402, height: 874),
            CGRect(x: 804, y: 0, width: 402, height: 874),
        ])
        XCTAssertEqual(layout.contentSize, CGSize(width: 1206, height: 874))
        XCTAssertEqual(layout.tabBar, CGRect(x: 0, y: 791, width: 402, height: 83))
    }

    func testThePageIsTheNearestWithinThoseThereAre() {
        XCTAssertEqual(ChatPagesLayout.page(offset: 0, width: 402, count: 3), 0)
        XCTAssertEqual(ChatPagesLayout.page(offset: 200, width: 402, count: 3), 0)
        XCTAssertEqual(ChatPagesLayout.page(offset: 202, width: 402, count: 3), 1)
        XCTAssertEqual(ChatPagesLayout.page(offset: 2000, width: 402, count: 3), 2)
        XCTAssertEqual(ChatPagesLayout.page(offset: -50, width: 402, count: 3), 0)
        XCTAssertEqual(ChatPagesLayout.offset(page: 2, width: 402), 804)
    }

    /// Keyboard down, the card stands 8 above the tab bar, not the safe area.
    func testTheCardStandsOnTheTabBar() {
        let screen = ChatScreenLayout(size: size, safeArea: safeArea, keyboardTop: 874, tabBar: 83) { _ in self.cardHeight }
        XCTAssertEqual(screen.card, CGRect(x: 8, y: 681, width: 386, height: 102))
        XCTAssertEqual(screen.listBottom, 201)
    }

    /// Keyboard up, it covers the tab bar and the card rides the keyboard.
    func testTheKeyboardCoversTheTabBar() {
        let screen = ChatScreenLayout(size: size, safeArea: safeArea, keyboardTop: 538, tabBar: 83) { _ in self.cardHeight }
        XCTAssertEqual(screen.card, CGRect(x: 8, y: 428, width: 386, height: 102))
    }

    /// A tab bar shorter than the safe area changes nothing.
    func testWithoutATabBarTheCardIsWhereItWas() {
        let screen = ChatScreenLayout(size: size, safeArea: safeArea, keyboardTop: 874) { _ in self.cardHeight }
        XCTAssertEqual(screen.card, CGRect(x: 8, y: 730, width: 386, height: 102))
    }

    func testTheStripSitsOverTheCardItsCountAtTheEnd() {
        let card = CGRect(x: 8, y: 681, width: 386, height: 102)
        let strip = ChatAwayStripLayout(card: card, count: 50)
        XCTAssertEqual(strip.frame, CGRect(x: 8, y: 633, width: 386, height: 40))
        XCTAssertEqual(strip.count, CGRect(x: 320, y: 2, width: 50, height: 36))
        XCTAssertEqual(strip.text, CGRect(x: 16, y: 2, width: 296, height: 36))
        let alone = ChatAwayStripLayout(card: card, count: nil)
        XCTAssertNil(alone.count)
        XCTAssertEqual(alone.text, CGRect(x: 16, y: 2, width: 354, height: 36))
        XCTAssertEqual(strip.pagesBottom(height: 874), 249)
    }

    /// The strip, the tabs and the card round alike.
    func testEveryGlassSurfaceSharesOneRadius() {
        XCTAssertEqual(ChatPagesTabsLayout.Metrics.radius, 20)
        XCTAssertEqual(ChatAwayStripLayout.Metrics.height / 2, ChatPagesTabsLayout.Metrics.radius)
        XCTAssertEqual(ChatPagesTabsLayout.Metrics.capsule / 2, ChatPagesTabsLayout.Metrics.radius)
    }

    /// The tabs take the card's column, so the card, the strip and the
    /// tabs share their sides.
    func testTheTabsLineUpWithTheCard() {
        let tabs = ChatPagesTabsLayout(column: (x: 8, width: 386), count: 4, safeBottom: 34)
        XCTAssertEqual(tabs.height, 64)
        XCTAssertEqual(ChatPagesTabsLayout.height(safeBottom: 34), 64)
        XCTAssertEqual(tabs.capsule, CGRect(x: 8, y: 0, width: 386, height: 40))
        XCTAssertEqual(tabs.buttons, [
            CGRect(x: 2, y: 2, width: 95.5, height: 36),
            CGRect(x: 97.5, y: 2, width: 95.5, height: 36),
            CGRect(x: 193, y: 2, width: 95.5, height: 36),
            CGRect(x: 288.5, y: 2, width: 95.5, height: 36),
        ])
        let strip = ChatAwayStripLayout(card: CGRect(x: 8, y: 681, width: 386, height: 102), count: nil)
        XCTAssertEqual(strip.frame.minX, tabs.capsule.minX)
        XCTAssertEqual(strip.frame.maxX, tabs.capsule.maxX)
        XCTAssertEqual(ChatPagesTabsLayout.dot(button: tabs.buttons[0]), CGRect(x: 55.25, y: 8.5, width: 7, height: 7))
    }

    /// The pill slides with the pages, and the icons' ink with it.
    func testThePillFollowsThePagesWithoutJumping() {
        let tabs = ChatPagesTabsLayout(column: (x: 8, width: 386), count: 4, safeBottom: 34)
        XCTAssertEqual(tabs.pill(progress: 0), tabs.buttons[0])
        XCTAssertEqual(tabs.pill(progress: 1), tabs.buttons[1])
        XCTAssertEqual(tabs.pill(progress: 0.25), CGRect(x: 25.875, y: 2, width: 95.5, height: 36))
        XCTAssertEqual(tabs.pill(progress: 2.5), CGRect(x: 240.75, y: 2, width: 95.5, height: 36))
        XCTAssertEqual(tabs.pill(progress: -0.3), tabs.buttons[0])
        XCTAssertEqual(tabs.pill(progress: 3.4), tabs.buttons[3])
        XCTAssertEqual(ChatPagesTabsLayout.emphasis(index: 1, progress: 1), 1)
        XCTAssertEqual(ChatPagesTabsLayout.emphasis(index: 1, progress: 1.25), 0.75)
        XCTAssertEqual(ChatPagesTabsLayout.emphasis(index: 0, progress: 1.25), 0)
        XCTAssertEqual(tabs.button(at: 8 + 2 + 10), 0)
        XCTAssertEqual(tabs.button(at: 8 + 200), 2)
        XCTAssertNil(tabs.button(at: 4))
    }
}
