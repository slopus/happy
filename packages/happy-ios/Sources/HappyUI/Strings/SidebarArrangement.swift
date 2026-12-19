import Foundation

// The new sidebar's words, as desktop says them (`sidebarLayoutSections`,
// `SidebarSpaceBar`).
extension Strings {
    enum SidebarArrangement {
        static let pin = "Pin"
        static let pinAsIcon = "Pin as icon"
        static let pinAsAvatar = "Pin as large avatar"
        static let unpin = "Unpin"
        static let remove = "Remove from sidebar"
        static let removeList = "Remove pinned list"
        static let removeIcons = "Remove pinned icons"
        static let removeAvatars = "Remove large bot avatars"
        static let spaces = "Spaces"
        static let newSpace = "New space"
        static let rename = "Rename space"
        static let addList = "Add pinned list"
        static let addIcons = "Add pinned icons"
        static let addAvatars = "Add large bot avatars"
        static let delete = "Delete space"
        static let name = "Name"
        static let save = "Save"
        static func deleteConfirm(_ name: String) -> String { "Delete \u{201C}\(name)\u{201D}?" }
        static let deleteBody = "Its pins go. Nothing in it is deleted, and tasks stay as they are."
    }
}
