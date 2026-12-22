#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Copy Link: what's on screen as a link that opens from a browser. On a
/// Happy Cloud server it is the server's web app address
/// (`https://<name>.happybases.com/…`, `CloudWebLink`); on a Happy Agent
/// installation its link.happy.page share link, which carries the
/// instance link (`happy://<instanceId>/…`) so it keeps naming this
/// installation outside Happy. Named by what it copies ("Copy link to
/// task"), as desktop's are. Not offered on an installation whose daemon
/// reports no `instanceId`.
@MainActor
enum CopyLinkItem {
    /// The link for `target` in `session`, a share link saying what an
    /// agent is; nil on an installation without an instance ID.
    static func link(_ target: HappyLink.Target, as role: HappyShareLink.Role? = nil, in session: Session) -> String? {
        // A settings page is the reader's own app's: its link names no server.
        if case .settings = target { return HappyLink(target).url }
        if let name = HappyCloud.serverName(session.server) { return CloudWebLink.format(HappyLink(target), server: name) }
        guard let instanceId = session.instanceId, let url = HappyLink(target, instanceId: instanceId).url else { return nil }
        return HappyShareLink.format(url, as: role)
    }

    /// "Copy link to bot", "Copy link to artifact".
    static func title(_ target: HappyLink.Target, as role: HappyShareLink.Role?) -> String {
        guard case .reference(let reference) = target else { return Strings.InstanceLinks.copyLink }
        if reference.kind == .agent, let role { return Strings.InstanceLinks.copyLink(to: role.rawValue) }
        return reference.kind == .artifact ? Strings.InstanceLinks.copyLink(to: "artifact") : Strings.InstanceLinks.copyLink
    }

    static func copy(_ link: String) {
        UIPasteboard.general.string = link
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        UIAccessibility.post(notification: .announcement, argument: Strings.InstanceLinks.copied)
    }

    /// The bar's button.
    static func make(_ target: HappyLink.Target, as role: HappyShareLink.Role? = nil, in session: Session, identifier: String) -> UIBarButtonItem? {
        guard let link = link(target, as: role, in: session) else { return nil }
        let item = UIBarButtonItem(image: .icon(.ionicons("link-outline"), size: 22), primaryAction: UIAction { _ in copy(link) })
        item.accessibilityLabel = title(target, as: role)
        item.accessibilityIdentifier = identifier
        return item
    }

    /// A menu's item.
    static func action(_ target: HappyLink.Target, as role: HappyShareLink.Role? = nil, in session: Session, identifier: String) -> UIAction? {
        guard let link = link(target, as: role, in: session) else { return nil }
        return UIAction(title: title(target, as: role), image: Glyphs.image("link-outline", size: 20), identifier: .init(identifier)) { _ in copy(link) }
    }

    /// A held message's Copy link: its share link, which carries the
    /// contract's `happy://<instanceId>/agents/<id>/messages/<id>` or
    /// `…/channels/<id>/messages/<id>` (sidebar-folders-mentions-presence
    /// 9), so every client opens it in its conversation on this server.
    /// Without an instance ID, the `happy://` form, which opens here.
    static func message(_ message: HappyLink.Message, in session: Session) -> MenuItem? {
        guard let link = link(.message(message), in: session) ?? HappyLink(.message(message)).url else { return nil }
        return MenuItem(title: Strings.InstanceLinks.copyMessageLink, icon: "link-outline") { copy(link) }
    }
}
#endif
