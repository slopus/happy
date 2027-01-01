import XCTest

/// A real finger on a path of its own: held, moved through several points
/// and let go, which `press(forDuration:thenDragTo:)` can't do. XCTest's own
/// event path, which it plays its gestures with.
@MainActor
enum Finger {
    struct Leg {
        var to: CGPoint
        var takes: Double
    }

    /// Down at `start` for `holds`, along `legs`, then up. Returns once done.
    static func play(from start: CGPoint, holds: Double, legs: [Leg]) throws {
        let pathType = try XCTUnwrap(NSClassFromString("XCPointerEventPath") as? NSObject.Type)
        let recordType = try XCTUnwrap(NSClassFromString("XCSynthesizedEventRecord") as? NSObject.Type)
        func method<T>(_ object: NSObject, _ name: String, _ type: T.Type) throws -> (T, Selector) {
            let selector = NSSelectorFromString(name)
            let implementation = try XCTUnwrap(object.method(for: selector), name)
            return (unsafeBitCast(implementation, to: type), selector)
        }
        // An open iPhone Duo's own display is upright, its window on its side.
        let window = XCUIApplication().windows.firstMatch.frame
        let turned = XCUIApplication().liesOnItsSide
        func placed(_ point: CGPoint) -> CGPoint { turned ? CGPoint(x: point.y, y: window.width - point.x) : point }
        let start = placed(start), legs = legs.map { Leg(to: placed($0.to), takes: $0.takes) }
        var from = start
        let raw = try XCTUnwrap(pathType.perform(NSSelectorFromString("alloc"))?.takeUnretainedValue() as? NSObject)
        let (begin, beginSelector) = try method(raw, "initForTouchAtPoint:offset:", (@convention(c) (NSObject, Selector, CGPoint, Double) -> NSObject).self)
        let path = begin(raw, beginSelector, start, 0)
        let (move, moveSelector) = try method(path, "moveToPoint:atOffset:", (@convention(c) (NSObject, Selector, CGPoint, Double) -> Void).self)
        let (lift, liftSelector) = try method(path, "liftUpAtOffset:", (@convention(c) (NSObject, Selector, Double) -> Void).self)
        var time = holds
        for leg in legs {
            let steps = max(1, Int(leg.takes * 60))
            for step in 1...steps {
                // It speeds up and slows down as a hand does.
                let part = Double(step) / Double(steps), eased = part * part * (3 - 2 * part)
                move(path, moveSelector, CGPoint(x: from.x + (leg.to.x - from.x) * eased, y: from.y + (leg.to.y - from.y) * eased), time + leg.takes * part)
            }
            time += leg.takes
            from = leg.to
        }
        lift(path, liftSelector, time)
        let made = try XCTUnwrap(recordType.perform(NSSelectorFromString("alloc"))?.takeUnretainedValue() as? NSObject)
        // An iPhone Duo has a display for each side: the one the app is on.
        let (name, nameSelector) = try method(made, "initWithName:displayID:interfaceOrientation:", (@convention(c) (NSObject, Selector, NSString, Int, Int) -> NSObject).self)
        let display = (XCUIScreen.lit.value(forKey: "displayID") as? NSNumber)?.intValue ?? 1
        let record = name(made, nameSelector, "finger", display, 1)
        record.perform(NSSelectorFromString("addPointerEventPath:"), with: path)
        let (send, sendSelector) = try method(record, "synthesizeWithError:", (@convention(c) (NSObject, Selector, AutoreleasingUnsafeMutablePointer<NSError?>?) -> Bool).self)
        var error: NSError?
        XCTAssertTrue(send(record, sendSelector, &error), "\(String(describing: error))")
    }
}
