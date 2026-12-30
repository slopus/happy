#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import ImageIO
import UIKit
import UniformTypeIdentifiers
import XCTest

/// A card's animated pictures (RENDER.md, Animated pictures) on screen.
@MainActor
final class HostedGenUIMotionTests: XCTestCase {
    /// Hands every path the same film under a name of its own.
    private final class Films: GenUIFiles, @unchecked Sendable {
        let data: Data
        /// Another digest for the same place.
        var version = 1
        init(_ data: Data) { self.data = data }
        func image(_ path: String, pixels: Int) async -> UIImage? { UIImage(data: data) }
        func film(_ path: String) async -> (data: Data, name: String)? { (data, "\(path)@\(version)") }
    }

    private var window: UIWindow!
    private let scroll = UIScrollView()
    private let block = GenUIBlockView()

    override func setUp() async throws {
        GenUIMotionView.forgetPlayed()
        CoverAnimation.reduceMotion = { false }
        let screen = UIViewController()
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: screen)
        scroll.frame = screen.view.bounds
        scroll.contentSize = CGSize(width: 300, height: 5000)
        scroll.contentInsetAdjustmentBehavior = .never
        screen.view.addSubview(scroll)
        scroll.addSubview(block)
    }

    override func tearDown() async throws {
        window.isHidden = true
        CoverAnimation.reduceMotion = { UIAccessibility.isReduceMotionEnabled }
    }

    /// Four frames of 60 ms that say they play once, whatever the card says.
    private static func film() -> Data {
        let data = NSMutableData()
        let made = CGImageDestinationCreateWithData(data, UTType.gif.identifier as CFString, 4, nil)!
        CGImageDestinationSetProperties(made, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 1]] as CFDictionary)
        for color in [UIColor.red, .green, .blue, .orange] {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let image = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 20), format: format).image { context in
                color.setFill()
                context.fill(CGRect(x: 0, y: 0, width: 40, height: 20))
            }
            CGImageDestinationAddImage(made, image.cgImage!, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.06]] as CFDictionary)
        }
        XCTAssertTrue(CGImageDestinationFinalize(made))
        return data as Data
    }

    /// One picture for each mode; `nil` is a still.
    private func show(_ modes: [String?], files: Films) {
        var elements: [String: Any] = ["card": ["type": "box", "props": ["role": "card", "gap": "blocks"], "children": modes.indices.map { "p\($0)" }]]
        for (index, mode) in modes.enumerated() {
            var props: [String: Any] = ["file": "media/\(index)", "width": 40, "height": 20, "thumbhash": "", "alt": "A", "role": "figure", "shape": "landscape", "maxHeight": "short"]
            if let mode { props["animate"] = mode }
            elements["p\(index)"] = ["type": "image", "props": props]
        }
        let json = try! JSONSerialization.data(withJSONObject: ["genuiRender": 1, "root": "card", "elements": elements])
        let planner = GenUIPlanner(document: GenUIRenderDocument.parse(json)!, traits: GenUITraits(text: nil, displayScale: 3))
        block.frame = CGRect(x: 0, y: 60, width: 300, height: planner.height(width: 300))
        block.show(planner, width: 300, identity: "card", files: files, runs: .reporting)
    }

    private func until(_ what: String, _ met: () -> Bool) async throws {
        for _ in 0..<250 {
            if met() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)")
    }

    private func motion(_ index: Int) throws -> GenUIMotionView { try XCTUnwrap(block.motions["p\(index)"]) }

    func testEachModePlaysAsItSaysAndAStillHasNoPlayer() async throws {
        show(["always", "once", "hover", "once-hover", nil], files: Films(Self.film()))
        try await until("all four are placed") { block.motions.count == 4 && block.motions.values.allSatisfy { $0.superview != nil } }
        XCTAssertNil(block.motions["p4"])
        let height = block.bounds.height
        let always = try motion(0), once = try motion(1), hover = try motion(2), both = try motion(3)
        try await until("always goes round past the file's own count") { always.advanced > 9 }
        try await until("once ends") { once.advanced == 3 && !once.isPlaying }
        try await until("once-hover ends") { both.advanced == 3 && !both.isPlaying }
        XCTAssertEqual([once.index, both.index], [3, 3], "at rest on the last frame")
        XCTAssertEqual(hover.index, 0, "on the first until it has played")
        XCTAssertEqual(hover.advanced, 0)

        hover.isHovered = true
        try await until("it goes round while the pointer is there") { hover.advanced > 5 }
        hover.isHovered = false
        try await until("the play it is in runs to its end") { !hover.isPlaying }
        XCTAssertEqual(hover.index, 3)
        XCTAssertEqual(hover.advanced % 4, 3)

        // A finger's touch plays it once more, from the first frame.
        let before = once.advanced
        once.touched()
        try await until("played by a touch") { once.advanced == before + 4 && !once.isPlaying }
        XCTAssertEqual(once.index, 3)
        XCTAssertEqual(block.bounds.height, height)
    }

    /// The kind agents make most: a WebP of its own frames and times.
    func testAnAnimatedWebPPlaysInEachMode() async throws {
        let webp = try Data(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("HappyUIKitTests/Fixtures/moving.webp"))
        let frames = CGImageSourceGetCount(try XCTUnwrap(CGImageSourceCreateWithData(webp as CFData, nil)))
        XCTAssertGreaterThan(frames, 1)
        show(["always", "once", "hover", "once-hover", nil], files: Films(webp))
        try await until("always goes round") { block.motions["p0"]?.advanced ?? 0 > frames }
        let once = try motion(1), hover = try motion(2), both = try motion(3)
        try await until("the two that play once end") { [once, both].allSatisfy { $0.advanced == frames - 1 && !$0.isPlaying } }
        XCTAssertEqual([once.index, both.index, hover.index], [frames - 1, frames - 1, 0])
        for motion in [hover, both] { motion.isHovered = true }
        try await until("both play under a pointer") { hover.advanced > frames && both.advanced > 2 * frames }
        XCTAssertNil(block.motions["p4"])
    }

    func testFirstShownIsOncePerDigestHoweverOftenItIsShown() async throws {
        let files = Films(Self.film())
        show(["once"], files: files)
        try await until("played") { block.motions["p0"]?.advanced == 3 }
        // Another card of the same widget that keeps the picture, and a view of its own.
        show(["once", nil], files: files)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(try motion(0).advanced, 3, "the same view, not played again")
        let again = GenUIMotionView(try motion(0).film, animate: .once)
        again.frame = CGRect(x: 0, y: 500, width: 40, height: 20)
        scroll.addSubview(again)
        try await until("it has a frame") { again.index != nil }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(again.index, 3)
        XCTAssertEqual(again.advanced, 0)

        files.version = 2
        show(["once", nil, nil], files: files)
        try await until("a new digest plays") { block.motions["p0"]?.film.name == "media/0@2" && block.motions["p0"]?.advanced == 3 }
    }

    func testItIsHeldOffScreenAndGoesOnFromThere() async throws {
        show(["always"], files: Films(Self.film()))
        try await until("it plays") { block.motions["p0"]?.advanced ?? 0 > 2 }
        scroll.contentOffset.y = 3000
        try await Task.sleep(for: .milliseconds(400))
        let motion = try motion(0), held = motion.advanced
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(motion.advanced, held)
        XCTAssertFalse(motion.holdsNextFrame)
        scroll.contentOffset.y = 0
        try await until("it goes on") { motion.advanced > held }

        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        let away = motion.advanced
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(motion.advanced, away)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await until("back in front") { motion.advanced > away }
    }

    func testWithReducedMotionItRestsOnItsLastFrameOrItsFirst() async throws {
        CoverAnimation.reduceMotion = { true }
        show(["always", "once", "hover", "once-hover"], files: Films(Self.film()))
        try await until("all have a frame") { block.motions.count == 4 && block.motions.values.allSatisfy { $0.index != nil } }
        for index in 0..<4 { try motion(index).touched(); try motion(index).isHovered = true }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(try (0..<4).map { try motion($0).index }, [0, 3, 0, 3])
        XCTAssertEqual(try (0..<4).map { try motion($0).advanced }, [0, 0, 0, 0])

        // The viewer's plays all the same.
        let viewer = GenUIMotionView(try motion(0).film, animate: nil)
        viewer.frame = CGRect(x: 0, y: 20, width: 40, height: 20)
        scroll.addSubview(viewer)
        try await until("the viewer plays") { viewer.advanced > 5 }
    }
}
#endif
