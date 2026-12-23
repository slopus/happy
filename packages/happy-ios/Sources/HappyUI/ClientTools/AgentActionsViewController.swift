#if canImport(UIKit)
import HappyCore
import UIKit

/// Settings › Privacy › Agent actions: what the person chose Always allow
/// for on one server (`ClientToolPermissions`), each taken back with a tap.
final class AgentActionsViewController: SettingsPageViewController {
    private let connection: String
    private let permissions: ClientToolPermissions
    // Safe: set once in `init` and read again only in `deinit`.
    private nonisolated(unsafe) var observer: NSObjectProtocol?

    init(connection: String, permissions: ClientToolPermissions = .shared) {
        self.connection = connection
        self.permissions = permissions
        super.init(title: Strings.ClientTools.settingsTitle)
        observer = NotificationCenter.default.addObserver(forName: ClientToolPermissions.changed, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { if self?.isViewLoaded == true { self?.reload() } }
        }
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.ClientTools
        let allowed = permissions.allowed(on: connection)
        guard !allowed.isEmpty else {
            return [[SettingsRow(id: "agent-actions-empty", title: Text.settingsEmpty, accessory: .none)].withFooter(Text.settingsEmptyFooter)]
        }
        let rows = allowed.map { name in
            // A tool this version no longer has keeps its wire name, still to be taken back.
            let title = ClientTools.named(name)?.title() ?? name
            return SettingsRow(id: "agent-action-\(name)", title: title, accessory: .none, action: { [weak self] in self?.revoke(name, title: title) })
        }
        return [rows.withFooter(Text.settingsFooter)]
    }

    private func revoke(_ name: String, title: String) {
        Task {
            guard await Alerts.confirm(Strings.ClientTools.revokeQuestion, title, confirmTitle: Strings.ClientTools.revoke, on: self) else { return }
            permissions.revoke(name, on: connection)
        }
    }
}
#endif
