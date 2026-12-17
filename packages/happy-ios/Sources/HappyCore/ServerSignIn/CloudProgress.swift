import Foundation

/// A file has a long absolute deadline to allow large uploads. A stalled
/// Cloud upload must not occupy a delivery slot that long. Leave the flow
/// alive while its byte count advances, with one sleeper per upload.
final class CloudProgress: @unchecked Sendable {
    private let lock = NSLock()
    private var last = ContinuousClock.now
    private var bytes = 0

    func wrote(_ count: Int) {
        lock.withLock {
            if count > bytes { bytes = count; last = .now }
        }
    }

    func watch<T: Sendable>(limit: Duration = .seconds(35), _ operation: @escaping @Sendable () async throws -> T) async throws -> T {
        try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask { try await operation() }
            group.addTask { [self] in
                while true {
                    let due = lock.withLock { last + limit }
                    try await Task.sleep(until: due, clock: .continuous)
                    if lock.withLock({ last + limit <= .now }) { throw URLError(.timedOut) }
                }
            }
            defer { group.cancelAll() }
            guard let response = try await group.next() else { throw CancellationError() }
            return response
        }
    }
}
