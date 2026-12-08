import Foundation

/// A server's push that opens a link (`happy.cloud.link.v1`): its `data` is
/// exactly `kind`, `notificationId` and `url`, all strings; the title and
/// body are the notification's own and never read here. Only a Happy Cloud
/// server link opens (`CloudLink.server`: `https://<web>/servers/<name>`,
/// `happy://cloud/servers/<name>`); any other URL, or any other shape,
/// opens nothing. Kept beside `happy.cloud.push.v1`, which is unchanged.
public struct CloudLinkNotification: Equatable, Sendable {
    public static let kind = "happy.cloud.link.v1"

    public var notificationId: String
    public var url: URL
    /// What `url` opens.
    public var link: CloudLink

    /// Whether `data` is a link push at all, readable or not: any
    /// `happy.cloud.link.*` version. Such a payload is never read for a
    /// session or an agent.
    public static func owns(_ data: [AnyHashable: Any]) -> Bool {
        (data["kind"] as? String)?.hasPrefix("happy.cloud.link.") == true
    }

    public init?(_ data: [AnyHashable: Any]) {
        guard data.count == 3, data["kind"] as? String == Self.kind,
              let notificationId = data["notificationId"] as? String, !notificationId.isEmpty, notificationId.utf16.count <= 256,
              let text = data["url"] as? String, text.utf8.count <= 2048, let url = URL(string: text),
              let link = CloudLink(url: url), case .server = link else { return nil }
        self.notificationId = notificationId; self.url = url; self.link = link
    }
}
