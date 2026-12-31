#if canImport(UIKit)
import HappyCore
import HappyWire
import SafariServices
import UIKit

/// Opens a settings link (`happy://settings/<page>`) on `session`'s
/// connection, where `SettingsLinkPlace` says: the app's own page, or a
/// Happy Cloud server's web settings in Safari over the app. One that names
/// a setting (`?setting=<id>`) of General's scrolls Settings to its row and
/// flashes it, as home's search does; any other just opens the page. It
/// only navigates: nothing is changed, and no sign-in starts on its own.
@MainActor
enum SettingsLinks {
    /// Only a tap in content may leave the app for Settings. The coordinator's
    /// general link handler can also run on a remote navigation request.
    static func openNotificationsOnTap(_ text: String) -> Bool {
        guard text == "happy://settings/notifications" else { return false }
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
        return true
    }

    static func open(_ page: HappyLink.SettingsPage, options: HappyLink.ProviderOptions = .init(), setting: String? = nil, session: Session, from controller: UIViewController) {
        guard let place = SettingsLinkPlace.place(page, server: session.server, setting: setting), let context = session.context else { return }
        /// A page the app has, but not for this person or on this server:
        /// the web app's on Happy Cloud, which says so itself, else Settings.
        func unavailable() {
            if let url = HappyCloud.webSettings(server: session.server, page: page, setting: setting) {
                controller.present(SFSafariViewController(url: url), animated: true)
            } else {
                SettingsViewController.open(context: context, computer: session.accountID, from: controller)
            }
        }
        switch place {
        case .systemNotifications: return
        // On Notifications, which every cloud server has; elsewhere Settings shows that page's row.
        case .general where setting == "message-sound" && session.isCloud:
            let page = CloudPushSettingsViewController(session: session)
            page.reveal = "message-sound"
            controller.navigationController?.pushViewController(page, animated: true)
        case .general:
            SettingsViewController.open(context: context, computer: session.accountID, reveal: setting.flatMap { SettingsLinkPlace.settingRows[$0] }, from: controller)
        case .profile:
            controller.navigationController?.pushViewController(ProfileViewController(source: session.profile), animated: true)
        case .voice:
            controller.navigationController?.pushViewController(AgentVoiceViewController(), animated: true)
        case .servers:
            AccountAdding.connectToCloud(context: context, from: controller)
        case .computes:
            guard ComputeViewController.offered(session) else { return }
            controller.navigationController?.pushViewController(ComputeViewController(session: session), animated: true)
        case .secrets:
            CloudMetadataViewController.open(.secrets, session: session, from: controller)
        case .members:
            controller.navigationController?.pushViewController(MembersViewController(session: session), animated: true)
        case .teams:
            controller.navigationController?.pushViewController(TeamsViewController(session: session), animated: true)
        case .policies:
            controller.navigationController?.pushViewController(PoliciesViewController(session: session), animated: true)
        case .devices:
            controller.navigationController?.pushViewController(AccountDevicesViewController(session: session), animated: true)
        case .usage:
            TeamActivityViewController.openUsage(session: session, from: controller)
        case .plugins:
            guard session.home.allRows.contains(where: { $0.targetKind == "plugins" }) else { return unavailable() }
            controller.navigationController?.pushViewController(PluginsViewController(session: session), animated: true)
        case .systemMonitor:
            guard MonitorScreens.offered(session.home) else { return unavailable() }
            MonitorScreens.open(session: session, from: controller)
        case .administration:
            guard ServerSettingsViewController.offered(session, receiptsServed: session.home.serves("readReceipts")) else { return unavailable() }
            controller.navigationController?.pushViewController(ServerSettingsViewController(session: session), animated: true)
        case .billing:
            BillingViewController.open(session: session, from: controller)
        case .web(let url):
            // In Safari over the app, never the system's open: the app claims
            // its servers' addresses, so that would come straight back here.
            controller.present(SFSafariViewController(url: url), animated: true)
        case .providers(let page):
            ProvidersViewController.open(page, options: options, session: session, from: controller)
        }
    }

    /// A settings page's Share: its link, `happy://settings/<page>`, which
    /// names no server and opens the same page in whoever's app reads it.
    static func shareItem(_ page: HappyLink.SettingsPage, title: String, session: Session, from controller: UIViewController) -> UIBarButtonItem? {
        ShareActions.barItem(ShareSubject(.settings(page), title: title), session: session, from: controller, identifier: "settings-share")
    }
}
#endif
