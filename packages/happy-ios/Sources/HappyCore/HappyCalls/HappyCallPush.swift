import Foundation
import HappyWire

/// A Happy Calls VoIP push (`happy.cloud.calls.v1`, PushKit), as a Happy
/// Cloud server sends it through the relay: its data under `body`, every
/// value a string. A ring names the call, its channel, the server and
/// member it rings for, and who calls; an `ended` says to stop ringing.
/// Until the server sends `event`, its ordinary "is calling" notice carries
/// the same fields without it, read as a ring.
public enum HappyCallPush: Equatable, Sendable {
    public static let kind = "happy.cloud.calls.v1"

    case ring(Ring)
    case ended(Ended)

    public struct Ring: Equatable, Sendable {
        public var callId: String
        public var target: NotificationRouting.MessagingTarget
        public var callerName: String?
        /// When ringing stops, epoch milliseconds; nil when the push didn't say.
        public var expiresAt: Double?
        public var notificationId: String?
    }

    public struct Ended: Equatable, Sendable {
        public enum Reason: String, Sendable, Equatable { case answered, declined, missed }

        public var callId: String
        public var target: NotificationRouting.MessagingTarget
        /// Nil for a reason this build doesn't know.
        public var reason: Reason?
    }

    /// The call a push names, whatever else it holds: what CallKit is told
    /// of even when the rest can't be read.
    public static func callId(in payload: [AnyHashable: Any]) -> String? {
        guard let data = envelope(payload), let callId = data["callId"] as? String, CloudPushNotification.isPathID(callId) else { return nil }
        return callId
    }

    /// Nil for anything that isn't a calls push of this version, or names
    /// its ids in shapes the server never makes.
    public init?(_ payload: [AnyHashable: Any]) {
        guard let data = Self.envelope(payload), data["kind"] as? String == Self.kind,
              let callId = data["callId"] as? String, CloudPushNotification.isPathID(callId),
              let channelId = data["channelId"] as? String, CloudPushNotification.isPathID(channelId),
              let instanceId = data["instanceId"] as? String, HappyLink.isInstanceID(instanceId),
              let userId = data["userId"] as? String, CloudPushNotification.isOpaque(userId), userId != CloudPushNotification.standalone
        else { return nil }
        let target = NotificationRouting.MessagingTarget(instanceId: instanceId, userId: userId, channelId: channelId)
        switch data["event"] as? String {
        case "ended":
            self = .ended(Ended(callId: callId, target: target, reason: (data["reason"] as? String).flatMap(Ended.Reason.init(rawValue:))))
        case "ring", nil:
            let caller = (data["callerName"] as? String).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            self = .ring(Ring(callId: callId, target: target,
                              callerName: caller.flatMap { $0.isEmpty ? nil : String($0.prefix(200)) },
                              expiresAt: (data["expiresAt"] as? String).flatMap(Double.init),
                              notificationId: (data["notificationId"] as? String).flatMap { CloudPushNotification.isOpaque($0) ? $0 : nil }))
        default:
            return nil
        }
    }

    public var callId: String {
        switch self {
        case .ring(let ring): ring.callId
        case .ended(let ended): ended.callId
        }
    }

    /// The relay's data sits under `body`, as a dictionary or its JSON; a
    /// payload that is the data itself is read as it is.
    private static func envelope(_ payload: [AnyHashable: Any]) -> [AnyHashable: Any]? {
        if payload["kind"] != nil { return payload }
        return NotificationRouting.normalized(payload["body"])
    }
}
