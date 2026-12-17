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
        static let newSubfolder = "New Subfolder"
        static let newSubfolderTitle = "New Subfolder"
        static let moveTo = "Move to…"
        static func moveTitle(_ name: String) -> String { "Move “\(name)”" }
        static let topLevel = "Top Level"
        static let topLevelDetail = "Keeps who it is shared with"
        static func moveUnderTitle(_ name: String) -> String { "Move “\(name)” into another folder?" }
        static let moveUnderMessage = "It takes that folder’s sharing: whoever sees that folder sees it and what is in it."
        static let move = "Move"
        static let deleteSubfolderMessage = "What is in it, and in the folders under it, goes back where it was, for everyone who sees it."
        static let tooDeep = "Folders nest at most 8 deep."
        static let treeFull = "This folder tree holds as many folders as it can."
        static let inherited = "A subfolder is shared as the folder it is in."
        static let emoji = "Emoji"
        static let icons = "Icons"
        static let anyEmoji = "Any emoji"
    }
}
