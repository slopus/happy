import Foundation
import HappyWire

/// Which session a tapped notification opens, ported from happy-app's
/// `utils/notificationRouting.ts` and the response handler in
/// `app/_layout.tsx`. Inputs are the Foundation values a notification's
/// `userInfo` holds, so this runs on Linux.
public enum NotificationRouting {
    public struct MessagingTarget: Equatable, Sendable {
        public let instanceId: String
        public let userId: String
        public let channelId: String

        /// Only a signed-in Happy Cloud account can own a channel. Never
        /// substitute another login on the server or a pairing.
        public func connection(in accounts: [AgentConnection], userId: (String) -> String?, open: String?) -> String? {
            let matches = accounts.filter {
                !$0.revoked && $0.waitlisted != true && HappyCloud.isCloud($0.server) && $0.instanceId == instanceId && userId($0.id) == self.userId
            }
            return (matches.first { $0.id == open } ?? matches.first)?.id
        }
    }

    private static func ownsMessaging(_ data: [AnyHashable: Any]) -> Bool {
        (data["kind"] as? String)?.hasPrefix("happy.cloud.messaging.") == true
            || (data["kind"] as? String)?.hasPrefix("happy.cloud.calls.") == true
            || ["instanceId", "userId", "channelId"].allSatisfy { data[$0] != nil }
    }

    /// APNs relay data is under `body`. Native data may instead sit beside
    /// `aps`. Read one complete envelope, never mix fields between the two.
    public static func messagingTarget(userInfo: [AnyHashable: Any]) -> MessagingTarget? {
        let data = ownsMessaging(userInfo) ? userInfo : normalized(userInfo["body"])
        // A call's "is calling" notice opens its channel, where the call is joined.
        guard let data, ["happy.cloud.messaging.v1", HappyCallPush.kind].contains(data["kind"] as? String),
              let instanceId = data["instanceId"] as? String, HappyLink.isInstanceID(instanceId),
              let userId = data["userId"] as? String, CloudPushNotification.isOpaque(userId), userId != CloudPushNotification.standalone,
              let channelId = data["channelId"] as? String, CloudPushNotification.isPathID(channelId) else { return nil }
        return MessagingTarget(instanceId: instanceId, userId: userId, channelId: channelId)
    }

    public static func tap(userInfo: [AnyHashable: Any], isRemote: Bool) -> NotificationTap {
        if CloudMentionNotification.owns(userInfo) {
            return mention(userInfo)
        }
        if CloudShareNotification.owns(userInfo) {
            return share(userInfo)
        }
        if ownsMessaging(userInfo) {
            return messagingTarget(userInfo: userInfo).map(NotificationTap.channel) ?? .nothing
        }
        return link(userInfo: userInfo) ?? tap(fromData: data(userInfo: userInfo, isRemote: isRemote))
    }

    /// What a tap on a mention push opens: its message, or nothing when
    /// this app can't read it.
    private static func mention(_ data: [AnyHashable: Any]) -> NotificationTap {
        CloudMentionNotification(data).map(NotificationTap.mention) ?? .nothing
    }

    /// What a tap on a share push opens: the item, or nothing when this app
    /// can't read it.
    private static func share(_ data: [AnyHashable: Any]) -> NotificationTap {
        CloudShareNotification(data).map(NotificationTap.share) ?? .nothing
    }

    /// A link push (`happy.cloud.link.v1`) whose `data` sits beside `aps`,
    /// as native Cloud pushes' may; nil when the top level isn't one, so
    /// Expo's `body` is read (`tap(fromData:)`). Unreadable opens nothing.
    public static func link(userInfo: [AnyHashable: Any]) -> NotificationTap? {
        guard CloudLinkNotification.owns(userInfo) else { return nil }
        var data = userInfo
        data["aps"] = nil
        return CloudLinkNotification(data).map { .link($0.url) } ?? .nothing
    }

    /// expo-notifications' `content.data` (`NotificationRecords.swift`
    /// `serializedNotificationData`): a remote notification's payload sits
    /// under `body`; a local one's is the whole `userInfo`.
    public static func data(userInfo: [AnyHashable: Any], isRemote: Bool) -> Any? {
        isRemote ? userInfo["body"] as? [String: Any] : userInfo
    }

    /// `getSessionRouteFromNotificationData`: `/session/<encoded id>`, from
    /// `url` when it names a session, otherwise from `sessionId`. A string
    /// payload is parsed as JSON first.
    public static func sessionRoute(fromData data: Any?) -> String? {
        guard let object = normalized(data) else { return nil }
        if let url = object["url"] as? String, let route = sessionRoute(fromURL: url) {
            return route
        }
        guard let sessionId = object["sessionId"] as? String else { return nil }
        let trimmed = trim(sessionId)
        guard !trimmed.isEmpty else { return nil }
        return "/session/" + encodeURIComponent(trimmed)
    }

    /// The id `_layout.tsx` navigates to: the route without `/session/`,
    /// decoded (left as is when it doesn't decode).
    public static func sessionId(fromData data: Any?) -> String? {
        guard let route = sessionRoute(fromData: data) else { return nil }
        let encoded = String(route.dropFirst("/session/".count))
        return decodeURIComponent(encoded) ?? encoded
    }

    /// What a tap on a notification carrying `data` opens. A cloud push
    /// opens its agent, or nothing when this app can't read it; anything
    /// else is read for a session.
    public static func tap(fromData data: Any?) -> NotificationTap {
        if let object = normalized(data), CloudMentionNotification.owns(object) {
            return mention(object)
        }
        if let object = normalized(data), CloudShareNotification.owns(object) {
            return share(object)
        }
        if let object = normalized(data), ownsMessaging(object) {
            return messagingTarget(userInfo: object).map(NotificationTap.channel) ?? .nothing
        }
        if let object = normalized(data), CloudLinkNotification.owns(object) {
            return CloudLinkNotification(object).map { .link($0.url) } ?? .nothing
        }
        if let object = normalized(data), CloudPushNotification.owns(object) {
            return CloudPushNotification(object).map(NotificationTap.agent) ?? .nothing
        }
        return sessionId(fromData: data).map(NotificationTap.session) ?? .nothing
    }

    /// The server's push a delivered notification is, when it is one this
    /// app can read: what a clear compares (`CloudPushClear.removes`).
    public static func cloudPush(fromData data: Any?) -> CloudPushNotification? {
        normalized(data).flatMap(CloudPushNotification.init)
    }

    /// Whether `clear` takes a delivered notification away: an agent's push
    /// or a mention (its `data` under `body` or beside `aps`) of the chat
    /// it names.
    public static func removes(_ clear: CloudPushClear, userInfo: [AnyHashable: Any], isRemote: Bool) -> Bool {
        let data = data(userInfo: userInfo, isRemote: isRemote)
        if let mention = CloudMentionNotification.owns(userInfo) ? CloudMentionNotification(userInfo) : normalized(data).flatMap(CloudMentionNotification.init) {
            return clear.removes(mention)
        }
        return cloudPush(fromData: data).map(clear.removes) ?? false
    }

    /// The clear `data` carries, when it is one this app can read.
    public static func clear(fromData data: Any?) -> CloudPushClear? {
        normalized(data).flatMap(CloudPushClear.init)
    }

    /// Whether `data` is a clear, readable or not: never shown.
    public static func isClear(_ data: Any?) -> Bool {
        normalized(data).map(CloudPushClear.owns) ?? false
    }

    /// `normalizeNotificationData` plus the object check: only a dictionary
    /// (after `JSON.parse` for a string) can name a session.
    static func normalized(_ data: Any?) -> [AnyHashable: Any]? {
        var value = data
        if let string = value as? String {
            // JSON.parse, or the string itself when it isn't JSON.
            value = (try? JSONSerialization.jsonObject(with: Data(string.utf8), options: .fragmentsAllowed)) ?? string
        }
        if let object = value as? [String: Any] { return object }
        return value as? [AnyHashable: Any]
    }

    private static let sessionPattern = try! NSRegularExpression(pattern: "(?:^|/)session/([^/?#]+)")

    /// `getSessionRouteFromUrl`.
    private static func sessionRoute(fromURL url: String) -> String? {
        let trimmedURL = trim(url)
        guard !trimmedURL.isEmpty else { return nil }
        let range = NSRange(trimmedURL.startIndex..., in: trimmedURL)
        guard let match = sessionPattern.firstMatch(in: trimmedURL, range: range),
              let idRange = Range(match.range(at: 1), in: trimmedURL) else { return nil }
        let encoded = String(trimmedURL[idRange])
        let sessionId = trim(decodeURIComponent(encoded) ?? encoded)
        guard !sessionId.isEmpty else { return nil }
        return "/session/" + encodeURIComponent(sessionId)
    }

    private static func trim(_ string: String) -> String {
        string.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// JS `encodeURIComponent`: everything but `A–Z a–z 0–9 - _ . ! ~ * ' ( )`.
    private static let uriComponentAllowed = CharacterSet(charactersIn:
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")

    static func encodeURIComponent(_ string: String) -> String {
        string.addingPercentEncoding(withAllowedCharacters: uriComponentAllowed) ?? string
    }

    /// JS `decodeURIComponent`; nil where it would throw (a malformed escape
    /// or bytes that aren't UTF-8).
    static func decodeURIComponent(_ string: String) -> String? {
        string.removingPercentEncoding
    }
}

/// `handleNotificationResponse`'s gate: each delivered notification is
/// handled once (the launch response and the listener can both deliver its
/// response), and only the default action, a plain tap, opens anything.
///
/// A notification is its request identifier and the time it was delivered.
/// The identifier alone names too much: a push sent with a collapse id is
/// delivered under that id every time, so the notification that replaces a
/// tapped one has its identifier and a later delivery time. Both copies of
/// one response carry the same notification, and so the same time.
public struct NotificationResponseFilter: Sendable {
    private struct Delivery: Hashable {
        var identifier: String
        var delivered: Date
    }

    private var handled: Set<Delivery> = []

    public init() {}

    /// Whether to route this response. `delivered` is when the system
    /// delivered its notification (`UNNotification.date`). The notification
    /// is remembered before the action is checked, as happy-app does, so a
    /// dismissal also counts as handled.
    public mutating func shouldRoute(requestIdentifier: String, delivered: Date, isDefaultAction: Bool) -> Bool {
        handled.insert(Delivery(identifier: requestIdentifier, delivered: delivered)).inserted && isDefaultAction
    }
}

/// `Notifications.setNotificationHandler` in `app/_layout.tsx`: in the
/// foreground a push only sets the badge and goes in the list; otherwise it
/// shows in full. Its `shouldShowAlert` is the deprecated union of banner
/// and list, so it isn't a separate flag here.
public struct NotificationPresentation: Equatable, Sendable {
    public var banner: Bool
    public var list: Bool
    public var sound: Bool
    public var badge: Bool

    public init(banner: Bool, list: Bool, sound: Bool, badge: Bool) {
        self.banner = banner
        self.list = list
        self.sound = sound
        self.badge = badge
    }

    /// `isForeground = AppState.currentState === 'active'`, so an inactive
    /// app (Control Center pulled down, a system alert up) shows it in full.
    public static func forApp(active: Bool) -> NotificationPresentation {
        NotificationPresentation(banner: !active, list: true, sound: !active, badge: true)
    }
}
