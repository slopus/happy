import Foundation

/// Outbox backoffs run normally, but advance this clock instead of wall time.
final class IntentTestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var milliseconds: Int64 = 1_000_000

    func now() -> Int64 { lock.withLock { milliseconds } }

    func sleep(_ duration: Duration) async {
        let (seconds, attoseconds) = duration.components
        lock.withLock { milliseconds += seconds * 1000 + attoseconds / 1_000_000_000_000_000 }
        await Task.yield()
    }
}
