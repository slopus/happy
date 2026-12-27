import Foundation

/// The tools the person chose Always allow for, per server (its
/// connection) and tool, kept on this phone. They cover only runs the
/// person started themselves; Settings lists them and takes them back.
public final class ClientToolPermissions: @unchecked Sendable {
    public static let shared = ClientToolPermissions()
    /// Posted on any thread when a server's list changes.
    public static let changed = Notification.Name("ClientToolPermissions.changed")

    private static let key = "happy.clientTools.alwaysAllowed.v1"
    private let lock = NSLock()
    // Safe to share: UserDefaults is thread-safe, and `lock` holds each read and write together.
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    private var kept: [String: [String]] { defaults.dictionary(forKey: Self.key) as? [String: [String]] ?? [:] }

    public func allowed(on connection: String) -> [String] { lock.withLock { kept[connection] ?? [] } }

    public func allows(_ tool: String, on connection: String) -> Bool { allowed(on: connection).contains(tool) }

    public func allow(_ tool: String, on connection: String) {
        change(connection) { $0.contains(tool) ? $0 : $0 + [tool] }
    }

    public func revoke(_ tool: String, on connection: String) {
        change(connection) { $0.filter { $0 != tool } }
    }

    /// The server is gone from this phone, and what was allowed on it.
    public func forget(_ connection: String) { change(connection) { _ in [] } }

    private func change(_ connection: String, _ body: ([String]) -> [String]) {
        let moved = lock.withLock {
            var all = kept
            let before = all[connection] ?? [], after = body(before)
            guard after != before else { return false }
            all[connection] = after.isEmpty ? nil : after
            defaults.set(all, forKey: Self.key)
            return true
        }
        if moved { NotificationCenter.default.post(name: Self.changed, object: nil) }
    }
}
