#if canImport(UIKit)
import UIKit

/// One finger down and up on the window, as the digitizer delivers it: a
/// touch with its HID event, sent through `UIApplication.sendEvent(_:)`,
/// so it is hit-tested and every gesture recognizer on the way sees it (and
/// may delay, cancel or claim it) as a person's would. The harness's
/// `SyntheticTouch`, here for the hosted tests; IOKit's HID event functions
/// and UITouch's setters are private, found at run time.
@MainActor
enum HostedFinger {
    private typealias Phase = UITouch.Phase

    private typealias CreateHand = @convention(c) (CFAllocator?, UInt64, UInt32, UInt32, UInt32, UInt32, UInt32,
                                                   Double, Double, Double, Double, Double, UInt8, UInt8, UInt32) -> OpaquePointer?
    private typealias CreateFinger = @convention(c) (CFAllocator?, UInt64, UInt32, UInt32, UInt32, Double, Double, Double, Double, Double,
                                                     Double, Double, Double, Double, Double, UInt8, UInt8, UInt32) -> OpaquePointer?
    private typealias Append = @convention(c) (OpaquePointer, OpaquePointer, UInt32) -> Void
    private typealias SetInteger = @convention(c) (OpaquePointer, UInt32, Int) -> Void
    private typealias SetSender = @convention(c) (OpaquePointer, UInt64) -> Void

    private static let iokit = dlopen("/System/Library/Frameworks/IOKit.framework/IOKit", RTLD_NOW)
    private static func symbol<T>(_ name: String, _ type: T.Type) -> T? {
        dlsym(iokit, name).map { unsafeBitCast($0, to: type) }
    }
    private static let createHand = symbol("IOHIDEventCreateDigitizerEvent", CreateHand.self)
    private static let createFinger = symbol("IOHIDEventCreateDigitizerFingerEventWithQuality", CreateFinger.self)
    private static let append = symbol("IOHIDEventAppendEvent", Append.self)
    private static let setInteger = symbol("IOHIDEventSetIntegerValue", SetInteger.self)
    private static let setSender = symbol("IOHIDEventSetSenderID", SetSender.self)

    // IOHIDEventTypes.h: the digitizer event type, its fields and masks.
    private static let isDisplayIntegrated: UInt32 = (11 << 16) | 25
    private static let range: UInt32 = 1, touch: UInt32 = 2
    private static let hand: UInt32 = 3

    /// Whether this system lets a test make touches at all.
    static var available: Bool {
        createHand != nil && createFinger != nil && append != nil && setInteger != nil && setSender != nil
            && UIApplication.shared.responds(to: NSSelectorFromString("_touchesEvent"))
    }

    /// A tap at `point`, in `window`: down, held as a quick tap is, up.
    static func tap(at point: CGPoint, in window: UIWindow) async throws {
        let touch = UITouch()
        let view = window.hitTest(point, with: nil)
        touch.setValue(window, forKey: "window")
        touch.setValue(view, forKey: "view")
        call(touch, "setTapCount:", int: 1)
        call(touch, "_setIsFirstTouchForView:", bool: true)
        send(touch, .began, at: point)
        try await Task.sleep(for: .milliseconds(60))
        send(touch, .ended, at: point)
    }

    /// Like the harness's SyntheticTouch, run a drag through the window's
    /// real recognizers, including the enclosing drawer and list pans.
    static func drag(from start: CGPoint, to end: CGPoint, in window: UIWindow, cancelled: Bool = false) async throws {
        let touch = UITouch()
        touch.setValue(window, forKey: "window")
        touch.setValue(window.hitTest(start, with: nil), forKey: "view")
        call(touch, "setTapCount:", int: 1)
        call(touch, "_setIsFirstTouchForView:", bool: true)
        send(touch, .began, at: start)
        for step in 1...14 {
            try await Task.sleep(for: .milliseconds(16))
            let t = CGFloat(step) / 14
            send(touch, .moved, at: CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t))
        }
        try await Task.sleep(for: .milliseconds(40))
        send(touch, cancelled ? .cancelled : .ended, at: end)
    }

    private static func hidEvent(_ phase: Phase, at point: CGPoint) -> AnyObject? {
        guard let createHand, let createFinger, let append, let setInteger, let setSender else { return nil }
        let time = mach_absolute_time()
        let touching: UInt8 = phase == .ended || phase == .cancelled ? 0 : 1
        let mask: UInt32 = phase == .moved ? 4 : range | touch
        guard let handEvent = createHand(kCFAllocatorDefault, time, hand, 0, 0, mask, 0, 0, 0, 0, 0, 0, 0, touching, 0),
              let fingerEvent = createFinger(kCFAllocatorDefault, time, 1, 2, mask, Double(point.x), Double(point.y), 0, 0, 0,
                                             5, 5, 1, 1, 1, touching, touching, 0) else { return nil }
        setInteger(handEvent, isDisplayIntegrated, 1)
        setSender(handEvent, 0x0000_0001_2345_6789)
        append(handEvent, fingerEvent, 0)
        _ = Unmanaged<AnyObject>.fromOpaque(UnsafeRawPointer(fingerEvent)).takeRetainedValue()
        return Unmanaged<AnyObject>.fromOpaque(UnsafeRawPointer(handEvent)).takeRetainedValue()
    }

    private static func send(_ touch: UITouch, _ phase: Phase, at point: CGPoint) {
        guard let hid = hidEvent(phase, at: point) else { return }
        call(touch, "_setLocationInWindow:resetPrevious:", point: point, bool: phase == .began)
        call(touch, "setPhase:", int: phase.rawValue)
        call(touch, "setTimestamp:", double: ProcessInfo.processInfo.systemUptime)
        touch.perform(NSSelectorFromString("_setHidEvent:"), with: hid)
        guard let event = UIApplication.shared.perform(NSSelectorFromString("_touchesEvent"))?.takeUnretainedValue() as? UIEvent else { return }
        event.perform(NSSelectorFromString("_clearTouches"))
        event.perform(NSSelectorFromString("_setHIDEvent:"), with: hid)
        call(event, "_addTouch:forDelayedDelivery:", object: touch, bool: false)
        UIApplication.shared.sendEvent(event)
    }

    private static func call(_ target: NSObject, _ name: String, int value: Int) {
        let selector = NSSelectorFromString(name)
        guard target.responds(to: selector) else { return }
        typealias Function = @convention(c) (NSObject, Selector, Int) -> Void
        unsafeBitCast(target.method(for: selector), to: Function.self)(target, selector, value)
    }
    private static func call(_ target: NSObject, _ name: String, bool value: Bool) {
        let selector = NSSelectorFromString(name)
        guard target.responds(to: selector) else { return }
        typealias Function = @convention(c) (NSObject, Selector, Bool) -> Void
        unsafeBitCast(target.method(for: selector), to: Function.self)(target, selector, value)
    }
    private static func call(_ target: NSObject, _ name: String, double value: Double) {
        let selector = NSSelectorFromString(name)
        guard target.responds(to: selector) else { return }
        typealias Function = @convention(c) (NSObject, Selector, Double) -> Void
        unsafeBitCast(target.method(for: selector), to: Function.self)(target, selector, value)
    }
    private static func call(_ target: NSObject, _ name: String, point: CGPoint, bool: Bool) {
        let selector = NSSelectorFromString(name)
        guard target.responds(to: selector) else { return }
        typealias Function = @convention(c) (NSObject, Selector, CGPoint, Bool) -> Void
        unsafeBitCast(target.method(for: selector), to: Function.self)(target, selector, point, bool)
    }
    private static func call(_ target: NSObject, _ name: String, object: AnyObject, bool: Bool) {
        let selector = NSSelectorFromString(name)
        guard target.responds(to: selector) else { return }
        typealias Function = @convention(c) (NSObject, Selector, AnyObject, Bool) -> Void
        unsafeBitCast(target.method(for: selector), to: Function.self)(target, selector, object, bool)
    }
}
#endif
