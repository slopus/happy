#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Settings › Secrets, read-only. Reuses settings' standard rows, wrapping
/// descriptions in the existing measured subtitle slot.
final class CloudMetadataViewController: SettingsPageViewController {
    enum Page: Sendable {
        case secrets

        @MainActor var entry: SettingsIndex.Entry {
            switch self {
            case .secrets: SettingsIndex.secrets
            }
        }
    }

    private enum Snapshot: Sendable {
        case secrets([CloudSecretMetadata])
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
            return .secrets(try await client.cloudSecretMetadata())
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
        case .secrets(let secrets):
            if secrets.isEmpty { return [[SettingsRow(id: "no-secrets", title: Text.noSecrets, accessory: .none)]] }
            let groups = Dictionary(grouping: secrets) { ["team", "me", "agent"].contains($0.owner ?? "") ? $0.owner : nil }
            return ["team", "me", "agent", nil].compactMap { owner in
                guard let group = groups[owner] else { return nil }
                var rows = group.map { secret in
                    SettingsRow(id: "secret-\(secret.id)", title: secret.name, icon: ("key-outline", .indigo), accessory: .none,
                                subtitle: secret.description.flatMap { $0.isEmpty ? nil : $0 }, subtitleLines: 0)
                }
                rows[0].header = Text.owner(owner)
                return rows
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
