import Foundation

extension Strings {
    /// Widgets: their page, their cards in the sidebar and in a chat.
    enum Widgets {
        static let title = "Widgets"
        static let create = "Create a widget"
        static let createDetail = "Ask your Chief of Staff to make a widget: a live card for anything you want to keep an eye on"
        static let addToSidebar = "Add to sidebar"
        static let removeFromSidebar = "Remove from sidebar"
        static let delete = "Delete"
        static let deleteWidget = "Delete widget"
        static func deleteConfirm(_ name: String) -> String { "Delete \u{201C}\(name)\u{201D}?" }
        static let deleteBody = "It goes for everyone on the server, from every sidebar too."
        static let deleteFailed = "Couldn't delete the widget"
        static let loading = "Loading widget…"
        static func removed(_ name: String) -> String { name.isEmpty ? "Widget removed" : "Widget removed: \(name)" }
        static let open = "Open in Widgets"
    }
}
