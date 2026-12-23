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

    /// `said`: "Link copied" shows a moment too (Share's Copy link, whose
    /// menu shows no link).
    static func copy(_ link: String, said: Bool = false) {
        UIPasteboard.general.string = link
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        if said { CopiedPill.show(Strings.InstanceLinks.copied) }
        else { UIAccessibility.post(notification: .announcement, argument: Strings.InstanceLinks.copied) }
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
/// A pill low on the key window saying what was just done, gone after a
/// moment; it takes no touches.
@MainActor
enum CopiedPill {
    private static weak var shown: UILabel?

    static func show(_ text: String) {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.filter { $0.activationState == .foregroundActive }.flatMap(\.windows)
        guard let window = windows.first(where: \.isKeyWindow) ?? windows.first(where: { !$0.isHidden }) else { return }
        shown?.removeFromSuperview()
        let pill = PaddedLabel()
        pill.text = text
        pill.font = .preferredFont(forTextStyle: .subheadline)
        pill.adjustsFontForContentSizeCategory = true
        pill.textColor = .systemBackground
        pill.backgroundColor = UIColor.label.withAlphaComponent(0.88)
        pill.layer.cornerCurve = .continuous
        pill.clipsToBounds = true
        pill.isUserInteractionEnabled = false
        pill.accessibilityIdentifier = "copied-pill"
        let size = pill.sizeThatFits(CGSize(width: window.bounds.width - 48, height: .greatestFiniteMagnitude))
        pill.frame = CGRect(x: (window.bounds.width - size.width) / 2, y: window.bounds.height - window.safeAreaInsets.bottom - size.height - 96,
                            width: size.width, height: size.height)
        pill.layer.cornerRadius = size.height / 2
        pill.alpha = 0
        window.addSubview(pill)
        shown = pill
        UIAccessibility.post(notification: .announcement, argument: text)
        UIView.animate(withDuration: 0.2) { pill.alpha = 1 }
        UIView.animate(withDuration: 0.3, delay: 2, options: []) { pill.alpha = 0 } completion: { _ in pill.removeFromSuperview() }
    }

    private final class PaddedLabel: UILabel {
        private let inset = UIEdgeInsets(top: 10, left: 18, bottom: 10, right: 18)
        override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: inset)) }
        override func sizeThatFits(_ size: CGSize) -> CGSize {
            let fit = super.sizeThatFits(CGSize(width: size.width - inset.left - inset.right, height: size.height))
            return CGSize(width: ceil(fit.width) + inset.left + inset.right, height: ceil(fit.height) + inset.top + inset.bottom)
        }
    }
}
#endif
