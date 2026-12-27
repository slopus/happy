import Foundation
import HappyWire

/// A server's push that someone shared something with the person
/// (`happy.cloud.share.v1`): the installation it came from, the member it
/// was sent to, and the item a tap opens. The title and body (the sharer's
/// message, which may be empty) are the notification's own and never read
/// here. The fields read are checked as `happy.cloud.mention.v1`'s are; any
/// other is ignored.
public struct CloudShareNotification: Equatable, Sendable {
    public static let kind = "happy.cloud.share.v1"

    public enum Target: Equatable, Sendable {
        case space(String)
        /// An automaton, which opens as its conversation.
        case automaton(String, agentId: String)
        case folder(String)
        /// A kind of item this app doesn't know: its connection's home.
        case home
    }

    public var instanceId: String
    public var userId: String
    public var target: Target

    public init(instanceId: String, userId: String, target: Target) {
        self.instanceId = instanceId; self.userId = userId; self.target = target
    }

    /// Whether `data` is a share push at all, readable or not: any
    /// `happy.cloud.share.*` version, whatever else it carries.
    public static func owns(_ data: [AnyHashable: Any]) -> Bool {
        (data["kind"] as? String)?.hasPrefix("happy.cloud.share.") == true
    }

    public init?(_ data: [AnyHashable: Any]) {
        guard data["kind"] as? String == Self.kind,
              let instanceId = data["instanceId"] as? String, HappyLink.isInstanceID(instanceId),
              let userId = data["userId"] as? String, CloudPushNotification.isOpaque(userId),
              let item = data["item"] as? String, let target = Self.target(item, agentId: data["agentId"]) else { return nil }
        self.init(instanceId: instanceId, userId: userId, target: target)
    }

    /// `<kind>:<id>`; nil for anything else, for a known kind whose ID could
    /// not be one, and for an automaton without its conversation.
    private static func target(_ item: String, agentId: Any?) -> Target? {
        guard CloudPushNotification.isOpaque(item), let colon = item.firstIndex(of: ":"), colon != item.startIndex,
              item.index(after: colon) != item.endIndex else { return nil }
        switch Shares.Item(item) {
        case .space(let id):
            return HappyLink.isInstanceID(id) ? .space(id) : nil
        case .automaton(let id):
            guard CloudPushNotification.isPathID(id), let agentId = agentId as? String, CloudPushNotification.isPathID(agentId) else { return nil }
            return .automaton(id, agentId: agentId)
        case .folder(let id):
            return CloudPushNotification.isPathID(id) ? .folder(id) : nil
        case nil:
            return .home
        }
    }

    /// The connection a tap opens on, by `happy.cloud.push.v1`'s rules
    /// (`CloudPushNotification.connection`): never another login.
    public func connection(in connections: [AgentConnection], member: (String) -> String?, open: String?) -> String? {
        CloudPushNotification.connection(instanceId: instanceId, userId: userId, in: connections, member: member, open: open)
    }
}
