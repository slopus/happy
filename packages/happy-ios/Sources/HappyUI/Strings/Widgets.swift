import Foundation

extension Strings {
    /// Widgets: their page, their cards in the sidebar and in a chat.
    enum Widgets {
        static var title: String { L.native_widgets_title }
        static var create: String { L.native_widgets_create }
        /// `chief`: the name the Chief of Staff goes by (`Session.chiefName`).
        static func createDetail(chief: String) -> String { L.native_widgets_createDetail(name: chief) }
        static var addToSidebar: String { L.native_widgets_addToSidebar }
        static var removeFromSidebar: String { L.native_widgets_removeFromSidebar }
        static var delete: String { L.native_widgets_delete }
        static var deleteWidget: String { L.native_widgets_deleteWidget }
        static func deleteConfirm(_ name: String) -> String { L.native_widgets_deleteConfirm(name: name) }
        static var deleteBody: String { L.native_widgets_deleteBody }
        static var deleteFailed: String { L.native_widgets_deleteFailed }
        static var loading: String { L.native_widgets_loading }
        static func removed(_ name: String) -> String { name.isEmpty ? L.native_widgets_removed : L.native_widgets_removedNamed(name: name) }
        static var open: String { L.native_widgets_open }
    }
}
