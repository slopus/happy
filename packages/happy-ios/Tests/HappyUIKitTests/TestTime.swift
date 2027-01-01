import Foundation
import XCTest

/// How much slower than a Mac's simulator this one runs, from
/// `HAPPY_TEST_TIME_SCALE`: CI sets it for its virtual Macs, and it is 1
/// anywhere else. Budgets of time multiply by it and counts of frames sampled
/// divide by it; what any one frame shows is checked the same at every scale.
enum TestTime {
    static let scale: Double = {
        guard let value = ProcessInfo.processInfo.environment["HAPPY_TEST_TIME_SCALE"].flatMap(Double.init), value > 1 else { return 1 }
        return value
    }()

    /// `budget`, at this simulator's speed.
    static func budget(_ budget: Double) -> Double { budget * scale }

    /// A floor of `frames` frames sampled, in what this simulator draws in
    /// their time.
    static func sampled(_ frames: Int) -> Int { Int((Double(frames) / scale).rounded(.down)) }
}

/// Limits on speed: how long a frame or a piece of work takes, how fast
/// something moves from frame to frame. A device holds to them. A simulator
/// shares its Mac with whatever else runs there, so one missed there is
/// printed with its number and fails nothing. Only for speed: what is on
/// screen, in what order and where it ends up is asserted everywhere.
enum SpeedLimit {
    static let counts: Bool = {
        #if targetEnvironment(simulator)
        false
        #else
        true
        #endif
    }()

    static func less<Value: Comparable>(_ value: Value, than limit: Value, _ what: @autoclosure () -> String, file: StaticString = #filePath, line: UInt = #line) {
        hold(value < limit, "\(value) is not less than \(limit) - \(what())", file, line)
    }

    static func atMost<Value: Comparable>(_ value: Value, _ limit: Value, _ what: @autoclosure () -> String, file: StaticString = #filePath, line: UInt = #line) {
        hold(value <= limit, "\(value) is greater than \(limit) - \(what())", file, line)
    }

    static func greater<Value: Comparable>(_ value: Value, than limit: Value, _ what: @autoclosure () -> String, file: StaticString = #filePath, line: UInt = #line) {
        hold(value > limit, "\(value) is not greater than \(limit) - \(what())", file, line)
    }

    private static func hold(_ held: Bool, _ missed: @autoclosure () -> String, _ file: StaticString, _ line: UInt) {
        guard !held else { return }
        let missed = missed()
        if counts { XCTFail(missed, file: file, line: line) } else { print("SPEED LIMIT missed, not counted on a simulator: \(missed) (\(file):\(line))") }
    }
}
