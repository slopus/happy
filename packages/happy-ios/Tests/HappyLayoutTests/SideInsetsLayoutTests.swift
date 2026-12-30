import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Screens beside the system's controls at a side: an iPhone Duo folded is
/// 466 × 678 with its clock and Back button in the right 86, which leaves
/// 380; open, 951 × 669 with the same 86.
final class SideInsetsLayoutTests: XCTestCase {
    private let folded = CGSize(width: 466, height: 678)
    private let open = CGSize(width: 951, height: 669)
    private let right = LayoutInsets(top: 80, right: 86)
    private let left = LayoutInsets(top: 80, left: 86)

    func testAFilesBarsRunEdgeToEdgeWithTheirContentsInside() {
        func layout(_ sides: LayoutInsets) -> FileViewerLayout {
            FileViewerLayout(.init(size: folded, top: 80, path: .fixed(width: 200, height: 18), toggle: (diff: CGSize(width: 30, height: 18), file: CGSize(width: 26, height: 18)), sides: sides))
        }
        let beside = layout(right)
        XCTAssertEqual(beside.icon, CGRect(x: 16, y: 96, width: 20, height: 20))
        XCTAssertEqual(beside.path, CGRect(x: 44, y: 97, width: 320, height: 18))
        XCTAssertEqual(beside.diffButton, CGRect(x: 16, y: 144.5, width: 62, height: 34))
        XCTAssertEqual(beside.header, CGRect(x: 0, y: 80, width: 466, height: 52.5))
        XCTAssertEqual(beside.content, CGRect(x: 0, y: 191, width: 466, height: 487))
        let other = layout(left)
        XCTAssertEqual(other.icon.minX, 102)
        XCTAssertEqual(other.path, CGRect(x: 130, y: 97, width: 320, height: 18))
        XCTAssertEqual(other.diffButton?.minX, 102)
        XCTAssertEqual(other.fileLabel?.minX, 188)
        XCTAssertEqual(other.header, beside.header)
    }

    /// The page is told its sides are covered; it still paints under them.
    func testAWebPageIsToldOfTheSides() {
        XCTAssertEqual(BrowserLayout(size: folded, top: 80, sides: left).obscured, LayoutInsets(top: 80, left: 86))
        XCTAssertEqual(BrowserLayout(size: folded, top: 80, sides: right).obscured, LayoutInsets(top: 80, right: 86))
        XCTAssertEqual(BrowserLayout(size: folded, top: 80, sides: left).web, CGRect(origin: .zero, size: folded))
        XCTAssertEqual(BrowserLayout(size: folded, top: 80, sides: left).progress.width, 466)
    }

    func testACentredMessageIsCentredBetweenTheSides() {
        func item(_ sides: LayoutInsets) -> CGRect {
            CenteredStackLayout(.init(size: folded, padding: 20, items: [.init(.fixed(width: 100, height: 20))], sides: sides)).items[0]
        }
        XCTAssertEqual(item(right), CGRect(x: 140, y: 329, width: 100, height: 20))
        XCTAssertEqual(item(left), CGRect(x: 226, y: 329, width: 100, height: 20))
        XCTAssertEqual(item(.zero), CGRect(x: 183, y: 329, width: 100, height: 20))
        var offered: CGFloat = 0
        _ = CenteredStackLayout(.init(size: folded, padding: 20, items: [.init(Measurable { offered = $0; return .zero })], sides: right))
        XCTAssertEqual(offered, 340)
    }

    func testNewSessionsRowsAndComposerKeepInside() {
        func layout(_ sides: LayoutInsets) -> NewSessionScreenLayout {
            NewSessionScreenLayout(.init(size: folded, safeTop: 80, safeBottom: 20, maxWidth: 678, composerHeight: 98, rows: [.config(label: .fixed(width: 60, height: 20))], sides: sides))
        }
        let beside = layout(right)
        XCTAssertEqual(beside.composer, CGRect(x: 12, y: 560, width: 356, height: 98))
        XCTAssertEqual(beside.rows[0].frame.minX, 20)
        XCTAssertEqual(beside.rows[0].frame.width, 340)
        XCTAssertEqual(beside.scroll.width, 466, "still scrolled from anywhere")
        XCTAssertEqual(layout(left).composer.minX, 98)
        XCTAssertEqual(layout(left).rows[0].frame.minX, 106)
    }

    func testNewSessionsPickerKeepsInside() {
        func layout(_ sides: LayoutInsets) -> NewSessionPickerLayout {
            NewSessionPickerLayout(.init(size: folded, safeTop: 80, safeBottom: 20, composerHeight: 98, configHeight: 152, anchor: .composer, contentHeight: 100, sides: sides))
        }
        XCTAssertEqual(layout(right).frame, CGRect(x: 20, y: 430, width: 340, height: 120))
        XCTAssertEqual(layout(right).content.width, 316)
        XCTAssertEqual(layout(left).frame, CGRect(x: 106, y: 430, width: 340, height: 120))
        XCTAssertEqual(layout(.zero).frame.width, 426)
    }

    /// Under the title's capsule: between the sides on a phone's width, on
    /// the screen's middle on a wide one (`ChatScreenLayout.sides`).
    func testTheViewersStandUnderTheTitle() {
        func middle(_ size: CGSize, _ safe: LayoutInsets) -> CGFloat {
            ChatHeaderLayout.viewers(width: size.width, barFoot: 80, sides: ChatScreenLayout.sides(size: size, safeArea: safe)).midX
        }
        XCTAssertEqual(middle(folded, right), 190, accuracy: 0.5)
        XCTAssertEqual(middle(folded, left), 276, accuracy: 0.5)
        XCTAssertEqual(middle(open, right), 475.5, accuracy: 0.5)
        XCTAssertEqual(ChatHeaderLayout.viewers(width: 402, barFoot: 80, sides: .zero), ChatHeaderLayout.viewers(width: 402, barFoot: 80))
    }

    func testTheUndoBarStandsUnderTheList() {
        func layout(_ sides: LayoutInsets, width: CGFloat = 466) -> TodoToastLayout {
            TodoToastLayout(width: width, height: 678, bottom: 20, label: CGSize(width: 900, height: 20), button: CGSize(width: 40, height: 20), sides: sides)
        }
        let narrow = layout(.zero, width: 380)
        XCTAssertEqual(layout(right), narrow)
        XCTAssertEqual(layout(left).frame, narrow.frame.offsetBy(dx: 86, dy: 0))
        XCTAssertEqual(layout(left).button, narrow.button)
        XCTAssertEqual(layout(right, width: 951).frame.midX, 432.5, accuracy: 1)
    }

    func testTheRewindCardKeepsInside() {
        func card(_ size: CGSize, _ safe: LayoutInsets) -> CGRect {
            DuplicateSheetLayout(.init(window: size, title: .fixed(width: 100, height: 20), subtitle: .fixed(width: 100, height: 20), body: .loading(CGSize(width: 20, height: 20)),
                                       buttonTextHeight: 18, hairline: 0.5, sides: ChatScreenLayout.sides(size: size, safeArea: safe))).card
        }
        XCTAssertEqual(card(folded, right).minX, 16)
        XCTAssertEqual(card(folded, right).width, 348)
        XCTAssertEqual(card(folded, left).minX, 102)
        XCTAssertEqual(card(open, right).minX, 195.5, "in the middle of a wide screen")
        XCTAssertEqual(card(open, right).width, 560)
        XCTAssertEqual(card(folded, .zero).width, 434)
    }

    func testAHeldConversationAndItsMenuKeepInside() {
        func layout(_ size: CGSize, _ safe: LayoutInsets, regular: Bool = false) -> HoldLayout {
            let sides = ChatScreenLayout.sides(size: size, safeArea: safe)
            let card = PreviewLayout.size(screen: size, top: 80, bottom: 20, sides: sides, regular: regular)
            return HoldLayout(screen: size, top: 80, bottom: 20, sides: sides, source: .zero, card: card, menu: CGSize(width: 220, height: 120))
        }
        XCTAssertEqual(layout(folded, right).card, CGRect(x: 12, y: 88, width: 356, height: 430))
        XCTAssertEqual(layout(folded, right).menu, CGRect(x: 148, y: 528, width: 220, height: 120))
        XCTAssertEqual(layout(folded, left).card.minX, 98)
        XCTAssertEqual(layout(folded, left).menu.maxX, 454)
        XCTAssertEqual(layout(open, right, regular: true).card.midX, 475.5, accuracy: 0.5)
        XCTAssertEqual(layout(open, right, regular: true).card.width, 400)
    }
}
