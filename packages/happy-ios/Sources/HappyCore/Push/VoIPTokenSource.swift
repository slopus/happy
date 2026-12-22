import Foundation

/// This install's PushKit VoIP token, as `PKPushRegistry` last gave it.
/// PushKit hands it over on its own soon after the registry is made, and
/// again when it changes; a registration that asks before then waits a
/// little for it, and goes without it after.
public actor VoIPTokenSource {
    private var current: Data?
    private var waiters: [UUID: CheckedContinuation<Data?, Never>] = [:]
    private var changed: @Sendable () async -> Void = {}

    public init() {}

    /// Called after a token that differs from the one before, such as to
    /// register it again (`CloudPush.voipTokenChanged`).
    public func onChange(_ action: @escaping @Sendable () async -> Void) { changed = action }

    /// The token, waiting up to `wait` for PushKit's first.
    public func token(wait: Duration = .seconds(3)) async -> Data? {
        if let current { return current }
        let id = UUID()
        return await withCheckedContinuation { continuation in
            waiters[id] = continuation
            Task {
                try? await Task.sleep(for: wait)
                self.resume(id, with: nil)
            }
        }
    }

    /// `pushRegistry(_:didUpdate:for:)`.
    public func didUpdate(_ token: Data) async {
        let isNew = current != nil && current != token
        current = token
        for id in Array(waiters.keys) { resume(id, with: token) }
        if isNew { await changed() }
    }

    /// `pushRegistry(_:didInvalidatePushTokenFor:)`.
    public func didInvalidate() async {
        let had = current != nil
        current = nil
        if had { await changed() }
    }

    private func resume(_ id: UUID, with token: Data?) {
        waiters.removeValue(forKey: id)?.resume(returning: token)
    }
}
