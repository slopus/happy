import Foundation
import HappyCore

extension Strings {
    /// What a sidebar heading's "+" says to VoiceOver (`Row.add`).
    enum SectionAdd {
        static func label(_ add: HappyCore.SectionAdd, in row: Row? = nil) -> String {
            switch add {
            case .folderItems: "Add Items to \(row?.label ?? "Folder")"
            case .bot: "New Bot"
            case .task: "New Task"
            case .channel: "Add Channels"
            case .directMessage: "New Message"
            case .folder: "New Folder"
            case .page: "New Page"
            }
        }
    }

    /// Folders (`HomeFolders`).
    enum Folders {
        static let newFolder = "New Folder"
        static let newFolderTitle = "New Folder"
        static let name = "Name"
        static let create = "Create"
        static let cancel = "Cancel"
        static let save = "Save"
        static let rename = "Rename"
        static let renameTitle = "Rename Folder"
        static let changeIcon = "Change Icon"
        static let removeIcon = "Remove Icon"
        static let share = "Share"
        static let onlyMe = "Only Me"
        static let everyone = "Everyone"
        static let choosePeople = "Choose People…"
        static let delete = "Delete"
        static let deleteFolder = "Delete Folder"
        static func deleteTitle(_ name: String) -> String { "Delete “\(name)”?" }
        static let deleteMessage = "What is in it goes back where it was, for everyone who sees it."
        static let addToFolder = "Add to Folder"
        static let moveToFolder = "Move to Folder"
        static func removeFrom(_ name: String) -> String { "Remove from \(name)" }
        static func addTo(_ name: String) -> String { "Add Items to \(name)" }
        static let added = "In Folder"
        static let nothingToAdd = "Everything is already in this folder."
        static let shared = "shared"
        static let tooMany = "You have as many folders as you can make."
        static let failed = "Couldn’t change the folder"
        static let imageFailed = "Couldn’t set the folder’s picture"
        static let chooseIcon = "Folder Icon"
        static let tasks = "Tasks"
        static let bots = "Bots"
        static let channels = "Channels"
    }
}
