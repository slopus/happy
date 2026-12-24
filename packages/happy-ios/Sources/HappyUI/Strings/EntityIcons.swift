import Foundation
import HappyCore

extension Strings {
    /// Icons of their own on tasks, Spaces, channels and artifacts
    /// (`capabilities.entityAvatars`): desktop's Change icon… and Remove
    /// icon, and its words for a refusal. Every language's are in
    /// `Localization/*.json` (`native.entityIcons.*`).
    enum EntityIcons {
        static var change: String { L.native_entityIcons_change }
        static var remove: String { L.native_entityIcons_remove }
        /// Remove for the Chief of Staff, whose built-in picture comes back.
        static var restore: String { L.native_entityIcons_restore }
        /// The one menu item opening the picker, for every kind.
        static var edit: String { L.native_entityIcons_edit }
        /// The picker's sheet (`capabilities.entityIcons`).
        static var title: String { L.native_entityIcons_title }
        static var name: String { L.native_entityIcons_name }
        static var color: String { L.native_entityIcons_color }
        static var icons: String { L.native_entityIcons_icons }
        static var upload: String { L.native_entityIcons_upload }
        /// The sheet's tab of tinted icons beside Icons (the colour art,
        /// `capabilities.entityArt`), and the emoji's search and categories.
        static var tabMinimal: String { L.native_entityIcons_tabMinimal }
        static var tabEmoji: String { L.native_entityIcons_tabEmoji }
        static var searchEmoji: String { L.native_entityIcons_searchEmoji }
        /// A category the server names, in the reader's words; one it
        /// added since, as it names it.
        static func category(_ id: String) -> String {
            switch id {
            case "smileys": L.native_entityIcons_category_smileys
            case "people": L.native_entityIcons_category_people
            case "animals": L.native_entityIcons_category_animals
            case "food": L.native_entityIcons_category_food
            case "travel": L.native_entityIcons_category_travel
            case "activities": L.native_entityIcons_category_activities
            case "objects": L.native_entityIcons_category_objects
            case "symbols": L.native_entityIcons_category_symbols
            case "flags": L.native_entityIcons_category_flags
            default: id.prefix(1).uppercased() + id.dropFirst()
            }
        }
        static func renameFailed(_ name: String) -> String { L.native_entityIcons_renameFailed(name: name) }
        /// A refusal's title, naming what the icon was for.
        static func failed(_ name: String) -> String {
            name.isEmpty ? L.native_entityIcons_failedUnnamed : L.native_entityIcons_failed(name: name)
        }
    }
}
