#if canImport(UIKit)
import HappyCore
import UIKit

/// Settings › Privacy › Agent actions: what the person chose Always allow
/// for on one server (`ClientToolPermissions`), each a switch that ends it.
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
        guard !allowed.isEmpty else { return [[SettingsRow(id: "agent-actions-empty", title: Text.settingsEmpty, accessory: .none)]] }
        var rows = allowed.map { [connection, permissions] name in
            // A tool this version no longer has keeps its wire name, still to be taken back.
            SettingsRow(id: "agent-action-\(name)", title: ClientTools.named(name)?.title() ?? name, accessory: .toggle, isOn: true, toggled: { on in
                if !on { permissions.revoke(name, on: connection) }
            })
        }
        rows[0].header = Text.settingsAllowed
        return [rows.withFooter(Text.settingsFooter)]
    }
}
#endif
