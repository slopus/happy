#if canImport(UIKit)
import Foundation
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// Connect's two fillers beside the computer's steps: Happy's own robot and
/// sparkles, tilted in the room that is left, and nothing but pictures.
/// They never move, take no touch, and assistive technology hears nothing
/// of them; where there is no room, one is simply not there.
@MainActor
final class ConnectFillersTests: XCTestCase {
    private func screen(_ size: CGSize) -> (UIWindow, ConnectViewController) {
        LegacyFonts.registerBundledFonts()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil)
        let context = AppContext(account: account, variant: .development, version: "test")
        let screen = ConnectViewController(context: context)
        let navigation = UINavigationController(rootViewController: screen)
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = navigation
        window.isHidden = false
        navigation.view.layoutIfNeeded()
        screen.view.layoutIfNeeded()
        return (window, screen)
    }

    private func tilt(_ view: UIView) -> CGFloat { atan2(view.transform.b, view.transform.a) * 180 / .pi }

    private func descendants(of view: UIView) -> [UIView] { view.subviews + view.subviews.flatMap(descendants) }

    func testTheRobotAndTheSparklesAreTiltedStillPicturesInTheRoomThatIsLeft() async throws {
        let (window, screen) = screen(CGSize(width: 393, height: 852))
        defer { window.isHidden = true }
        let fillers = [(screen.upperFiller, StateScene.robot, CGFloat(-12)), (screen.lowerFiller, .sparkles, 11)]
        let scenes = descendants(of: screen.view).compactMap { $0 as? StateSceneView }
        XCTAssertEqual(scenes.map(\.scene).sorted { $0.rawValue < $1.rawValue }, [.robot, .sparkles, .tv], "the TV and the two fillers, nothing new")
        for (view, scene, degrees) in fillers {
            XCTAssertEqual(view.scene, scene)
            XCTAssertFalse(view.isHidden, "\(scene): there is room on this phone")
            XCTAssertEqual(view.bounds.size, CGSize(width: 64, height: 64), "two thirds of the TV's 96: secondary")
            XCTAssertEqual(tilt(view), degrees, accuracy: 0.01)
            // Its resting frame from the start, and nothing moves it.
            XCTAssertFalse(view.isAnimating, "\(scene) moved on arrival")
            XCTAssertEqual(view.progress, 1, accuracy: 0.001)
            view.replay()
            XCTAssertFalse(view.accessibilityActivate())
            XCTAssertFalse(view.isAnimating, "\(scene) can be played")
            try await Task.sleep(for: .milliseconds(300))
            XCTAssertFalse(view.isAnimating)
            XCTAssertEqual(view.progress, 1, accuracy: 0.001)
            // Not a target, and nothing for assistive technology.
            XCTAssertFalse(view.isUserInteractionEnabled)
            XCTAssertFalse(view.isAccessibilityElement)
            XCTAssertTrue(view.accessibilityElementsHidden)
            XCTAssertEqual(view.accessibilityTraits, .none)
            let point = view.superview?.convert(view.center, to: screen.view) ?? .zero
            let hit = screen.view.hitTest(point, with: nil)
            XCTAssertFalse(hit === view || hit?.isDescendant(of: view) == true, "\(scene) takes a touch")
        }
        // The upper one at the left of the TV over the title, the lower one at the right under the steps, over no word or control.
        let tv = try XCTUnwrap(scenes.first { $0.scene == .tv })
        XCTAssertLessThan(screen.upperFiller.frame.maxY, try XCTUnwrap(screen.layout).title.minY)
        XCTAssertLessThan(screen.upperFiller.center.y, tv.frame.midY)
        XCTAssertLessThan(screen.upperFiller.center.x, tv.frame.minX)
        XCTAssertGreaterThan(screen.lowerFiller.center.x, tv.frame.maxX)
        let words = descendants(of: screen.view).filter { ($0 is StyledLabel && $0.superview is UIScrollView) || $0 is RoundButton || $0 is SiteLink }.filter { !$0.isHidden }
        XCTAssertGreaterThanOrEqual(words.count, 7)
        for view in [screen.upperFiller, screen.lowerFiller] {
            // `frame` is the turned square's bounding box; 8 more around it stays clear too.
            for other in words + [tv] {
                XCTAssertFalse(view.frame.insetBy(dx: 0, dy: -8).intersects(other.frame), "a filler is over \(other.accessibilityIdentifier ?? String(describing: type(of: other)))")
            }
        }
        // Reduced motion, the app coming back, the screen showing again: still still.
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        screen.view.setNeedsLayout()
        screen.view.layoutIfNeeded()
        for (view, scene, degrees) in fillers {
            XCTAssertFalse(view.isAnimating, "\(scene)")
            XCTAssertFalse(view.isAccessibilityElement, "\(scene)")
            XCTAssertFalse(view.isUserInteractionEnabled, "\(scene)")
            XCTAssertEqual(tilt(view), degrees, accuracy: 0.01)
        }
    }

    /// A launch comes straight here: nothing has read the pictures yet, and they are in its first frame all the same.
    func testItsPicturesAreInItsFirstFrame() {
        StateSceneView.forgetRead()
        let (window, screen) = screen(CGSize(width: 393, height: 852))
        defer { window.isHidden = true }
        let scenes = descendants(of: screen.view).compactMap { $0 as? StateSceneView }
        XCTAssertEqual(scenes.count, 3)
        for view in scenes {
            XCTAssertTrue(view.isLoaded, "\(view.scene) comes a frame late")
            XCTAssertEqual(view.progress, 1, accuracy: 0.001, "\(view.scene)")
        }
    }

    /// Whatever the window, the pictures are exactly where and as big as
    /// the layout has them, and hidden where it has none; and some shorter
    /// window keeps the pair, smaller and one size.
    func testThePicturesFollowTheLayoutAsTheWindowShrinks() throws {
        var shrunken = 0
        for height in stride(from: CGFloat(852), through: 560, by: -12) {
            let (window, screen) = screen(CGSize(width: 375, height: height))
            defer { window.isHidden = true }
            let layout = try XCTUnwrap(screen.layout)
            for (view, filler) in [(screen.upperFiller, layout.upper), (screen.lowerFiller, layout.lower)] {
                XCTAssertEqual(view.isHidden, filler == nil, "\(height)")
                guard let filler else { continue }
                XCTAssertEqual(view.bounds.size, CGSize(width: filler.side, height: filler.side), "\(height)")
                XCTAssertEqual(view.center.x, filler.center.x, accuracy: 0.001)
                XCTAssertEqual(view.center.y, filler.center.y, accuracy: 0.001)
                XCTAssertEqual(tilt(view), filler.degrees, accuracy: 0.01)
                XCTAssertGreaterThanOrEqual(filler.side, 44)
                XCTAssertLessThanOrEqual(filler.side, 64)
            }
            if let upper = layout.upper, let lower = layout.lower {
                XCTAssertEqual(upper.side, lower.side, "\(height): one size for the pair")
                if upper.side < 64 { shrunken += 1 }
            }
        }
        XCTAssertGreaterThan(shrunken, 0, "the pair never shrank: it went straight from full size to hidden")
    }

    /// A window too short and narrow for them: they are not there, and the steps and
    /// the buttons are where they would be anyway.
    func testWithoutRoomAFillerIsHidden() {
        let (window, screen) = screen(CGSize(width: 220, height: 480))
        defer { window.isHidden = true }
        XCTAssertTrue(screen.upperFiller.isHidden)
        XCTAssertTrue(screen.lowerFiller.isHidden)
        XCTAssertFalse(screen.upperFiller.isAccessibilityElement)
        XCTAssertFalse(screen.lowerFiller.isAccessibilityElement)
    }
}
#endif
