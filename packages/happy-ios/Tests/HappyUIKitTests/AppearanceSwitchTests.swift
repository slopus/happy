#if canImport(UIKit)
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

@MainActor
final class AppearanceSwitchTests: XCTestCase {
    private let card = SettingsCardView()

    private func show(_ row: SettingsRow, width: CGFloat) throws -> (UILabel, UISwitch) {
        let specs = SettingsCardView.specs([[row]], width: width, traits: card.traitCollection)
        let layout = SettingsLayout(width: width, nameHeight: 0, subtitleHeight: 0, cards: specs, searching: true).cards[0]
        card.frame = layout.frame
        card.show([row], layout: layout)
        let view = try XCTUnwrap(card.subviews.first)
        let title = try XCTUnwrap(view.subviews.compactMap { $0 as? UILabel }.first { $0.text == row.title })
        let toggle = try XCTUnwrap(view.subviews.compactMap { $0 as? UISwitch }.first)
        return (title, toggle)
    }

    func testOnlyTitlesThatNeedTwoLinesGrow() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 440, height: 956))
        window.addSubview(card)
        let long = [SettingsIndex.shimmerInLowPower, SettingsIndex.highlightSubtasks]
        let short = [SettingsIndex.groupToolCalls, SettingsIndex.showThinking, SettingsIndex.hideProjects, SettingsIndex.hideSubtasks]
        for size in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            window.traitOverrides.preferredContentSizeCategory = size
            card.updateTraitsIfNeeded()
            XCTAssertEqual(card.traitCollection.preferredContentSizeCategory, size)
            for entry in long + short {
                let row = SettingsRow(appearanceSwitch: entry, isOn: false) { _ in }
                for width in [375.0, 440.0] {
                    let (title, toggle) = try show(row, width: width)
                    let wraps = width == 375 && long.contains(entry)
                    let fitted = title.sizeThatFits(CGSize(width: title.bounds.width, height: .greatestFiniteMagnitude))
                    XCTAssertEqual(title.font.pointSize, 17)
                    XCTAssertEqual(title.numberOfLines, 0)
                    XCTAssertEqual(title.lineBreakMode, .byWordWrapping)
                    XCTAssertEqual(title.frame.minY, 15)
                    XCTAssertEqual(card.bounds.height, wraps ? ceil(fitted.height) + 30 : 52)
                    XCTAssertEqual(card.bounds.height > 52, wraps)
                    XCTAssertLessThanOrEqual(fitted.height, title.bounds.height)
                    XCTAssertEqual(toggle.frame.minX - title.frame.maxX, 8)
                    XCTAssertEqual(toggle.center.y, card.bounds.midY)
                    XCTAssertEqual(toggle.accessibilityLabel, entry.title)
                    XCTAssertTrue(toggle.isEnabled)
                    let center = toggle.convert(CGPoint(x: toggle.bounds.midX, y: toggle.bounds.midY), to: card)
                    let hit = try XCTUnwrap(card.hitTest(center, with: nil))
                    XCTAssertTrue(hit.isDescendant(of: toggle))
                }
            }
        }
    }

    func testRebindingResetsWrappingAndUsesTheCurrentSwitchAction() throws {
        var received: [String] = []
        let appearance = SettingsRow(appearanceSwitch: SettingsIndex.highlightSubtasks, isOn: true) { _ in received.append("highlight") }
        let (title, toggle) = try show(appearance, width: 375)
        XCTAssertTrue(toggle.isOn)
        let ordinary = SettingsRow(id: "other", title: "Other", accessory: .toggle, toggled: { _ in received.append("other") })
        let (otherTitle, otherToggle) = try show(ordinary, width: 375)
        XCTAssertTrue(otherToggle === toggle && otherTitle === title)
        XCTAssertEqual(otherTitle.numberOfLines, 1)
        XCTAssertEqual(otherTitle.lineBreakMode, .byTruncatingTail)
        XCTAssertEqual(card.bounds.height, 52)
        XCTAssertFalse(otherToggle.isOn)
        otherToggle.sendActions(for: .valueChanged)
        _ = try show(appearance, width: 375)
        XCTAssertEqual(title.numberOfLines, 0)
        XCTAssertTrue(toggle.isOn)
        toggle.sendActions(for: .valueChanged)
        XCTAssertEqual(received, ["other", "highlight"])
    }
}
#endif
