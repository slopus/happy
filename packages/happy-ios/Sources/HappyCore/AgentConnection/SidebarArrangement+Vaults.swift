import Foundation

/// A cluster's layout under a vault's own name. The server, and a layout
/// or a change kept by an older app, may call a vault `surface:<id>`; it is
/// one item with `vault:<id>`, never two.
extension SidebarArrangement {
    func namingVaults() -> SidebarArrangement {
        var items: [String] = folders.flatMap(\.items)
        for space in spaces {
            items += space.widgets.flatMap(\.items)
            items += space.recents
            items += space.hidden
            items += space.splits.flatMap(\.items)
        }
        if let shared { items += Array(shared.keys) }
        guard items.contains(where: { $0.hasPrefix(Vaults.oldItemPrefix) }) else { return self }
        func once(_ items: [String], _ seen: inout Set<String>) -> [String] { items.map(Vaults.named).filter { seen.insert($0).inserted } }
        var next = self
        for index in next.folders.indices {
            var seen: Set<String> = []
            next.folders[index].items = once(next.folders[index].items, &seen)
        }
        for index in next.spaces.indices {
            var space = next.spaces[index]
            for split in space.splits.indices { space.splits[split].items = space.splits[split].items.map(Vaults.named) }
            // What a split or a folder standing here holds stands nowhere else in the space.
            var seen = Set(space.splits.flatMap(\.items) + next.folders(in: space).flatMap(\.items))
            for widget in space.widgets.indices { space.widgets[widget].items = once(space.widgets[widget].items, &seen) }
            space.recents = once(space.recents, &seen)
            space.hidden = once(space.hidden, &seen)
            next.spaces[index] = space
        }
        next.shared = shared.map { Dictionary($0.map { (Vaults.named($0.key), $0.value) }, uniquingKeysWith: { $0.at >= $1.at ? $0 : $1 }) }
        return next
    }
}

extension AgentClient {
    /// Takes `item` out of every space it stands in: what leaving a vault,
    /// asked of an older app and still on its way, means on a cluster.
    func takeOutOfSidebar(_ item: String, mutationId: String) async throws {
        guard let layout = SidebarArrangement.read(try await sidebarArrangement())?.namingVaults() else { return }
        for space in layout.spaces where space.places(item) || layout.folder(holding: item, in: space) != nil {
            _ = try await changeSidebarArrangement(SidebarArrangement.Op.itemRemove(spaceId: space.id, item: item).request(mutationId: "\(mutationId)-\(space.id)"))
        }
    }
}

extension SidebarArrangement.Op {
    /// The change under the vaults' own names, one queued by an older app included.
    func namingVaults() -> SidebarArrangement.Op {
        func named(_ place: Place) -> Place { if case .after(let item) = place { .after(Vaults.named(item)) } else { place } }
        return switch self {
        case .itemMove(let space, let item, let widget, let after): .itemMove(spaceId: space, item: Vaults.named(item), widgetId: widget, after: named(after))
        case .itemRemove(let space, let item): .itemRemove(spaceId: space, item: Vaults.named(item))
        case .itemOpen(let space, let item): .itemOpen(spaceId: space, item: Vaults.named(item))
        case .folderCreate(let space, let folder, let name, let items): .folderCreate(spaceId: space, folderId: folder, name: name, items: items.map(Vaults.named))
        case .folderItemMove(let space, let folder, let item, let after): .folderItemMove(spaceId: space, folderId: folder, item: Vaults.named(item), after: named(after))
        case .folderItemRemove(let space, let folder, let item): .folderItemRemove(spaceId: space, folderId: folder, item: Vaults.named(item))
        case .spaceCreate, .spaceRename, .spaceMove, .spaceRemove, .widgetCreate, .widgetMove, .widgetRemove, .splitRemove, .folderRename, .folderFace, .folderDelete: self
        }
    }
}
