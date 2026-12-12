import Foundation

/// Install-wide review eligibility. Both chat queues call this once when a new
/// local send is accepted. Delivery, retry, readback and analytics never touch it.
public final class ReviewProgress: @unchecked Sendable {
    public static let shared = ReviewProgress(defaults: .standard)
    /// Other clients also build HappyCore. Only iOS asks StoreKit for reviews.
    public static var device: ReviewProgress? {
        #if os(iOS)
        shared
        #else
        nil
        #endif
    }

    private let defaults: UserDefaults
    private let lock = NSLock()
    private static let threshold = 5
    private static let countKey = "review.userSends"
    private static let requestedKey = "review.requested"

    public init(defaults: UserDefaults) {
        self.defaults = defaults
        // Retire the old distinct-session counter without carrying any history forward.
        defaults.removeObject(forKey: "review.first")
        defaults.removeObject(forKey: "review.sessions")
    }

    private func coolingDown(at now: Date) -> Bool {
        guard let last = defaults.object(forKey: Self.requestedKey) as? Date else { return false }
        return now.timeIntervalSince(last) < 90 * 86_400
    }

    func acceptedSend(now: Date = Date()) {
        lock.withLock {
            let count = defaults.integer(forKey: Self.countKey)
            guard count < Self.threshold, !coolingDown(at: now) else { return }
            defaults.set(count + 1, forKey: Self.countKey)
        }
    }

    public func eligible(now: Date = Date()) -> Bool {
        lock.withLock { defaults.integer(forKey: Self.countKey) >= Self.threshold && !coolingDown(at: now) }
    }

    public func recordRequest(now: Date = Date()) {
        lock.withLock {
            defaults.set(now, forKey: Self.requestedKey)
            defaults.removeObject(forKey: Self.countKey)
        }
    }
}
