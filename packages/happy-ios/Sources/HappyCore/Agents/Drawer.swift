import Foundation

/// The phone's drawer (Steve, iPhone and Android alike): Home, then home's
/// places, the chats and vaults the person is in under a divider, where
/// they are shown (`SurfaceKinds`), and Settings at
/// its foot. Home on a phone is then only the bots and tasks. Both are cut
/// from the rows `SidebarRows.make` draws, so they keep its order. The
/// projects' and worktrees' conversations are a place of their own,
/// Sessions (Kirill: some people still work that way), after the others.
public enum Drawer {
    /// The places' kinds, in the drawer's order (Android's too): a Happy
    /// Cloud server's Plugins and Pipelines after the person's own.
    public static let placeKinds = ["feed", "artifacts", "plugins", "pipelines"]
    public static let homeId = "drawer:home"
    public static let settingsId = "drawer:settings"
    public static let surfacesId = "drawer:surfaces"
    public static let sessionsId = "drawer:sessions"
    public static let chatsId = "drawer:chats"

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

    /// The glyph a worktree's first conversation wears in Sessions, the
    /// same for every worktree.
    public static let worktreeGlyph = "git-branch-outline"

    /// Sessions' list (Kirill): a card per project that has conversations,
    /// in home's order, holding only conversations, each a row as home's
    /// draws it and every one opens. First the project's own, the first of
    /// them wearing the project's face; then each worktree's in `orderKey`
    /// order, its first wearing the branch glyph. The others wear no mark
    /// one level in, so their titles start where the marked row's does. A
    /// worktree or project with no conversation is left out; subtasks
    /// aren't listed. Empty while there is none, or Hide projects is on.
    public static func sessions(_ rows: [Row]) -> [Row] {
        var sessions: [Row] = []
        var project: Row?
        // Inside a worktree; and whether its (or the project's own) first
        // conversation has come yet.
        var inWorktree = false
        var marked = false
        var islandOpen = false
        for row in rows {
            if row.depth == 0 {
                project = row.kind == .space && row.targetKind == "project" ? row : nil
                inWorktree = false
                marked = false
                islandOpen = false
                continue
            }
            guard let project else { continue }
            if row.depth == 1, row.kind == .space, row.targetKind == "workspace" {
                inWorktree = true
                marked = false
                continue
            }
            // A project's own at depth 1, a worktree's at 2; deeper is a subtask.
            guard row.kind == .session, row.depth == (inWorktree ? 2 : 1) else { continue }
            if !islandOpen {
                // Each project its own card: a separator ends the one before.
                if !sessions.isEmpty {
                    let id = "sessions:\(project.id)"
                    sessions.append(Row(id: id, nodeId: id, kind: .separator, label: ""))
                }
                islandOpen = true
            }
            var session = row
            if marked {
                // No mark, a level in: the title where a marked row's starts.
                session.depth = 1
                session.mark = .none
            } else {
                session.depth = 0
                session.mark = inWorktree ? .glyph(worktreeGlyph) : project.mark
                marked = true
            }
            sessions.append(session)
        }
        return sessions
    }

    /// An iPhone's home as the split view's sidebar (an iPhone Duo open),
    /// where no drawer opens: the drawer's places (including Sessions
    /// when given) and Surfaces, then the
    /// home it leaves, one list. No Home row, as the list is home; Settings
    /// is the sidebar's foot.
    public static func sidebar(_ rows: [Row], sessions: Row? = nil) -> [Row] {
        var places = Array(items(rows, home: homeRow(label: ""), sessions: sessions).dropFirst())
        if places.first?.kind == .separator { places.removeFirst() }
        let home = home(rows)
        guard !places.isEmpty, !home.isEmpty else { return places + home }
        return places + [Row(id: chatsId, nodeId: chatsId, kind: .separator, label: "")] + home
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
