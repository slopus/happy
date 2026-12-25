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
}

/// The Files page: every vault Surface the reader can see, each opening as
/// a vault does (`VaultViewController`).
public enum Files {
    /// The health flag of a server that keeps vaults.
    public static let capability = "vaults"
    /// The sidebar's item for the Files page.
    public static let navItem = "nav:files"

    /// The vaults in `surfaces` the reader may open, by name: the team's
    /// first, the Policy vault last.
    public static func vaults(_ surfaces: [AgentWire.Surface]) -> [AgentWire.Surface] {
        surfaces.filter { $0.type == "vault" && $0.access != "none" }.sorted {
            if ($0.policyVault == true) != ($1.policyVault == true) { return $1.policyVault == true }
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }
}
