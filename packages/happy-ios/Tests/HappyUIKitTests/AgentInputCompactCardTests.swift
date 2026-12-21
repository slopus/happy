#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The card compact: add, the text and send in one row. The chips are the
/// full card's; the one row has no options button and no expand button.
@MainActor
final class AgentInputCompactCardTests: XCTestCase {
    private let width: CGFloat = 858


    private let permissionMenu = AgentInputMenu(sections: [.init(options: [
        .init(key: "read", label: "Read only"),
        .init(key: "write", label: "Write", isChecked: true),
    ])], selectedKey: nil)

    private func chips(permissionMenu: AgentInputMenu?) -> AgentInputCardConfiguration {
        AgentInputCardConfiguration(
            placeholder: "Type a message ...",
            showsAdd: true,
            permission: AgentInputChipConfiguration(content: .label("Write"), accessibilityLabel: "Permission: Write", menu: permissionMenu),
            model: AgentInputChipConfiguration(content: .label("Opus"), accessibilityLabel: "Model: Opus", menu: nil, opensPicker: true),
            effort: AgentInputChipConfiguration(content: .label("High"), accessibilityLabel: "Effort: High", menu: nil),
            showsExpand: true
        )
    }

    private func card(_ configuration: AgentInputCardConfiguration? = nil) -> AgentInputCardView {
        let card = AgentInputCardView(configuration: configuration ?? chips(permissionMenu: permissionMenu))
        card.frame = CGRect(x: 0, y: 0, width: width, height: card.height(fitting: width))
        card.layoutIfNeeded()
        return card
    }

    private func setCompact(_ card: AgentInputCardView, _ compact: Bool) {
        card.configuration.compact = compact
        card.frame.size.height = card.height(fitting: width)
        card.layoutIfNeeded()
    }

    /// Frames set through a transform and back differ in the last bits.
    private func assertFrame(_ actual: CGRect, _ expected: CGRect, file: StaticString = #filePath, line: UInt = #line) {
        for (a, e) in [(actual.minX, expected.minX), (actual.minY, expected.minY), (actual.width, expected.width), (actual.height, expected.height)] {
            XCTAssertEqual(a, e, accuracy: 1e-6, "\(actual) is not \(expected)", file: file, line: line)
        }
    }

    private func options(_ view: UIView) -> ComposerOptionsButton? {
        (view as? ComposerOptionsButton) ?? view.subviews.lazy.compactMap(options).first
    }

    func testCompactIsOneRowAndTheSameText() async throws {
        let card = card()
        let textView = card.textView
        card.text = "hello there"
        textView.selectedRange = NSRange(location: 3, length: 2)
        await card.textMeasured()
        let full = card.height(fitting: width)
        let resting = card.restingHeight(fitting: width)

        setCompact(card, true)
        await card.textMeasured()
        let button = try XCTUnwrap(options(card))
        XCTAssertTrue(button.isHidden, "no settings in the one row")
        XCTAssertNil(card.layout(width: width).options)
        XCTAssertLessThan(card.height(fitting: width), full)
        XCTAssertEqual(card.height(fitting: width), card.layout(width: width).size.height)
        assertFrame(card.textView.frame, PixelGrid.snap(card.layout(width: width).text, scale: card.traitCollection.displayScale))
        // The text view is the same one, its text and selection kept.
        XCTAssertTrue(card.textView === textView)
        XCTAssertEqual(card.text, "hello there")
        XCTAssertEqual(card.selectedRange, NSRange(location: 3, length: 2))
        // What the owner decides from moves with neither.
        XCTAssertEqual(card.restingHeight(fitting: width), resting)

        setCompact(card, false)
        XCTAssertTrue(button.isHidden)
        XCTAssertTrue(card.textView === textView)
        XCTAssertEqual(card.height(fitting: width), full)
    }

    /// Scrolled to its caret at the end, the third line shows whole under
    /// the second and no part of the first.
    func testAScrolledTextShowsWholeLines() async throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 874, height: 402))
        let card = card()
        window.addSubview(card)
        setCompact(card, true)
        card.text = "first line\nsecond line\nthird line"
        await card.textMeasured()
        card.frame.size.height = card.height(fitting: width)
        card.layoutIfNeeded()
        let layout = card.layout(width: width)
        XCTAssertTrue(layout.textScrolls)
        XCTAssertEqual(card.textView.textContainerInset.top, 0)
        XCTAssertEqual(card.textView.textContainerInset.bottom, 0)
        // The reserved height is two 22-point lines. TextKit draws them
        // closer by the baseline offset, pinned to the bottom of that slot.
        XCTAssertEqual(layout.text.height, 44)
        let attributes = card.textView.typingAttributes
        let offset = try XCTUnwrap(attributes[.baselineOffset] as? NSNumber).doubleValue
        var expected = layout.text
        expected.origin.y += 2 * offset
        expected.size.height -= 2 * offset
        assertFrame(card.textView.frame, PixelGrid.snap(expected, scale: window.screen.scale))

        setCompact(card, false)
        XCTAssertEqual(card.textView.textContainerInset.top, MobileComposerMetrics.mobile.inputPaddingTop)
        XCTAssertEqual(card.textView.textContainerInset.bottom, MobileComposerMetrics.mobile.inputPaddingBottom)
    }

    func testTheRestingHeightIgnoresTheText() async {
        let card = card()
        let resting = card.restingHeight(fitting: width)
        card.text = Array(repeating: "line", count: 8).joined(separator: "\n")
        await card.textMeasured()
        XCTAssertGreaterThan(card.height(fitting: width), resting)
        XCTAssertEqual(card.restingHeight(fitting: width), resting)
    }

    func testNoChipsOrZenNoButton() throws {
        let plain = card(AgentInputCardConfiguration(placeholder: "Type a message ...", showsAdd: true))
        setCompact(plain, true)
        XCTAssertEqual(try XCTUnwrap(options(plain)).isHidden, true)
        var zen = chips(permissionMenu: nil)
        zen.zenMode = true
        let quiet = card(zen)
        setCompact(quiet, true)
        XCTAssertEqual(try XCTUnwrap(options(quiet)).isHidden, true)
    }

    /// Chips or not, the one row is add, the text and send.
    func testChipsStayOnTheFullCard() throws {
        let card = card()
        setCompact(card, true)
        XCTAssertEqual(try XCTUnwrap(options(card)).isHidden, true)
        XCTAssertNil(card.layout(width: width).expand)
        setCompact(card, false)
        XCTAssertNotNil(card.layout(width: width).middleContent.model)
    }

    func testTheFlatPanelIgnoresCompact() throws {
        var configuration = chips(permissionMenu: permissionMenu)
        configuration.desktop = AgentInputDesktopConfiguration(send: AgentInputDesktopSend(hasText: false, hasComposerContent: false, isSendBlocked: false))
        let panel = card(configuration)
        let height = panel.height(fitting: width)
        setCompact(panel, true)
        XCTAssertEqual(panel.height(fitting: width), height)
        XCTAssertEqual(try XCTUnwrap(options(panel)).isHidden, true)
    }
}
#endif
