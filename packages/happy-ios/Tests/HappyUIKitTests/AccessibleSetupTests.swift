#if canImport(UIKit)
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

@MainActor
final class AccessibleSetupTests: XCTestCase {
    private func host(_ views: [UIView]) -> UIWindow {
        LegacyFonts.registerBundledFonts()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 375, height: 667))
        window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
        window.traitOverrides.followsTextSize = true
        views.forEach(window.addSubview)
        window.isHidden = false
        window.layoutIfNeeded()
        return window
    }

    func testLongSetupActionWrapsAtFullScaleWithoutChangingOtherButtons() throws {
        let title = "Mit meinem Computer verbinden"
        let action = RoundButton(wrappingTitle: title)
        let ordinary = RoundButton(title: title)
        let window = host([action, ordinary])
        defer { window.isHidden = true }
        let layout = action.layout(width: 327)
        XCTAssertEqual(action.label.numberOfLines, 0)
        XCTAssertEqual(ordinary.label.numberOfLines, 1)
        XCTAssertEqual(action.label.renderedStyle, ordinary.label.renderedStyle)
        XCTAssertEqual(action.label.renderedStyle, action.label.style.scaled(TextScale(.accessibilityExtraExtraExtraLarge)))
        XCTAssertGreaterThan(layout.label.height, action.label.lineHeight * 2)
        XCTAssertEqual(layout.label.height, action.label.measurable.height(fitting: layout.label.width))
        XCTAssertEqual(action.accessibilityLabel, title)
        XCTAssertTrue(action.accessibilityTraits.contains(.button))
        action.isLoading = true
        XCTAssertEqual(action.layout(width: 327).size, layout.size)
        XCTAssertEqual(action.accessibilityLabel, title)
    }

    func testChangingWayKeepsTheMeasuredStackAndAccessibleSelection() throws {
        let titles = [Strings.Start.computerAction, Strings.Start.cloudAction]
        let action = RoundButton(wrappingTitle: titles[0], reserving: titles)
        let toggle = ConnectToggle(titles: ["Auf eigenem Server", "Happy Cloud"], identifiers: ["self", "cloud"], tags: [nil, "Beta · Waitlist"])
        let window = host([action, toggle])
        defer { window.isHidden = true }
        let size = toggle.sizeThatFits(CGSize(width: 327, height: CGFloat.greatestFiniteMagnitude))
        toggle.frame = CGRect(origin: .zero, size: size)
        toggle.layoutIfNeeded()
        let choices = toggle.subviews.compactMap { $0 as? UIControl }
        let first = try XCTUnwrap(choices.first)
        let last = try XCTUnwrap(choices.last)
        XCTAssertEqual(first.frame.maxY, last.frame.minY)
        XCTAssertTrue(first.accessibilityTraits.contains(.selected))
        XCTAssertEqual(first.accessibilityLabel, "Auf eigenem Server")
        XCTAssertEqual(last.accessibilityLabel, "Happy Cloud, Beta · Waitlist")
        let paired = action.layout(width: 327)
        toggle.onChange = { action.title = titles[$0] }
        toggle.choose(1, animated: false)
        XCTAssertFalse(first.accessibilityTraits.contains(.selected))
        XCTAssertTrue(last.accessibilityTraits.contains(.selected))
        XCTAssertEqual(action.accessibilityLabel, titles[1])
        XCTAssertEqual(action.layout(width: 327).size, paired.size)
        XCTAssertEqual(toggle.sizeThatFits(size), size)
        window.traitOverrides.preferredContentSizeCategory = .large
        window.layoutIfNeeded()
        XCTAssertEqual(action.layout(width: 280).size, CGSize(width: 280, height: 50))
    }
}
#endif
