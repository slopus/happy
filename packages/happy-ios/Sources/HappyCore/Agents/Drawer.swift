import Foundation

/// The phone's drawer (Steve, iPhone and Android alike): Home, then home's
/// places, the chats and vaults the person is in under a divider, where
/// they are shown (`SurfaceKinds`), and Settings at
/// its foot. Home on a phone is then only the bots and tasks. Both are cut
/// from the rows `SidebarRows.make` draws, so they keep its order. The
/// projects, with their worktrees and conversations, are a place of their
/// own, Sessions (Kirill: some people still work that way), after the others.
public enum Drawer {
    /// The places' kinds, in the drawer's order (Android's too): a Happy
    /// Cloud server's Plugins and Pipelines after the person's own.
    public static let placeKinds = ["feed", "artifacts", "plugins", "pipelines"]
    public static let homeId = "drawer:home"
    public static let settingsId = "drawer:settings"
    public static let surfacesId = "drawer:surfaces"
    public static let sessionsId = "drawer:sessions"

    /// Home's own row, first in the drawer.
    public static func homeRow(label: String) -> Row {
        Row(id: homeId, nodeId: homeId, kind: .space, label: label, mark: .glyph("home"), targetKind: "home")
    }

    /// The row at the drawer's foot.
    public static func settingsRow(label: String) -> Row {
        Row(id: settingsId, nodeId: settingsId, kind: .space, label: label, mark: .glyph("settings-outline"), targetKind: "settings")
    }

    /// The projects' conversations' place, after the others: given to
    /// `items` only while `sessions` has something in it.
    public static func sessionsRow(label: String) -> Row {
        Row(id: sessionsId, nodeId: sessionsId, kind: .space, label: label, mark: .glyph("chatbubbles-outline"), targetKind: "sessions")
    }

    /// Home, the places, Sessions when given, then a divider and the other
    /// Surfaces the person is in, in home's order.
    public static func items(_ rows: [Row], home: Row, sessions: Row? = nil) -> [Row] {
        let top = rows.filter { $0.depth == 0 && $0.kind == .space }
        let places = placeKinds.compactMap { kind in top.first { $0.targetKind == kind } }
        let surfaces = top.filter { $0.targetKind == "surface" }
        let divider = surfaces.isEmpty ? [] : [Row(id: surfacesId, nodeId: surfacesId, kind: .separator, label: "")]
        return [home] + places + (sessions.map { [$0] } ?? []) + divider + surfaces
    }

    /// What a project's own worktree is called when the computer gives it
    /// no name of its own: git's first branch.
    public static let mainWorktree = "main"

    /// Sessions' list: the projects as home's rows draw them, in
    /// `SidebarRows.make`'s order, as headings that open nothing. Under each
    /// its own conversations, under a worktree heading of their own first,
    /// named as `mainNames` names the project's own worktree (by project
    /// ID) or "main", there only while it has any; then its other
    /// worktrees with theirs, an empty one still shown. What nests under a
    /// conversation stays nested. Empty while there is no project, or Hide
    /// projects is on.
    public static func sessions(_ rows: [Row], mainNames: [String: String] = [:]) -> [Row] {
        var sessions: [Row] = []
        var project: Row?
        // Inside the project's own conversations, under its main heading.
        var underMain = false
        for row in rows {
            if row.depth == 0 {
                project = row.kind == .space && row.targetKind == "project" ? row : nil
                underMain = false
                guard var heading = project else { continue }
                heading.heading = true
                sessions.append(heading)
                continue
            }
            guard let project else { continue }
            var row = row
            if row.depth == 1, row.kind == .space, row.targetKind == "workspace" {
                underMain = false
                row.heading = true
            } else if row.depth == 1, !underMain {
                underMain = true
                let id = project.workspaceId ?? String(project.id.dropFirst("project:".count))
                var main = Row(id: "workspace:\(id)", nodeId: "workspace:\(id)", kind: .space, depth: 1,
                               label: mainNames[id] ?? mainWorktree, workspaceId: id, targetKind: "workspace")
                main.heading = true
                sessions.append(main)
            }
            if underMain { row.depth += 1 }
            sessions.append(row)
        }
        return sessions
    }

    /// Home on a phone: what is left once the drawer's places, the other
    /// Surfaces and the projects (each with what nests under it) are taken
    /// out: the bots and the tasks, each group parted from the one before.
    /// Search still finds what went.
    public static func home(_ rows: [Row]) -> [Row] {
        let drawn = Set(placeKinds + ["surface", "project", "workspace"])
        var kept: [Row] = []
        var keeping = true
        for row in rows {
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
