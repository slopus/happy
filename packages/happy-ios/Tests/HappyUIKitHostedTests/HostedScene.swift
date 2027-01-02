#if canImport(UIKit)
import HappyLayout
import UIKit
import XCTest

/// The host's window scene once it is in the foreground. These tests are
/// for what only a running application gives a view, so without one they
/// fail; they never skip.
@MainActor
func hostedActiveScene(file: StaticString = #filePath, line: UInt = #line) async throws -> UIWindowScene {
    let deadline = ContinuousClock.now + .seconds(10)
    var found: UIWindowScene?
    while found == nil, ContinuousClock.now < deadline {
        found = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        if found == nil { try await Task.sleep(for: .milliseconds(50)) }
    }
    return try XCTUnwrap(found, "the host has no foreground active window scene", file: file, line: line)
}

/// A window of `scene`, key and visible over the host's, with `root`, by
/// default an empty screen to put views on. `narrow`: where the screen is
/// wide (an iPad, an open iPhone Duo) as wide as an iPhone and compact, as
/// beside another app, which gets the iPhone's layouts.
@MainActor
func hostedKeyWindow(in scene: UIWindowScene, root: UIViewController = UIViewController(), narrow: Bool = false) -> UIWindow {
    let window = UIWindow(windowScene: scene)
    if narrow { window.narrowAsBesideAnotherApp() }
    window.rootViewController = root
    window.makeKeyAndVisible()
    return window
}

/// `layer` or one above it has an animation not yet committed (Core
/// Animation gives an animation its begin time when it commits it): a
/// display frame read now isn't one anyone sees, as every presentation
/// reads its model, the animation's end, until the commit.
@MainActor
func hostedUncommitted(_ layer: CALayer) -> Bool {
    var next: CALayer? = layer
    while let layer = next {
        if layer.animationKeys()?.contains(where: { layer.animation(forKey: $0)?.beginTime == 0 }) == true { return true }
        next = layer.superlayer
    }
    return false
}

extension UIWindow {
    /// See `hostedKeyWindow(in:root:narrow:)`.
    func narrowAsBesideAnotherApp() {
        guard windowScene?.traitCollection.horizontalSizeClass == .regular else { return }
        frame.size.width = 390
        traitOverrides.horizontalSizeClass = .compact
    }
}

extension UITraitCollection {
    /// The system stands the bars up the window's side: an iPhone Duo.
    var verticalBarEdgeIsSet: Bool {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) { return verticalBarEdge != .unspecified }
        #endif
        return false
    }
}

extension UIWindow {
    /// An iPhone Duo, open: its bars stand up its side, and it is as wide
    /// folded out as no folded one is.
    var isOpenDuo: Bool { traitCollection.verticalBarEdgeIsSet && min(bounds.width, bounds.height) >= HomeRail.compactBelow }
}

/// Calls back on every display frame, so a blocked main thread shows as a gap.
@MainActor
final class TickRecorder: NSObject {
    private var link: CADisplayLink?
    private let onTick: (CFTimeInterval) -> Void

    init(_ onTick: @escaping (CFTimeInterval) -> Void) {
        self.onTick = onTick
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ link: CADisplayLink) { onTick(link.timestamp) }

    func stop() {
        link?.invalidate()
        link = nil
    }
}

/// After every test, the windows it left hidden leave the scene, and
/// nothing in them animates any more. XCTest keeps every test case alive
/// to the end of the run, and with it each window its teardown hid:
/// - on the scene, UIKit's focus updates and scene-wide passes walked
///   every earlier test's chats, so later tests' frame timings paid for
///   them (a still list waited up to 290 ms for a frame after a few dozen
///   tests);
/// - off it, their spinners, shimmers and rings kept running, and Core
///   Animation walks every animating layer nobody sees on each commit: by
///   the System Monitor's test, near the end, that was most of the main
///   thread's time and a hitch ratio of 6 to 20 ms/s against 0 alone.
/// Their screens stay as they were, all 2 GB of them: some tests' shared
/// state outlives them, and their memory costs no frame time. The
/// bundle's principal class, made once before the first test
/// (`HostedListResizeTests` did the same for its own tests).
@objc(HostedTestObserver)
@MainActor
final class HostedTestObserver: NSObject, @preconcurrency XCTestObservation {
    /// The host's own windows, there before any test.
    private var resident: Set<ObjectIdentifier> = []
    /// Windows taken off the scene. Something still running in one (a
    /// session's late update) can start an animation in it again.
    private let retired = NSHashTable<UIWindow>.weakObjects()

    override init() {
        super.init()
        resident = Set(Self.windows().map(ObjectIdentifier.init))
        XCTestObservationCenter.shared.addTestObserver(self)
    }

    func testCaseDidFinish(_ testCase: XCTestCase) {
        for window in Self.windows() where window.isHidden && !resident.contains(ObjectIdentifier(window)) && type(of: window) == UIWindow.self {
            window.windowScene = nil
            retired.add(window)
        }
        for window in retired.allObjects { Self.still(window.layer) }
    }

    private static func still(_ layer: CALayer) {
        if layer.animationKeys() != nil { layer.removeAllAnimations() }
        layer.sublayers?.forEach(still)
    }

    private static func windows() -> [UIWindow] {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    }
}
#endif
