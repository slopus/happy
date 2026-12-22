#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Settings › Secrets, read-only but for moving a secret between the server
/// and the person, where their role lets them. Reuses settings' standard
/// rows, wrapping descriptions in the existing measured subtitle slot.
final class CloudMetadataViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .settingsSecrets }

    enum Page: Sendable {
        case secrets

        @MainActor var entry: SettingsIndex.Entry {
            switch self {
            case .secrets: SettingsIndex.secrets
            }
        }
    }

    private enum Snapshot: Sendable {
        /// `permissions`: what may be moved where; nil offers no move.
        case secrets([CloudSecretMetadata], permissions: Permissions?)
    }

    private let page: Page
    private let client: AgentClient
    private var read: Task<Void, Never>?
    private var snapshot: Snapshot?
    private var failed = false

    static func open(_ page: Page, session: Session, from controller: UIViewController) {
        guard session.isCloud else { return }
        controller.navigationController?.pushViewController(Self(page: page, client: session.client), animated: true)
    }

    private init(page: Page, client: AgentClient) {
        self.page = page
        self.client = client
        super.init(title: page.entry.title)
    }

    deinit { read?.cancel() }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        refresh()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        read?.cancel()
        read = nil
        snapshot = nil
    }

    private func refresh() {
        read?.cancel()
        failed = false
        reload()
        read = Task { [weak self, page, client] in
            do {
                let snapshot = try await Self.fetch(page, client: client)
                guard !Task.isCancelled else { return }
                self?.snapshot = snapshot
            } catch {
                guard !Task.isCancelled else { return }
                self?.failed = true
            }
            self?.reload()
        }
    }

    private nonisolated static func fetch(_ page: Page, client: AgentClient) async throws -> Snapshot {
        switch page {
        case .secrets:
            async let permissions = try? client.permissions()
            // Without permissions read, the list still shows; it only offers no moves.
            return .secrets(try await client.cloudSecretMetadata(), permissions: await permissions)
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.CloudMetadata
        if failed {
            return [[SettingsRow(id: "retry", title: Text.failed, accessory: .none, subtitle: Text.retry, action: { [weak self] in self?.refresh() })]]
        }
        switch snapshot {
        case nil:
            return [[SettingsRow(id: "loading", title: Text.loading, accessory: .none)]]
        case .secrets(let secrets, let permissions):
            if secrets.isEmpty { return [[SettingsRow(id: "no-secrets", title: Text.noSecrets, accessory: .none)]] }
            // The server's own: the cluster still says `team`, and will say `server` (docs/teams.md §10).
            let groups = Dictionary(grouping: secrets, by: \.group)
            return ["team", "me", "agent", nil].compactMap { owner in
                guard let group = groups[owner] else { return nil }
                var rows = group.map { secret in
                    var row = SettingsRow(id: "secret-\(secret.id)", title: secret.name, icon: ("key-outline", .indigo), accessory: .none,
                                          subtitle: secret.description.flatMap { $0.isEmpty ? nil : $0 }, subtitleLines: 0)
                    if let target = secret.move(permissions) {
                        row.value = Strings.GenUIClusterSecret.move(target)
                        row.action = { [weak self] in self?.confirmMove(secret, to: target) }
                    }
                    return row
                }
                rows[0].header = Text.owner(owner)
                return rows
            }
        }
    }

    /// Asks first, then moves it, keeping its values; a refusal is said in
    /// the server's words.
    private func confirmMove(_ secret: CloudSecretMetadata, to owner: GenUIClusterSecretPrefill.Owner) {
        typealias Text = Strings.GenUIClusterSecret
        Task { [weak self, client] in
            guard let self else { return }
            Analytics.shared.controlUsed(.secretMove, on: .settingsSecrets)
            let title = Text.move(owner)
            guard await Alerts.confirm("\(title): \(secret.name)", Text.moveAbout(owner), confirmTitle: title, on: self) else { return }
            do {
                let moved = try await SettingsAnalytics.change(.secretMove, on: .settingsSecrets) {
                    try await client.moveCloudSecret(secret, to: owner)
                }
                if case .secrets(let secrets, let permissions) = self.snapshot {
                    self.snapshot = .secrets(secrets.map { $0.id == moved.id ? moved : $0 }, permissions: permissions)
                    self.reload()
                }
            } catch {
                Alerts.show(Text.moveFailed, GenUIClusterSecretFormViewController.words(error), on: self)
                // A stale version: the list again, as it now stands.
                if case .status(409, _, _) = error as? AgentClientError { self.refresh() }
            }
        }
    }

    /// A team's colour by its name (`DirectoryPageViewController`).
    static func tile(_ color: String) -> SettingsRow.Tile {
        let hex: String
        switch color {
        case "red": hex = "#DC2626"
        case "orange": hex = "#EA580C"
        case "amber": hex = "#B45309"
        case "green": hex = "#15803D"
        case "teal": hex = "#0F766E"
        case "blue": hex = "#2563EB"
        case "indigo": hex = "#4F46E5"
        case "purple": hex = "#9333EA"
        case "pink": hex = "#DB2777"
        default: hex = "#6B7280"
        }
        guard let rgba = RGBA(hex: hex) else { return .gray }
        return .custom(ColorToken(light: rgba, dark: rgba))
    }
}
#endif
