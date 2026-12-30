import Foundation

// The new sidebar's words, as desktop says them (`sidebarLayoutSections`,
// `SidebarSpaceBar`).
extension Strings {
    enum SidebarArrangement {
        static var pin: String { L.native_sidebarArrangement_pin }
        static var pinAsIcon: String { L.native_sidebarArrangement_pinAsIcon }
        static var pinAsAvatar: String { L.native_sidebarArrangement_pinAsAvatar }
        static var unpin: String { L.native_sidebarArrangement_unpin }
        static var separate: String { L.native_sidebarArrangement_separate }
        static var remove: String { L.native_sidebarArrangement_remove }
        static var removeList: String { L.native_sidebarArrangement_removeList }
        static var removeIcons: String { L.native_sidebarArrangement_removeIcons }
        static var spaces: String { L.native_sidebarArrangement_spaces }
        static var newSpace: String { L.native_sidebarArrangement_newSpace }
        static var rename: String { L.native_sidebarArrangement_rename }
        static var addList: String { L.native_sidebarArrangement_addList }
        static var addIcons: String { L.native_sidebarArrangement_addIcons }
        static var addAvatars: String { L.native_sidebarArrangement_addAvatars }
        static var delete: String { L.native_sidebarArrangement_delete }
        static var name: String { L.native_sidebarArrangement_name }
        static var save: String { L.native_sidebarArrangement_save }
        static func deleteConfirm(_ name: String) -> String { L.native_sidebarArrangement_deleteConfirm(name: name) }
        static var deleteBody: String { L.native_sidebarArrangement_deleteBody }
        static var deleteBodyLinks: String { L.native_sidebarArrangement_deleteBodyLinks }
        static var addToFolder: String { L.native_sidebarArrangement_addToFolder }
        static var moveToFolder: String { L.native_sidebarArrangement_moveToFolder }
        static var newFolder: String { L.native_sidebarArrangement_newFolder }
        static var renameFolder: String { L.native_sidebarArrangement_renameFolder }
        static var ungroup: String { L.native_sidebarArrangement_ungroup }
        static var removeFromFolder: String { L.native_sidebarArrangement_removeFromFolder }
        static var create: String { L.common_create }
        static var shareFolder: String { L.native_sidebarArrangement_shareFolder }
    }
}
