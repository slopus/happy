import Foundation
import HappyWire

/// The team's own pages among home's places, after Widgets: the Handbook,
/// Memory and Files, as desktop's sidebar lists them (`nav:handbook`,
/// `nav:memory`, `nav:files`). No new space pins them.
public enum PlaceRows {
    public static func handbook(label: String = AppLocalization.text.native_handbook_title) -> Row {
        Row(id: "direct:handbook", nodeId: "direct:handbook", kind: .space, label: label, mark: .glyph("handbook"), targetKind: "handbook")
    }

    public static func memory(label: String = AppLocalization.text.native_memory_title) -> Row {
        Row(id: "direct:memory", nodeId: "direct:memory", kind: .space, label: label, mark: .glyph("memory"), targetKind: "memory")
    }

    public static func files(label: String = AppLocalization.text.native_files_title) -> Row {
        Row(id: "direct:files", nodeId: "direct:files", kind: .space, label: label, mark: .glyph("files"), targetKind: "files")
    }

    /// The Spaces catalog's target kind: a place a New Tab's Go to opens
    /// that no sidebar lists.
    public static let spacesKind = "spaces"

    /// The Spaces catalog as search finds it, so every place a New Tab's
    /// Go to opens is found by name.
    public static func spaces(label: String = AppLocalization.text.native_newTab_spaces) -> Row {
        Row(id: "direct:spaces", nodeId: "direct:spaces", kind: .space, label: label, mark: .glyph("layers"), targetKind: spacesKind)
    }

    public static func activity(label: String = AppLocalization.text.native_sidebarRows_activity) -> Row {
        Row(id: "direct:feed", nodeId: "direct:feed", kind: .space, label: label, mark: .glyph("feed"), targetKind: "feed")
    }

    public static func artifacts(label: String = AppLocalization.text.native_sidebarRows_artifacts) -> Row {
        Row(id: "direct:artifacts", nodeId: "direct:artifacts", kind: .space, label: label, mark: .glyph("doc"), targetKind: "artifacts")
    }

    public static func automations(label: String = AppLocalization.text.native_sidebarRows_automations) -> Row {
        Row(id: "direct:automations", nodeId: "direct:automations", kind: .space, label: label, mark: .glyph(Rows.automatonGlyph), targetKind: "automations")
    }

    public static func plugins(label: String = AppLocalization.text.native_sidebarRows_plugins) -> Row {
        Row(id: "direct:plugins", nodeId: "direct:plugins", kind: .space, label: label, mark: .glyph("plugin"), targetKind: "plugins")
    }

    /// The Quests page, on a server with its `quests` flag on.
    public static func quests(label: String = AppLocalization.text.native_quests_title) -> Row {
        Row(id: "direct:quests", nodeId: "direct:quests", kind: .space, label: label, mark: .glyph("quests"), targetKind: Quest.pageKind)
    }

    /// The app's own pages the computer's search finds (`page`, API.md
    /// "Result types"), as a New Tab's Go to lists them.
    public static let pageIds = ["spaces", "plugins", "automations", "widgets", "artifacts", "activity", "handbook", "memory", "files", Quest.pageKind]

    /// The page a place's row opens, by its `pageId`; nil for any other
    /// row, and for a place no New Tab offers (the inbox, Pipelines).
    public static func pageId(_ row: Row) -> String? {
        guard row.kind == .space, row.openSpace == nil else { return nil }
        switch row.targetKind {
        case "feed": return "activity"
        case spacesKind, "plugins", "automations", WidgetRows.placeKind, "artifacts", "handbook", "memory", "files", Quest.pageKind: return row.targetKind
        default: return nil
        }
    }

    /// The row of the page `pageId` names, as the sidebar draws it, with
    /// its name in the person's language; nil for one this build doesn't know.
    public static func page(_ pageId: String) -> Row? {
        switch pageId {
        case "spaces": spaces()
        case "plugins": plugins()
        case "automations": automations()
        case "widgets": WidgetRows.place()
        case "artifacts": artifacts()
        case "activity": activity()
        case "handbook": handbook()
        case "memory": memory()
        case "files": files()
        case Quest.pageKind: quests()
        default: nil
        }
    }
}

/// The Files page: every vault Surface the reader can see, each opening as
/// a vault does (`VaultViewController`).
public enum Files {
    /// The health flag of a server that keeps vaults.
    public static let capability = "vaults"
    /// The sidebar's item for the Files page.
    public static let navItem = "nav:files"

    /// The vaults in `surfaces` the reader may open, by name.
    public static func vaults(_ surfaces: [AgentWire.Surface]) -> [AgentWire.Surface] {
        surfaces.filter { $0.type == "vault" && $0.access != "none" }.sorted {
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }
}
