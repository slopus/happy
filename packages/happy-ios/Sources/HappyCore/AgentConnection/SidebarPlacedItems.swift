import Foundation
import HappyWire

/// What the new sidebar places that home lists nowhere else (happy-cluster
/// `docs/sidebar-layout.md`): an artifact, a vault (on a Happy Agent, a Surface the person isn't in), a
/// subtask's or helper's conversation (`agent:<id>`) and the Spaces catalog,
/// each a visit put there. Each is drawn as a row as home draws that thing
/// elsewhere, and opens as it does there; one whose data isn't known (still
/// being read, deleted, out of reach) is not drawn.
public enum SidebarPlacedItems {
    /// A placed artifact's row's `targetKind`; its type in `surfaceType`.
    public static let artifactKind = "sidebarArtifact"
    /// A placed conversation's row's `targetKind`; it opens as any conversation's row.
    public static let agentKind = "sidebarAgent"
    /// A placed link's row's `targetKind`; `Row.link` is what it opens.
    public static let linkKind = "sidebarLink"

    /// What a placed item is drawn from, read where home didn't have it.
    public enum Thing: Equatable, Sendable {
        case artifact(title: String, type: String)
        /// One the server lists (`Vaults`), never looked up apart from it.
        case vault(AgentWire.Vault)
        /// `agentId`: its chat's conversation, or the bot's or task's one
        /// kept for; `artifactId`: the artifact one kept for opens.
        case surface(AgentWire.Surface, agentId: String? = nil, artifactId: String? = nil)
        case agent(title: String)
        /// `detail`: the line under its title, which an agent wrote.
        case link(title: String, detail: String, PlaceLink)
    }

    /// `link` as it is drawn: where it opens under its title, or that it
    /// doesn't here, a computer the person can't see included. `computers`:
    /// the names of those they can, by ID; nil until read.
    static func link(_ link: SidebarArrangement.Link, computers: [String: String]?) -> Thing {
        let opens = PlaceLink(link.link)
        switch opens {
        case .web(let url): return .link(title: link.title, detail: url.host ?? "", opens)
        case .computer(let page) where computers == nil || computers?[page.computerId] != nil:
            return .link(title: link.title, detail: page.place(computer: computers?[page.computerId]), opens)
        case .computer, .unknown: return .link(title: link.title, detail: L.native_links_unavailable, .unknown)
        }
    }

    /// Whether `item` is drawn from a `Thing` this file knows how to look up.
    public static func looked(_ item: String) -> Bool {
        item.hasPrefix("artifact:") || item.hasPrefix("surface:") || item.hasPrefix("agent:")
    }

    /// The ID after the kind.
    static func id(_ item: String) -> String {
        item.firstIndex(of: ":").map { String(item[item.index(after: $0)...]) } ?? ""
    }

    /// Every item `space` places, splits' halves included, and what the
    /// folders standing there (`folders`) hold.
    public static func placed(_ space: SidebarArrangement.Space, folders: [SidebarArrangement.Folder] = []) -> [String] {
        space.widgets.flatMap(\.items) + space.recents + space.splits.flatMap(\.items) + folders.flatMap(\.items)
    }

    static func row(_ item: String, _ thing: Thing) -> Row {
        let id = id(item)
        let key = "sidebar:\(item)"
        switch thing {
        case .artifact(let title, let type):
            var row = Row(id: key, nodeId: key, kind: .space, label: title, mark: .glyph(Search.artifactGlyph(type)), targetKind: artifactKind)
            row.targetId = id
            row.artifactId = id
            row.surfaceType = type
            row.titled = !title.isEmpty
            return row
        case .vault(let vault):
            var row = Row(id: key, nodeId: key, kind: .space, label: vault.name,
                          mark: .glyph(Rows.surfaceGlyph("vault", access: vault.access)), targetKind: "vault")
            row.targetId = id
            row.surfaceType = "vault"
            return row
        case .surface(let surface, let agentId, let artifactId):
            var row = Row(id: key, nodeId: key, kind: .space, label: surface.name,
                          mark: .glyph(Rows.surfaceGlyph(surface.type, access: surface.access)), agentId: agentId, targetKind: "surface")
            row.targetId = id
            row.surfaceType = surface.type
            row.artifactId = artifactId
            return row
        case .agent(let title):
            var row = Row(id: key, nodeId: key, kind: .space, label: title, mark: .placeholder(seed: id), agentId: id, targetKind: agentKind)
            row.targetId = id
            row.titled = !title.isEmpty
            return row
        case .link(let title, let detail, let link):
            var row = Row(id: key, nodeId: key, kind: .space, label: title, mark: .glyph("link-outline"), targetKind: linkKind)
            row.targetId = id
            row.titled = true
            row.detail = detail
            row.link = link
            row.muted = link == .unknown
            return row
        }
    }

    /// `rows` with a row for each item `space` places that no row draws:
    /// from `things`, or from what home already holds (a subtask's row
    /// nested under its task, the Spaces catalog where Spaces are served).
    /// They go before the projects, so the layout can place them.
    public static func adding(_ rows: [Row], space: SidebarArrangement.Space, things: [String: Thing], servesSpaces: Bool,
                              folders: [SidebarArrangement.Folder] = []) -> [Row] {
        let drawn = Set(rows.compactMap(SidebarArrangementRows.item))
        var added: [Row] = []
        for item in placed(space, folders: folders) where !drawn.contains(item) && !added.contains(where: { SidebarArrangementRows.item($0) == item }) {
            if item == "nav:spaces" {
                if servesSpaces { added.append(PlaceRows.spaces()) }
            } else if let thing = things[item] {
                added.append(row(item, thing))
            } else if item.hasPrefix("agent:"), let nested = rows.first(where: { $0.depth > 0 && $0.agentId == id(item) }) {
                added.append(row(item, .agent(title: nested.label)))
            }
        }
        guard !added.isEmpty else { return rows }
        var rows = rows
        let at = rows.firstIndex { $0.id == "direct:projects" } ?? rows.count
        rows.insert(contentsOf: added, at: at)
        return rows
    }

    /// The placed items `adding` can't draw from `rows` and `things`: what to read.
    public static func missing(_ rows: [Row], space: SidebarArrangement.Space, things: [String: Thing],
                               folders: [SidebarArrangement.Folder] = []) -> [String] {
        let drawn = Set(rows.compactMap(SidebarArrangementRows.item))
        let nested = Set(rows.filter { $0.depth > 0 }.compactMap(\.agentId))
        return placed(space, folders: folders).filter { item in
            looked(item) && !drawn.contains(item) && things[item] == nil && !(item.hasPrefix("agent:") && nested.contains(id(item)))
        }
    }
}
