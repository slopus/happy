import XCTest

/// Drives the New Tab page's keyboard for a screen recording: the keyboard
/// comes up from a tap, then a finger drags it half way down, back up and
/// away. `NEWTAB_MOTION` (`TEST_RUNNER_NEWTAB_MOTION`) is `thread` (the
/// composer), `channel` (the finder) or `scroll` (the composer, then the
/// cards scrolled up and back and dragged on down past the area's top,
/// which carries the keyboard away); unset, it is skipped.
@MainActor
final class NewTabMotionUITests: XCTestCase {
    func testKeyboardMotion() throws {
        guard let mode = ProcessInfo.processInfo.environment["NEWTAB_MOTION"] else { throw XCTSkip("no NEWTAB_MOTION") }
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-botkinds", "-spaces", "-widgets", "-open", "newwork", "-newtab", mode == "channel" ? "channel" : "thread", "-nokeyboard", "-messaging"]
        app.launch()
        Thread.sleep(forTimeInterval: 4)
        let size = app.windows.firstMatch.frame.size
        Thread.sleep(forTimeInterval: 1)
        // Touches of its own, which don't wait for the cards' animations.
        let field = mode == "channel" ? app.descendants(matching: .any)["new-tab-find"].firstMatch.frame : app.textViews.firstMatch.frame
        let tap = Pointer.path(at: CGPoint(x: field.midX, y: field.midY))
        Pointer.lift(tap, at: 0.05)
        try Pointer.synthesize(tap)
        Thread.sleep(forTimeInterval: 2.5)
        if mode == "scroll" {
            // On the cards, in the area: up, held, back, then on down.
            let x = size.width / 2
            let low = CGPoint(x: x, y: size.height * 0.33), high = CGPoint(x: x, y: size.height * 0.13)
            let path = Pointer.path(at: low)
            var time = 0.0
            func move(to point: CGPoint, from: CGPoint, over seconds: Double) {
                let steps = Int(seconds * 60)
                for step in 1...steps {
                    time += seconds / Double(steps)
                    Pointer.move(path, to: CGPoint(x: x, y: from.y + (point.y - from.y) * CGFloat(step) / CGFloat(steps)), at: time)
                }
            }
            move(to: high, from: low, over: 1.0)
            time += 0.8
            Pointer.move(path, to: high, at: time)
            move(to: low, from: high, over: 1.0)
            time += 0.6
            Pointer.move(path, to: low, at: time)
            move(to: high, from: low, over: 0.8)
            time += 0.4
            Pointer.move(path, to: high, at: time)
            move(to: CGPoint(x: x, y: size.height - 4), from: high, over: 1.8)
            Pointer.lift(path, at: time + 0.05)
            try Pointer.synthesize(path)
            Thread.sleep(forTimeInterval: 2)
            return
        }
        // At the left edge, beside the cards, just over the composer: the
        // transcript's.
        let x: CGFloat = 6
        let start = CGPoint(x: x, y: size.height * 0.42)
        // The finder's keyboard has no suggestions bar: half way down it is higher.
        let half = CGPoint(x: x, y: size.height * (mode == "channel" ? 0.76 : 0.84))
        let back = CGPoint(x: x, y: size.height * 0.67)
        let end = CGPoint(x: x, y: size.height - 4)
        let path = Pointer.path(at: start)
        var time = 0.0
        func move(to point: CGPoint, from: CGPoint, over seconds: Double) {
            let steps = Int(seconds * 60)
            for step in 1...steps {
                let t = CGFloat(step) / CGFloat(steps)
                time += seconds / Double(steps)
                Pointer.move(path, to: CGPoint(x: from.x, y: from.y + (point.y - from.y) * t), at: time)
            }
        }
        move(to: half, from: start, over: 1.2)
        time += 0.8
        Pointer.move(path, to: half, at: time)
        move(to: back, from: half, over: 1.0)
        time += 0.6
        Pointer.move(path, to: back, at: time)
        move(to: end, from: back, over: 1.2)
        Pointer.lift(path, at: time + 0.05)
        try Pointer.synthesize(path)
        Thread.sleep(forTimeInterval: 2)
    }
}

/// XCTest's own touch paths, which a coordinate's press-and-drag can't
/// turn back with.
private enum Pointer {
    static func path(at point: CGPoint) -> NSObject {
        let type = NSClassFromString("XCPointerEventPath") as! NSObject.Type
        let selector = NSSelectorFromString("initForTouchAtPoint:offset:")
        typealias Init = @convention(c) (AnyObject, Selector, CGPoint, Double) -> AnyObject
        let allocated = type.perform(NSSelectorFromString("alloc")).takeUnretainedValue()
        let method = unsafeBitCast(allocated.method(for: selector), to: Init.self)
        return method(allocated, selector, point, 0) as! NSObject
    }

    static func move(_ path: NSObject, to point: CGPoint, at offset: Double) {
        let selector = NSSelectorFromString("moveToPoint:atOffset:")
        typealias Move = @convention(c) (AnyObject, Selector, CGPoint, Double) -> Void
        unsafeBitCast(path.method(for: selector), to: Move.self)(path, selector, point, offset)
    }

    static func lift(_ path: NSObject, at offset: Double) {
        let selector = NSSelectorFromString("liftUpAtOffset:")
        typealias Lift = @convention(c) (AnyObject, Selector, Double) -> Void
        unsafeBitCast(path.method(for: selector), to: Lift.self)(path, selector, offset)
    }

    static func synthesize(_ path: NSObject) throws {
        let type = NSClassFromString("XCSynthesizedEventRecord") as! NSObject.Type
        let initSelector = NSSelectorFromString("initWithName:interfaceOrientation:")
        typealias Init = @convention(c) (AnyObject, Selector, NSString, Int) -> AnyObject
        let allocated = type.perform(NSSelectorFromString("alloc")).takeUnretainedValue()
        let record = unsafeBitCast(allocated.method(for: initSelector), to: Init.self)(allocated, initSelector, "swipe" as NSString, 1) as! NSObject
        record.perform(NSSelectorFromString("addPointerEventPath:"), with: path)
        let synthesize = NSSelectorFromString("synthesizeWithError:")
        typealias Run = @convention(c) (AnyObject, Selector, UnsafeMutablePointer<NSError?>?) -> Bool
        var error: NSError?
        guard unsafeBitCast(record.method(for: synthesize), to: Run.self)(record, synthesize, &error) else { throw error ?? NSError(domain: "Pointer", code: 1) }
    }
}
