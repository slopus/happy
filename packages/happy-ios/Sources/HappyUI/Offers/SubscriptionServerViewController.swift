#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Which of the account's servers gets the subscription's monthly credits:
/// a small sheet of them, one picked, then Save. Choosing sends the months
/// already paid for at once, so a tap on a row only picks it. It asks by
/// itself once (`AppCoordinator`), and opens again from Support Happy.
@MainActor
final class SubscriptionServerViewController: SettingsPageViewController {
    private let link: SubscriptionLink
    private var choice: SubscriptionLink.Choice
    private(set) var picked: String?
    private(set) var saving = false
    private var observation: SubscriptionObservation?

    init(_ choice: SubscriptionLink.Choice, link: SubscriptionLink) {
        self.link = link
        self.choice = choice
        picked = choice.linked.subscription.needsServer ? nil : choice.linked.target?.id
        super.init(title: choice.linked.subscription.needsServer ? Strings.SubscriptionLink.choose : Strings.SubscriptionLink.change)
        observation = link.observe { [weak self] in self?.changed() }
    }

    static func present(_ choice: SubscriptionLink.Choice, link: SubscriptionLink, from controller: UIViewController) {
        link.prompted(choice)
        let navigation = UINavigationController(rootViewController: SubscriptionServerViewController(choice, link: link))
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        if let sheet = navigation.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        controller.present(navigation, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "subscription-server"
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        updateBar()
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.SubscriptionLink
        let needs = choice.linked.subscription.needsServer
        var rows = choice.linked.servers.enumerated().map { index, server in
            var row = SettingsRow(id: "subscription-server-\(index)", title: server.name, accessory: .none, wrapsText: true)
            if picked == server.id {
                row.valueView = DirectoryPageViewController.checkmark()
                row.spoken = Strings.Teams.choice(server.name, picked: true)
            }
            if !saving {
                row.action = { [weak self] in
                    self?.picked = server.id
                    self?.updateBar()
                }
            }
            return row
        }
        guard !rows.isEmpty else { return [] }
        rows[0].header = Text.title
        // The first choice also gets the months that waited; a later one only those still to come.
        rows[rows.count - 1].footer = needs ? Text.message : Text.messageChange
        return [rows]
    }

    private func updateBar() {
        if saving {
            navigationItem.rightBarButtonItem = UIBarButtonItem(customView: DirectoryPageViewController.spinner())
            return
        }
        let item = UIBarButtonItem(title: Strings.Common.save, style: .done, target: self, action: #selector(save))
        let now = choice.linked.subscription.needsServer ? nil : choice.linked.subscription.serverId
        item.isEnabled = picked != nil && picked != now
        item.accessibilityIdentifier = "subscription-server-save"
        navigationItem.rightBarButtonItem = item
    }

    @objc func save() {
        guard let picked, !saving else { return }
        saving = true
        isModalInPresentation = true
        updateBar()
        reload()
        Task {
            let saved = await link.choose(picked, in: choice)
            saving = false
            isModalInPresentation = false
            if saved { return dismiss(animated: true) }
            changed()
            // Another account in front now: the sheet is on its way out.
            guard link.choice?.isOf(choice) == true, viewIfLoaded?.window != nil, presentedViewController == nil else { return }
            Alerts.show(Strings.SubscriptionLink.failed, Strings.Offer.restoreFailedMessage, on: self)
        }
    }

    /// Other servers now, or another account in front, whose choice this isn't.
    private func changed() {
        guard !saving else { return }
        guard let now = link.choice, now.isOf(choice) else {
            presentingViewController?.dismiss(animated: true)
            return
        }
        choice = now
        if !now.linked.servers.contains(where: { $0.id == picked }) { picked = nil }
        updateBar()
        reload()
    }
}
#endif
