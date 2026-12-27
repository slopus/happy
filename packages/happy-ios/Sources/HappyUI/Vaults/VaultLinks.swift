#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// A vault's file or folder as a link, `happy://surfaces/<vaultId>/files/<path>`
/// (desktop's and Android's "Share anything"): its path from the vault's
/// root, each name as stored. Opening one walks the vault from its root by
/// those names, so a link keeps working for whoever may read the vault, and
/// says so when the file is no longer there.
@MainActor
enum VaultLinks {
    /// The link target for `entry`, under folders named `folders` from the root.
    static func target(surfaceId: String, folders: [String], entry: VaultEntry) -> HappyLink.Target {
        .file(HappyLink.File(target: .surface(surfaceId), path: (folders + [entry.name]).joined(separator: "/")))
    }

    /// The same, read from the server where the folders aren't known here.
    static func target(surfaceId: String, entry: VaultEntry, session: Session) async -> HappyLink.Target? {
        guard let location = try? await session.client.vaultEntry(surfaceId, entry.id, folder: entry.isFolder) else { return nil }
        return target(surfaceId: surfaceId, folders: location.ancestors.map(\.name), entry: entry)
    }

    /// Opens the vault's file or folder at `path` over `host`.
    static func open(surfaceId: String, path: String, session: Session, from host: UIViewController) {
        let client = session.client
        let vaultName = session.snapshot.references.surfaces[surfaceId]?.name ?? Strings.Vaults.title
        Task { @MainActor [weak host] in
            var parent: VaultEntry?
            var folders: [VaultLocation.Ancestor] = []
            var found: VaultEntry?
            let names = path.split(separator: "/").map(String.init)
            for (index, name) in names.enumerated() {
                found = await entry(named: name, in: surfaceId, parent: parent?.id, client: client)
                guard let next = found else { break }
                if index < names.count - 1 {
                    guard next.isFolder else { found = nil; break }
                    if let parent { folders.append(.init(id: parent.id, name: parent.name)) }
                    parent = next
                }
            }
            guard let host else { return }
            guard let found else { return Alerts.show(Strings.Shares.fileGoneTitle, Strings.Shares.fileGone, on: host) }
            let screen: UIViewController = found.isFolder
                ? VaultViewController(session: session, surfaceId: surfaceId, vaultName: vaultName, folder: found,
                                      ancestors: parent.map { folders + [.init(id: $0.id, name: $0.name)] } ?? [])
                : VaultPreviewViewController(session: session, surfaceId: surfaceId, vaultName: vaultName, entry: found, parent: .some(parent))
            (host.navigationController ?? host as? UINavigationController)?.pushViewController(screen, animated: true)
        }
    }

    /// The entry called `name` in the folder `parent` (nil: the root), read page by page.
    private static func entry(named name: String, in surfaceId: String, parent: String?, client: AgentClient) async -> VaultEntry? {
        var cursor: String?
        repeat {
            guard let page = try? await client.vaultEntries(surfaceId, parentId: parent, pageCursor: cursor) else { return nil }
            if let hit = page.items.first(where: { $0.name == name && $0.deletedAt == nil }) { return hit }
            cursor = page.next
        } while cursor != nil
        return nil
    }
}
#endif
