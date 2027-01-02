import Foundation

/// The phone's drawer: Home, then home's
/// places, the chats and vaults the person is in under a divider, where
/// they are shown (`SurfaceKinds`), and Settings at
/// its foot. Home on a phone is then the bots, the tasks and the projects
/// with their conversations, as desktop's sidebar shows them. Both are cut
/// from the rows `SidebarRows.make` draws, so they keep its order.
public enum Drawer {
    /// The places' kinds, in the drawer's order (Android's too): a Happy
    /// Cloud server's Automations, Plugins, Pipelines and Widgets after the person's own,
    /// then the team's Handbook, Memory, Files and Quests.
    public static let placeKinds = ["inbox", "feed", "artifacts", "automations", "plugins", "pipelines", "widgets", "handbook", "memory", "files", Quest.pageKind]
    public static let homeId = "drawer:home"
    public static let settingsId = "drawer:settings"
    public static let feedbackId = "drawer:feedback"
    public static let surfacesId = "drawer:surfaces"

    /// A shared section below the navigation and bot rows.
    /// Its title and gap go away with the last shortcut.
    static func openedSection(_ shortcuts: [Row]) -> [Row] {
        guard !shortcuts.isEmpty else { return [] }
        let title = Row(id: "open-spaces:heading", nodeId: "open-spaces:heading", kind: .section, label: "Spaces", mark: .none)
        return [title] + shortcuts
    }

    /// Home's own row.
    public static func homeRow(label: String) -> Row {
        Row(id: homeId, nodeId: homeId, kind: .space, label: label, mark: .glyph("home"), targetKind: "home")
    }

    /// Feedback to the Happy team, over Settings at the drawer's foot.
    public static func feedbackRow(label: String) -> Row {
        Row(id: feedbackId, nodeId: feedbackId, kind: .space, label: label, mark: .glyph("feedback"), targetKind: "feedback")
    }

    /// The last row at the drawer's foot.
    public static func settingsRow(label: String) -> Row {
        Row(id: settingsId, nodeId: settingsId, kind: .space, label: label, mark: .glyph("settings-outline"), targetKind: "settings")
    }

    /// The main sections an agent may switch to (`ClientTools`): Home, the
    /// places the server and the role give, and Settings, by the names the
    /// app shows them under.
    public static func sections(_ rows: [Row], home: String, settings: String) -> [ClientToolScope.Tab] {
        let top = rows.filter { $0.depth == 0 && $0.kind == .space }
        let places = placeKinds.compactMap { kind in top.first { $0.targetKind == kind }.map { ClientToolScope.Tab(id: kind, label: $0.label) } }
        return [.init(id: "home", label: home)] + places + [.init(id: "settings", label: settings)]
    }

    /// When Spaces are open, show the account's visible bots directly
    /// above them. The phone keeps its usual Home list as well.
    public static func items(_ rows: [Row], home: Row) -> [Row] {
        let top = rows.filter { $0.depth == 0 && $0.kind == .space }
        let places = placeKinds.compactMap { kind in top.first { $0.targetKind == kind } }
        let opened = top.filter { $0.openSpace != nil }
        let surfaces = top.filter { $0.isSurface }
        let divider = surfaces.isEmpty ? [] : [Row(id: surfacesId, nodeId: surfacesId, kind: .separator, label: "")]
        var items = [home] + places + divider + surfaces
        guard !opened.isEmpty else { return items }
        let bots = top.filter { $0.targetKind == "bot" }
        if !bots.isEmpty {
            items.append(Row(id: "drawer:bots", nodeId: "drawer:bots", kind: .section, label: "Bots", mark: .none))
            items += bots
        }
        return items + openedSection(opened)
    }

    /// Home on a phone: what is left once the drawer's places and the other
    /// Surfaces are taken out: the bots, the tasks and the projects (each
    /// with its conversations, worktrees and theirs, unless Hide projects is
    /// on), each group parted from the one before. Search still finds what
    /// went.
    public static func home(_ rows: [Row]) -> [Row] {
        let drawn = Set(placeKinds + ["surface", "vault", "openSpace"])
        var kept: [Row] = []
        var keeping = true
        for row in rows where row.id != "open-spaces:heading" {
            if row.kind == .separator, row.depth == 0 {
                keeping = true
                // A divider only between two groups that have rows.
                if let last = kept.last, last.kind != .separator { kept.append(row) }
                continue
            }
            if row.depth == 0 { keeping = !drawn.contains(row.targetKind ?? "") }
            if keeping { kept.append(row) }
        }
        if kept.last?.kind == .separator { kept.removeLast() }
        return kept
    }
}
