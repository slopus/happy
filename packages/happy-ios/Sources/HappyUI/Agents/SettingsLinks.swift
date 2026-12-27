#if canImport(UIKit)
import HappyCore
import HappyWire
import SafariServices
import UIKit

/// Opens a settings link (`happy://settings/<page>`) on `session`'s
/// connection, where `SettingsLinkPlace` says: the app's own page, or a
/// Happy Cloud server's web settings in Safari over the app. It only
/// navigates: nothing is changed, and no sign-in starts on its own.
@MainActor
enum SettingsLinks {
    static func open(_ page: HappyLink.SettingsPage, options: HappyLink.ProviderOptions = .init(), session: Session, from controller: UIViewController) {
        guard let place = SettingsLinkPlace.place(page, server: session.server), let context = session.context else { return }
        switch place {
        case .general:
            SettingsViewController.open(context: context, computer: session.accountID, from: controller)
        case .profile:
            controller.navigationController?.pushViewController(ProfileViewController(source: session.profile), animated: true)
        case .voice:
            SettingsViewController.open(context: context, computer: session.accountID, reveal: SettingsIndex.agentVoice.id, from: controller)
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
