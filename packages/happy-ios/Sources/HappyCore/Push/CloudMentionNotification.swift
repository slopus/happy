import Foundation
import HappyWire

/// A server's push that someone mentioned the person in a conversation
/// (`happy.cloud.mention.v1`): the installation it came from, the member it
/// was sent to, the agent whose conversation it is, and the message a tap
/// opens it at. The title and body are the notification's own and never
/// read here. The fields read are checked as `happy.cloud.push.v1`'s are;
/// any other (`taskId` today, whatever a later server adds) is ignored.
public struct CloudMentionNotification: Equatable, Sendable {
    public static let kind = "happy.cloud.mention.v1"

    public var instanceId: String
    public var userId: String
    public var agentId: String
    public var messageId: String
    /// The relay's, which only names the notification to a clear: nil when
    /// it sent none, or one of the wrong shape.
    public var notificationId: String?

    public init(instanceId: String, userId: String, agentId: String, messageId: String, notificationId: String? = nil) {
        self.instanceId = instanceId; self.userId = userId; self.agentId = agentId; self.messageId = messageId; self.notificationId = notificationId
    }

    /// Whether `data` is a mention push at all, readable or not: any
    /// `happy.cloud.mention.*` version, whatever else it carries. It is
    /// never read for a session, a channel or another kind of push.
    public static func owns(_ data: [AnyHashable: Any]) -> Bool {
        (data["kind"] as? String)?.hasPrefix("happy.cloud.mention.") == true
    }

    public init?(_ data: [AnyHashable: Any]) {
        guard data["kind"] as? String == Self.kind,
              let instanceId = data["instanceId"] as? String, HappyLink.isInstanceID(instanceId),
              let userId = data["userId"] as? String, CloudPushNotification.isOpaque(userId),
              let agentId = data["agentId"] as? String, CloudPushNotification.isPathID(agentId),
              let messageId = data["messageId"] as? String, CloudPushNotification.isPathID(messageId) else { return nil }
        self.init(instanceId: instanceId, userId: userId, agentId: agentId, messageId: messageId,
                  notificationId: (data["notificationId"] as? String).flatMap { CloudPushNotification.isOpaque($0) ? $0 : nil })
    }

    /// The connection a tap opens on, by `happy.cloud.push.v1`'s rules
    /// (`CloudPushNotification.connection`): never another login.
    public func connection(in connections: [AgentConnection], member: (String) -> String?, open: String?) -> String? {
        CloudPushNotification.connection(instanceId: instanceId, userId: userId, in: connections, member: member, open: open)
    }
}
