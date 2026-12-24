import Foundation

/// The "You're in!" notices: kept Happy Cloud servers that were waitlisted
/// and have been let in (`AgentConnections.recheckWaitlisted`), by
/// connection, until the person acts on one. Home shows the first at its
/// top. A dismissal is remembered per server, so its notice never comes
/// back; opening that server (its onboarding) takes its notice away too.
/// Kept on this device only, across launches: once let in a server is
/// no longer waitlisted, and nothing else would say so again.
public final class LetInNotices: @unchecked Sendable {
    private let store: any KeyValueStore
    private let lock = NSLock()
    static let pendingKey = "happy.cloud.letIn.pending.v1"
    static let dismissedKey = "happy.cloud.letIn.dismissed.v1"

    public init(store: any KeyValueStore) { self.store = store }

    private func read(_ key: String) -> [String] {
        store.string(forKey: key).flatMap { try? JSONDecoder().decode([String].self, from: Data($0.utf8)) } ?? []
    }

    private func write(_ ids: [String], _ key: String) {
        store.set(ids.isEmpty ? nil : String(decoding: (try? JSONEncoder().encode(ids)) ?? Data("[]".utf8), as: UTF8.self), forKey: key)
    }

    /// Waiting to be shown, oldest first.
    public var pending: [String] { lock.withLock { read(Self.pendingKey) } }

    /// The one home shows: the oldest whose connection is still here.
    public func current(among connections: Set<String>) -> String? { pending.first(where: connections.contains) }

    /// `ids` were let in. One dismissed before, or already waiting, isn't added again.
    public func letIn(_ ids: [String]) {
        lock.withLock {
            let dismissed = Set(read(Self.dismissedKey))
            var pending = read(Self.pendingKey)
            for id in ids where !dismissed.contains(id) && !pending.contains(id) { pending.append(id) }
            write(pending, Self.pendingKey)
        }
    }

    /// The ×: gone, and never shown again for this server.
    public func dismiss(_ id: String) {
        lock.withLock {
            write(read(Self.pendingKey).filter { $0 != id }, Self.pendingKey)
            var dismissed = read(Self.dismissedKey)
            if !dismissed.contains(id) { dismissed.append(id) }
            write(dismissed, Self.dismissedKey)
        }
    }

    /// The server opened (its onboarding with it): its notice has done its work.
    public func opened(_ id: String) {
        lock.withLock {
            let pending = read(Self.pendingKey)
            guard pending.contains(id) else { return }
            write(pending.filter { $0 != id }, Self.pendingKey)
        }
    }
}
