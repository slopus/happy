#if canImport(UIKit)
import HappyCore
import UIKit

extension CloudDirectory.Entry {
    var label: String {
        if let username = me.username, !username.isEmpty { return "@" + username }
        if let email = me.email, !email.isEmpty { return email }
        if let name = me.name, !name.isEmpty { return name }
        let title = hasKey || me.anonymous == true ? Strings.CloudDirectory.anonymousAccount : HappyCloud.name
        return "\(title) · \(id.prefix(6))"
    }
}

/// Choosing an account is outside CloudFlow. Its sign-out effect means
/// leaving a picker. Only the destructive actions below end a saved grant.
@MainActor
enum CloudAccountMenu {
    static func item(context: AppContext, from controller: UIViewController) -> UIBarButtonItem? {
        guard context.account.cloudDirectory?.entries.isEmpty == false else { return nil }
        let item = UIBarButtonItem(image: UIImage(systemName: "person.2"))
        item.accessibilityLabel = Strings.CloudDirectory.accounts
        item.accessibilityIdentifier = "cloud-accounts"
        item.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak controller] completion in
            MainActor.assumeIsolated {
                guard let controller else { return completion([]) }
                completion(items(context: context, from: controller))
            }
        }])
        return item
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
            var actions: [UIMenuElement] = [choose]
            if entry.session != nil || !entry.hasKey || connections.accounts.contains(where: { connections.membership(for: $0.id)?.accountID == entry.id }) {
                actions.append(removal(entry, includingKey: false, context: context, from: controller))
            }
            if entry.hasKey { actions.append(removal(entry, includingKey: true, context: context, from: controller)) }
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
            } else if let entry, entry.hasKey {
                welcome.signInAnonymously(existing: entry)
            }
            return
        }
        if let entry, entry.session == nil, entry.hasKey, let directory = context.account.cloudDirectory {
            Task {
                do {
                    let signedIn = try await directory.anonymous(existing: entry)
                    guard controller.viewIfLoaded?.window != nil else { await signedIn.signOut(); return }
                    _ = try await directory.keep(signedIn) { controller.viewIfLoaded?.window != nil }
                    show(signedIn, context: context, from: controller)
                } catch { showFailure(error, from: controller) }
            }
        } else {
            show(session, context: context, from: controller)
        }
    }

    private static func show(_ session: CloudAccount?, context: AppContext, from controller: UIViewController) {
        CloudScreens.account = session
        if controller is CloudFlowScreen {
            CloudScreens.driver(for: context).begin(inPlaceOf: controller)
        } else {
            AccountAdding.connectToCloud(context: context, from: controller, selected: true)
        }
    }

    private static func removal(_ entry: CloudDirectory.Entry, includingKey: Bool, context: AppContext, from controller: UIViewController) -> UIAction {
        let title = includingKey ? Strings.CloudDirectory.removeKey : Strings.CloudDirectory.signOut
        let action = UIAction(title: title, image: UIImage(systemName: includingKey ? "trash" : "rectangle.portrait.and.arrow.right"),
                              attributes: .destructive) { [weak controller] _ in
            guard let controller else { return }
            let message = includingKey ? Strings.CloudDirectory.removeKeyWarning : Strings.CloudDirectory.signOutWarning
            let confirm = UIAlertController(title: entry.label, message: message, preferredStyle: .alert)
            confirm.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
            confirm.addAction(UIAlertAction(title: title, style: .destructive) { _ in
                Task {
                    do {
                        let current = entry.session != nil && CloudScreens.account === entry.session
                        try await context.account.signOutCloud(entry, includingKey: includingKey)
                        if current, CloudScreens.account === entry.session {
                            CloudScreens.account = nil
                            if controller is CloudFlowScreen, CloudScreens.isShown(controller) {
                                CloudScreens.driver(for: context).begin(inPlaceOf: controller)
                            }
                        }
                    } catch { showFailure(error, from: controller) }
                }
            })
            controller.present(confirm, animated: true)
        }
        action.accessibilityIdentifier = includingKey ? "cloud-account-remove-key" : "cloud-account-sign-out"
        return action
    }

    private static func showFailure(_ error: any Error, from controller: UIViewController) {
        let alert = UIAlertController(title: Strings.CloudConnect.failedTitle, message: Strings.HappyCloud.failure(error), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        controller.present(alert, animated: true)
    }
}
#endif
