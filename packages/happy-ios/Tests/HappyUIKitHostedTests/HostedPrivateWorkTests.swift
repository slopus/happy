#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import XCTest
@testable import HappyUI

/// New work made private: Shared | Private at the bar's right, the hear-no-evil
/// monkey in the magic wand's place, "Create a private thread" over what
/// it means in the task's note's place, and the self-destruct timer in the
/// name's. The panel's room is kept either way, so Private moves nothing.
@MainActor
final class HostedPrivateWorkTests: XCTestCase {
    func testPrivateSwapsTheWandForTheMonkeyAndSharedBringsItBack() async throws {
        let page = UIViewController()
        page.view.backgroundColor = UIColor(Palette.surface)
        page.navigationItem.largeTitleDisplayMode = .never
        let item = TaskModeItem()
        page.navigationItem.rightBarButtonItems = [item]
        let navigation = UINavigationController(rootViewController: page)
        HeaderBar.apply(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.overrideUserInterfaceStyle = .light
        defer { window.isHidden = true }
        let panel = NewWorkPanel(mode: .work, offersBot: false)
        page.view.addSubview(panel)
        var chosen: [NewTask.Choice] = []
        // Two named modes, Shared first and picked; each read by its name alone.
        XCTAssertEqual(item.control.numberOfSegments, 2)
        XCTAssertEqual(item.control.selectedSegmentIndex, 0)
        XCTAssertEqual(item.control.imageForSegment(at: 0)?.accessibilityLabel, Strings.PrivateTasks.shared)
        XCTAssertEqual(item.control.imageForSegment(at: 1)?.accessibilityLabel, Strings.PrivateTasks.toggle)
        panel.onChange = { chosen.append($0) }
        item.onChange = { on in panel.setPrivate(on) }
        window.layoutIfNeeded()
        let place = {
            panel.place(panel.layout(width: page.view.bounds.width, sides: LayoutInsets(page.view.safeAreaInsets),
                                     top: page.view.safeAreaInsets.top, bottom: page.view.bounds.height - 140))
        }
        place()
        XCTAssertEqual(panel.artScene, .magicWand)
        XCTAssertFalse(panel.note.isHidden)
        XCTAssertTrue(panel.timer.isHidden)
        XCTAssertTrue(panel.privateNote.isHidden)
        let shared = panel.frame
        try await Task.sleep(for: .milliseconds(300))
        keep(window, "new-work-shared")

        item.isPrivate = true
        item.onChange?(true)
        place()
        XCTAssertEqual(panel.artScene, .monkeyHearNoEvil)
        XCTAssertTrue(panel.note.isHidden)
        XCTAssertFalse(panel.timer.isHidden)
        XCTAssertFalse(panel.privateNote.isHidden)
        XCTAssertEqual(panel.privateNote.attributedText?.string, Strings.PrivateTasks.title + "\n" + Strings.PrivateTasks.lede)
        XCTAssertEqual(panel.frame, shared, "Private moves nothing")
        XCTAssertEqual(panel.timer.frame.minY, panel.privateNote.frame.minY - NewWorkLayout.Metrics.rowHeight - NewWorkLayout.Metrics.rowsToNote, accuracy: 0.5)
        XCTAssertEqual(chosen.last, NewTask.Choice(isPrivate: true))
        XCTAssertEqual(panel.timer.menu?.children.count, SelfDestructTimer.allCases.count)
        // The monkey plays once as it comes.
        XCTAssertTrue(panel.art.isAnimating)
        try await Task.sleep(for: .milliseconds(2_500))
        keep(window, "new-work-private")

        item.isPrivate = false
        item.onChange?(false)
        place()
        XCTAssertEqual(panel.artScene, .magicWand)
        XCTAssertEqual(panel.frame, shared)
        XCTAssertEqual(chosen.last, NewTask.Choice())
    }

    func testAChoiceKeptPrivateOpensPrivateWithItsTimer() {
        let panel = NewWorkPanel(mode: .work, offersBot: false)
        panel.choice = NewTask.Choice(isPrivate: true, selfDestructAfterMs: SelfDestructTimer.week.afterMs)
        XCTAssertTrue(panel.isPrivate)
        XCTAssertEqual(panel.selfDestruct, .week)
        XCTAssertEqual(panel.timer.title, Strings.PrivateTasks.timer(.week))
        XCTAssertEqual(panel.choice, NewTask.Choice(isPrivate: true, selfDestructAfterMs: 7 * 86_400_000))
    }

    private func keep(_ window: UIWindow, _ name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
#endif
