#if canImport(UIKit)
import HappyCore
import UIKit

extension CloudDirectory.Entry {
    var label: String {
        if let username = me.username, !username.isEmpty { return "@" + username }
        if let email = me.email, !email.isEmpty { return email }
        if let name = me.name, !name.isEmpty { return name }
        return "\(HappyCloud.name) · \(me.id.suffix(8))"
    }

    /// The email behind a handle; nil when the label is already it.
    var detail: String? {
        guard let email = me.email, !email.isEmpty, email != label else { return nil }
        return email
    }

    /// This account, in a menu that asks which.
    @MainActor func choice(_ chosen: @escaping () -> Void) -> UIAction {
        UIAction(title: label, subtitle: detail, image: UIImage(systemName: "person.circle")) { _ in chosen() }
    }
}

extension AccountController {
    /// Whether a Happy account is saved here, its session live or not.
    var isSignedInToCloud: Bool { cloudDirectory?.entries.isEmpty == false }
}

/// Choosing an account is outside CloudFlow. Its sign-out effect means
/// leaving a picker. Only the destructive actions below end a saved grant.
@MainActor
enum CloudAccountMenu {
    static func item(context: AppContext, from controller: UIViewController) -> UIBarButtonItem? {
        guard context.account.isSignedInToCloud else { return nil }
        let item = UIBarButtonItem(image: UIImage(systemName: "person.2"))
        item.accessibilityLabel = Strings.CloudDirectory.accounts
        item.accessibilityIdentifier = "cloud-accounts"
        item.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak controller] completion in
            MainActor.assumeIsolated {
                guard let controller else { return completion([]) }
                completion(items(context: context, from: controller) + feedback(from: controller))
            }
        }])
        return item
    }

    /// The waitlist has no ⋯, where the other steps offer feedback.
    static func feedback(from controller: UIViewController) -> [UIMenuElement] {
        controller is CloudWaitlistViewController ? [UIMenu(options: .displayInline, children: [FeedbackScreens.menuAction(from: controller)])] : []
    }

    static func items(context: AppContext, from controller: UIViewController) -> [UIMenuElement] {
        guard let directory = context.account.cloudDirectory else { return [] }
        let connections = context.account.agentConnections
        let selected = controller is CloudFlowScreen ? directory.entry(for: CloudScreens.account)?.id
            : connections.activeID.flatMap { connections.membership(for: $0)?.accountID }
        var result: [UIMenuElement] = directory.entries.map { entry in
            let title = entry.session == nil ? Strings.ServerSignIn.needsSignIn : Strings.CloudConnect.serversTitle
            let choose = UIAction(title: title, image: UIImage(systemName: entry.session == nil ? "person.badge.key" : "server.rack")) { [weak controller] _ in
                guard let controller else { return }
                present(entry, context: context, from: controller)
            }
            choose.accessibilityIdentifier = "cloud-account-servers"
            let actions = [choose, removal(entry, context: context, from: controller)]
            let menu = UIMenu(title: entry.label, image: UIImage(systemName: selected == entry.id ? "checkmark.circle.fill" : "person.circle"), children: actions)
            menu.subtitle = entry.session == nil ? Strings.ServerSignIn.needsSignIn : nil
            return menu
        }
        let add = UIAction(title: Strings.CloudDirectory.addAccount, image: UIImage(systemName: "person.crop.circle.badge.plus")) { [weak controller] _ in
            guard let controller else { return }
            present(nil, context: context, from: controller)
        }
        add.accessibilityIdentifier = "cloud-account-add"
        result.append(add)
        return result
    }

    private static func present(_ entry: CloudDirectory.Entry?, context: AppContext, from controller: UIViewController) {
        let session = entry?.session
        if let welcome = controller as? CloudWelcomeViewController {
            guard welcome.signingIn == nil else { return }
            if let session {
                Task { await CloudScreens.signedIn(session, method: nil, context: context, from: controller) }
            }
            return
        }
        show(session, context: context, from: controller)
    }

    private static func show(_ session: CloudAccount?, context: AppContext, from controller: UIViewController) {
        CloudScreens.account = session
        if session == nil { return AccountAdding.signIn(context: context, from: controller) }
        guard controller is CloudFlowScreen else { return AccountAdding.servers(context: context, from: controller) }
        Task { await Landing.open(from: controller, context: context) }
    }

    static func removal(_ entry: CloudDirectory.Entry, context: AppContext, from controller: UIViewController) -> UIAction {
        let title = Strings.CloudDirectory.signOut
        let action = UIAction(title: title, image: UIImage(systemName: "rectangle.portrait.and.arrow.right"),
                              attributes: .destructive) { [weak controller] _ in
            guard let controller else { return }
            let message = Strings.CloudDirectory.signOutWarning
            let confirm = UIAlertController(title: entry.label, message: message, preferredStyle: .alert)
            confirm.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
            confirm.addAction(UIAlertAction(title: title, style: .destructive) { _ in
                Task {
                    do {
                        let current = entry.session != nil && CloudScreens.account === entry.session
                        try await context.account.signOutCloud(entry)
                        if current, CloudScreens.account === entry.session {
                            CloudScreens.account = nil
                            if controller is CloudFlowScreen, CloudScreens.isShown(controller) {
                                await Landing.open(from: controller, context: context)
                            }
                        }
                    } catch { showFailure(error, from: controller) }
                }
            })
            controller.present(confirm, animated: true)
        }
        action.accessibilityIdentifier = "cloud-account-sign-out"
        return action
    }

    private static func showFailure(_ error: any Error, from controller: UIViewController) {
        let alert = UIAlertController(title: Strings.CloudConnect.failedTitle, message: Strings.HappyCloud.failure(error), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        controller.present(alert, animated: true)
    }
}
#endif
