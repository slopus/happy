#if canImport(UIKit)
import HappyCore
import HappyWire
import SafariServices
import UIKit

/// Opens a settings link (`happy://settings/<page>`) on `session`'s
/// connection, where `SettingsLinkPlace` says: the app's own page, or a
/// Happy Cloud server's web settings in Safari over the app. One that names
/// a setting (`?setting=<id>`) scrolls the page to its row and flashes it,
/// as home's search does; one the page doesn't have just opens the page. It
/// only navigates: nothing is changed, and no sign-in starts on its own.
@MainActor
enum SettingsLinks {
    static func open(_ page: HappyLink.SettingsPage, options: HappyLink.ProviderOptions = .init(), setting: String? = nil, session: Session, from controller: UIViewController) {
        guard let place = SettingsLinkPlace.place(page, server: session.server, setting: setting), let context = session.context else { return }
        let row = setting.flatMap { SettingsLinkRow.row($0, on: page) }
        func push(_ shown: UIViewController) {
            (shown as? SettingsPageViewController)?.reveal = row
            controller.navigationController?.pushViewController(shown, animated: true)
        }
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
        case .general:
            SettingsViewController.open(context: context, computer: session.accountID, reveal: row, from: controller)
        case .profile:
            push(ProfileViewController(source: session.profile))
        case .voice:
            push(AgentVoiceViewController())
        case .servers:
            AccountAdding.connectToCloud(context: context, from: controller)
        case .computes:
            guard ComputeViewController.offered(session) else { return }
            push(ComputeViewController(session: session))
        case .secrets:
            CloudMetadataViewController.open(.secrets, session: session, from: controller)
        case .members:
            push(MembersViewController(session: session))
        case .teams:
            push(TeamsViewController(session: session))
        case .policies:
            push(PoliciesViewController(session: session))
        case .devices:
            push(AccountDevicesViewController(session: session))
        case .usage:
            TeamActivityViewController.openUsage(session: session, from: controller)
        case .plugins:
            guard session.home.allRows.contains(where: { $0.targetKind == "plugins" }) else { return unavailable() }
            push(PluginsViewController(session: session))
        case .administration:
            guard ServerSettingsViewController.offered(session, receiptsServed: session.home.serves("readReceipts")) else { return unavailable() }
            push(ServerSettingsViewController(session: session))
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
