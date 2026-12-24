import Foundation
import HappyCore

extension Strings {
    /// Settings › Appearance › Group tool calls (`ToolSections`). Not in
    /// happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`toolSectionsSources`).
    enum ToolSections {
        static var title: String { L.native_toolSections_title }
        static var description: String {
            L.native_toolSections_description
        }
    }
}
