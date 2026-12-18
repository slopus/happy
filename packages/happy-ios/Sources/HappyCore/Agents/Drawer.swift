import Foundation

/// The phone's drawer: Home, then home's
/// places, the chats and vaults the person is in under a divider, where
/// they are shown (`SurfaceKinds`), and Settings at
/// its foot. Home on a phone is then the bots, the tasks and the projects
/// with their conversations, as desktop's sidebar shows them. Both are cut
/// from the rows `SidebarRows.make` draws, so they keep its order.
public enum Drawer {
    /// The places' kinds, in the drawer's order (Android's too): a Happy
    /// Cloud server's Plugins and Pipelines after the person's own.
    public static let placeKinds = ["inbox", "feed", "artifacts", "plugins", "pipelines"]
    public static let homeId = "drawer:home"
    public static let settingsId = "drawer:settings"
    public static let surfacesId = "drawer:surfaces"
    public static let chatsId = "drawer:chats"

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

    /// The row at the drawer's foot.
    public static func settingsRow(label: String) -> Row {
        Row(id: settingsId, nodeId: settingsId, kind: .space, label: label, mark: .glyph("settings-outline"), targetKind: "settings")
    }

    private static func navigation(_ top: [Row]) -> [Row] {
        let places = placeKinds.compactMap { kind in top.first { $0.targetKind == kind } }
        let surfaces = top.filter { $0.targetKind == "surface" }
        let divider = surfaces.isEmpty ? [] : [Row(id: surfacesId, nodeId: surfacesId, kind: .separator, label: "")]
        return places + divider + surfaces
    }

    /// When Spaces are open, show the account's visible bots directly
    /// above them. The phone keeps its usual Home list as well.
    public static func items(_ rows: [Row], home: Row) -> [Row] {
        let top = rows.filter { $0.depth == 0 && $0.kind == .space }
        var items = [home] + navigation(top)
        let opened = top.filter { $0.openSpace != nil }
        guard !opened.isEmpty else { return items }
        let bots = top.filter { $0.targetKind == "bot" }
        if !bots.isEmpty {
            items.append(Row(id: "drawer:bots", nodeId: "drawer:bots", kind: .section, label: "Bots", mark: .none))
            items += bots
        }
        return items + openedSection(opened)
    }

    /// On an open Duo, put the drawer's destinations before Home's sections.
    /// Keep Home's Bots (including their children and + button) only once,
    /// with recent Spaces after them, then Tasks and Projects.
    public static func sidebar(_ rows: [Row]) -> [Row] {
        var places = navigation(rows.filter { $0.depth == 0 && $0.kind == .space })
        if places.first?.kind == .separator { places.removeFirst() }
        let home = home(rows, keepingOpenedSpaces: true)
        guard !places.isEmpty, let first = home.first, first.kind != .section else { return places + home }
        return places + [Row(id: chatsId, nodeId: chatsId, kind: .separator, label: "")] + home
    }

    /// Home on a phone: what is left once the drawer's places and the other
    /// Surfaces are taken out: the bots, the tasks and the projects (each
    /// with its conversations, worktrees and theirs, unless Hide projects is
    /// on), each group parted from the one before. Search still finds what
    /// went.
    public static func home(_ rows: [Row]) -> [Row] {
        home(rows, keepingOpenedSpaces: false)
    }

    private static func home(_ rows: [Row], keepingOpenedSpaces: Bool) -> [Row] {
        let drawn = Set(placeKinds + ["surface"] + (keepingOpenedSpaces ? [] : ["openSpace"]))
        var kept: [Row] = []
        var keeping = true
        for row in rows where keepingOpenedSpaces || row.id != "open-spaces:heading" {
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
