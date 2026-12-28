#if canImport(UIKit)
import ImageIO
import UIKit
import XCTest
@testable import HappyUI

/// `Sources/HappyUI/Resources/AnimatedScenes`: the New Tab page's scenes,
/// pre-rendered, and the view that plays them.
@MainActor
final class AnimatedSceneTests: XCTestCase {
    /// Every scene the page shows has its rendering, at 3x its size, as
    /// long as its Lottie and transparent where it draws nothing.
    func testEveryNewWorkSceneIsRenderedAt3xForItsWholeLength() throws {
        let wanted = NewTabViewController.scenes.map { ($0, CGFloat(30)) } + [StateScene.magicWand, .robot, .monkeyHearNoEvil].map { ($0, CGFloat(128)) }
        for (scene, size) in wanted {
            let read = try XCTUnwrap(AnimatedSceneView.read(scene, size: size), "\(scene.rawValue) at \(size) isn't rendered")
            XCTAssertEqual(read.first.width, Int(size * 3), scene.rawValue)
            XCTAssertEqual(read.first.height, Int(size * 3), scene.rawValue)
            XCTAssertNotEqual(read.first.alphaInfo, .none, "\(scene.rawValue) has no alpha")
            let source = try XCTUnwrap(CGImageSourceCreateWithURL(read.url as CFURL, nil))
            var length = 0.0
            for index in 0..<read.count {
                let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
                let webp = properties?[kCGImagePropertyWebPDictionary] as? [CFString: Any]
                length += (webp?[kCGImagePropertyWebPUnclampedDelayTime] ?? webp?[kCGImagePropertyWebPDelayTime]) as? Double ?? 0
            }
            let json = try XCTUnwrap(Bundle.module.url(forResource: scene.rawValue, withExtension: "json")
                ?? Bundle.module.url(forResource: scene.rawValue, withExtension: "json", subdirectory: "Animations"))
            let lottie = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: json)) as? [String: Any])
            let expected = ((lottie["op"] as? Double ?? 0) - (lottie["ip"] as? Double ?? 0)) / (lottie["fr"] as? Double ?? 60)
            XCTAssertEqual(length, expected, accuracy: 0.02, "\(scene.rawValue) doesn't last as long as its Lottie")
        }
    }

    /// Its picture is there before it is on screen: the first frame where
    /// it is about to play, the held one where it waits to be asked.
    func testItShowsAPictureAtOnce() throws {
        let card = AnimatedSceneView(scene: .robot, size: 30, play: .onAppear, replayLabel: "Thread", immediate: true)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        window.addSubview(card)
        window.isHidden = false
        defer { window.isHidden = true }
        XCTAssertNotNil(card.layer.contents)
        let wand = AnimatedSceneView(scene: .magicWand, size: 128, play: .onDemand, replayLabel: "Replay", immediate: true)
        window.addSubview(wand)
        XCTAssertNotNil(wand.layer.contents)
        XCTAssertFalse(wand.isAnimating, "a scene that rests on its first frame played on its own")
    }
}
#endif
