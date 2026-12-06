import Foundation

// Pinned tasks, in Happy Desktop's words for them (the sidebar's Recent
// and its groups). English only, as desktop is.
extension Strings {
    public enum Pins {
        /// Home's unpinned tasks, the latest first: what was "Tasks".
        public static let recent = "Recent"
        public static let pin = "Pin"
        public static func pinTo(_ group: String) -> String { "Pin to \(group)" }
        public static let pinToGroup = "Pin to group…"
        public static let unpin = "Unpin"
        public static let moveToGroup = "Move to group…"
        public static let newGroup = "New group…"
        public static let newGroupTitle = "New group"
        public static let groupName = "Name"
        public static let create = "Create"
        public static let save = "Save"
        public static let cancel = "Cancel"
        public static let rename = "Rename…"
        public static let renameTitle = "Rename group"
        public static let changeIcon = "Change icon…"
        public static let chooseIcon = "Group icon"
        /// New group's second way on: its icon before it is made.
        public static let withIcon = "Choose icon…"
        public static let choosePhoto = "Photo…"
        public static let noIcon = "No icon"
        public static let removeImage = "Remove image"
        public static let removeIcon = "Remove icon"
        public static let deleteGroup = "Delete group"
        public static func deleteGroupTitle(_ group: String) -> String { "Delete “\(group)”?" }
        public static let deleteGroupMessage = "Its tasks go back to the top of Recent."
        public static let delete = "Delete"
        public static let collapsed = "collapsed"
        public static let expanded = "expanded"
        public static let imageFailed = "Couldn't set the group's image"
        public static let tooManyGroups = "You have as many groups as you can have."
    }
}
