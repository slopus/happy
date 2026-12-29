import Foundation

/// When an artifact's page tries to open again. Nothing about the
/// connection ever ends it on an error: while the page is on screen and
/// the app in front, a failed try is followed by another after 1, 2, 4 and
/// 8 s, then every 12 s, for as long as that takes. Off screen or in the
/// background nothing is tried; back, or once the link is, it tries at
/// once and the waits start over. One try at a time.
///
/// The first moments look like any load: the page says it is waiting
/// (`says`) only once it has been in trouble for `quiet`.
///
/// Pure, with time passed in, so it is tested with a made-up clock.
/// `PageRetrier` drives it.
public struct PageRetry: Equatable, Sendable {
    public static let delays: [TimeInterval] = [1, 2, 4, 8]
    public static let cap: TimeInterval = 12
    /// How long a page in trouble still looks like one that loads.
    public static let quiet: TimeInterval = 3
    /// A try this old when the link comes back went out on the old one,
    /// and may hang there: it is started over.
    public static let stale: TimeInterval = 3

    /// A try that brought nothing for this long hangs, and is started over:
    /// each time in a row it is given longer, for a link that is only slow.
    public static let patience: [TimeInterval] = [30, 60, 120]
    /// Every so many failures in a row the page is made anew, not only
    /// loaded again.
    public static let rebuild = 3

    public enum Phase: Equatable, Sendable {
        /// Nothing to do: open, or ended on a definite answer.
        case idle
        /// A try is on its way.
        case trying
        /// The last try failed; the next is to come.
        case waiting
    }

    public enum Step: Equatable, Sendable {
        /// Try now, in place of any try still on its way.
        case retry
        /// Try once this has passed (`due`).
        case wait(TimeInterval)
        /// Nothing until the page is back in front: no timer runs.
        case hold
    }

    public private(set) var phase = Phase.idle
    /// Tries failed in a row since the page opened, or was last back.
    public private(set) var failures = 0
    private var hangs = 0
    private var visible: Bool
    private var foreground: Bool
    private var began: TimeInterval = 0
    /// Since when nothing has come of trying.
    private var trouble: TimeInterval?
    /// The try on its way was there when the app left the front.
    private var suspended = false

    public init(visible: Bool = false, foreground: Bool = true) {
        self.visible = visible
        self.foreground = foreground
    }

    public var active: Bool { visible && foreground }

    /// The wait after the `failures`th failure in a row.
    public static func delay(after failures: Int) -> TimeInterval {
        failures <= delays.count ? delays[max(0, failures - 1)] : cap
    }

    // MARK: The tries

    /// A try starts.
    public mutating func start(now: TimeInterval) {
        phase = .trying
        began = now
        suspended = false
    }

    /// The try failed in a way that may pass.
    public mutating func failed(now: TimeInterval) -> Step? {
        // One of several under way: the next is to come already.
        guard phase != .waiting else { return nil }
        if trouble == nil { trouble = phase == .trying ? began : now }
        phase = .waiting
        failures += 1
        return active ? .wait(Self.delay(after: failures)) : .hold
    }

    /// How much longer the try on its way may take.
    public func left(now: TimeInterval) -> TimeInterval? {
        phase == .trying ? max(0, began + Self.patience[min(hangs, Self.patience.count - 1)] - now) : nil
    }

    /// That time is over (`left`): a hung try is a failed one, its next at once.
    public mutating func overdue(now: TimeInterval) -> Step? {
        guard active, left(now: now) == 0 else { return nil }
        if trouble == nil { trouble = began }
        failures += 1
        hangs += 1
        return .retry
    }

    /// The next try makes the page anew.
    public var rebuilds: Bool { failures > 0 && failures.isMultiple(of: Self.rebuild) }

    /// The page's bytes arrive: it shows, and is never started over. The
    /// failures count on until it is whole, so one that keeps breaking off
    /// backs off too.
    public mutating func arrived() {
        phase = .idle
        trouble = nil
        hangs = 0
        suspended = false
    }

    /// The page is open, or a definite answer or the person ended it.
    public mutating func end() {
        arrived()
        failures = 0
    }

    /// The wait is over.
    public func due() -> Step? { phase == .waiting && active ? .retry : nil }

    // MARK: What is around it

    public mutating func setVisible(_ value: Bool, now: TimeInterval) -> Step? {
        change(now: now) { $0.visible = value }
    }

    public mutating func setForeground(_ value: Bool, now: TimeInterval) -> Step? {
        if !value, phase == .trying { suspended = true }
        return change(now: now) { $0.foreground = value }
    }

    /// The link is back. `reached`: it was away until now, so an old try
    /// went out before it.
    public mutating func linked(reached: Bool, now: TimeInterval) -> Step? {
        failures = 0
        guard active else { return nil }
        if phase == .waiting { return .retry }
        return phase == .trying && reached && now - began >= Self.stale ? .retry : nil
    }

    private mutating func change(now: TimeInterval, _ apply: (inout Self) -> Void) -> Step? {
        let before = active
        apply(&self)
        guard active != before else { return nil }
        guard active else { return phase == .waiting ? .hold : nil }
        failures = 0
        // Back: it looks like a load again before it says anything.
        if trouble != nil { trouble = now }
        return phase == .waiting || (phase == .trying && (suspended || left(now: now) == 0)) ? .retry : nil
    }

    // MARK: What it says

    /// When the page says it is waiting, if it is in trouble.
    public var saysAt: TimeInterval? { trouble.map { $0 + Self.quiet } }

    public func says(now: TimeInterval) -> Bool { saysAt.map { now >= $0 } ?? false }
}
