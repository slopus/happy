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
        /// A refusal's title, naming what the icon was for.
        static func failed(_ name: String) -> String {
            name.isEmpty ? L.native_entityIcons_failedUnnamed : L.native_entityIcons_failed(name: name)
        }
    }
}
