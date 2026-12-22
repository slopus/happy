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
        /// The picker's sheet (`capabilities.entityIcons`).
        static var title: String { L.native_entityIcons_title }
        static var name: String { L.native_entityIcons_name }
        static var shape: String { L.native_entityIcons_shape }
        static var fill: String { L.native_entityIcons_fill }
        static var icons: String { L.native_entityIcons_icons }
        static var upload: String { L.native_entityIcons_upload }
        static func renameFailed(_ name: String) -> String { L.native_entityIcons_renameFailed(name: name) }
        /// A refusal's title, naming what the icon was for.
        static func failed(_ name: String) -> String {
            name.isEmpty ? L.native_entityIcons_failedUnnamed : L.native_entityIcons_failed(name: name)
        }
    }
}
