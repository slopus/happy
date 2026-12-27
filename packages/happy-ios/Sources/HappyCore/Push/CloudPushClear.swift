import Foundation
import HappyWire

/// Which of a server's delivered notifications to take away, because the
/// person has written in that agent's chat: every one naming that
/// installation, member and agent, and any of `notificationIds` there.
/// From a `happy.cloud.push.clear.v1` push, the stream's
/// `push.notification.cleared`, or a send from this phone.
public struct CloudPushClear: Equatable, Sendable {
    public static let kind = "happy.cloud.push.clear.v1"

    public var instanceId: String
    public var userId: String
    public var agentId: String
    public var notificationIds: Set<String>

    public init(instanceId: String, userId: String, agentId: String, notificationIds: Set<String> = []) {
        self.instanceId = instanceId; self.userId = userId; self.agentId = agentId; self.notificationIds = notificationIds
    }

    /// Whether `data` is a clear at all, readable or not. It is never
    /// shown, and a tap on it (there should be none) opens nothing.
    public static func owns(_ data: [AnyHashable: Any]) -> Bool {
        (data["kind"] as? String)?.hasPrefix("happy.cloud.push.clear.") == true
    }

    /// The clear push's `data`: `happy.cloud.push.v1`'s five fields under
    /// its own kind, read by the same rules. Its `notificationId` is the
    /// clear's own, never one to remove.
    public init?(_ data: [AnyHashable: Any]) {
        guard data["kind"] as? String == Self.kind else { return nil }
        var push = data
        push["kind"] = CloudPushNotification.kind
        guard let named = CloudPushNotification(push) else { return nil }
        self.init(instanceId: named.instanceId, userId: named.userId, agentId: named.agentId)
    }

    /// Whether the delivered notification that is `push` goes.
    public func removes(_ push: CloudPushNotification) -> Bool {
        push.instanceId == instanceId && push.userId == userId
            && (push.agentId == agentId || notificationIds.contains(push.notificationId))
    }

    /// The same for a mention's.
    public func removes(_ mention: CloudMentionNotification) -> Bool {
        mention.instanceId == instanceId && mention.userId == userId
            && (mention.agentId == agentId || mention.notificationId.map(notificationIds.contains) == true)
    }
}

/// The clears a connection's client hears, its stream's and its own
/// sends', passed to whoever listens (`AgentConnections`, which knows the
/// connection's installation and member).
public final class CloudPushClears: @unchecked Sendable {
    private let lock = NSLock()
    private var listener: (@Sendable (_ agentId: String, _ notificationIds: Set<String>) -> Void)?

    public init() {}

    func listen(_ listener: @escaping @Sendable (_ agentId: String, _ notificationIds: Set<String>) -> Void) {
        lock.withLock { self.listener = listener }
    }

    func cleared(agentId: String, notificationIds: Set<String> = []) {
        let listener = lock.withLock { self.listener }
        listener?(agentId, notificationIds)
    }

    /// `push.notification.cleared`'s payload: `{agentId, notificationIds}`.
    func heard(_ payload: JSONValue?) {
        guard let agentId = payload?["agentId"]?.stringValue, !agentId.isEmpty else { return }
        let ids = payload?["notificationIds"]?.arrayValue?.compactMap(\.stringValue) ?? []
        cleared(agentId: agentId, notificationIds: Set(ids))
    }
}
