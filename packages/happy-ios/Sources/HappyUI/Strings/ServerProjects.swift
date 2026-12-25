import HappyCore

extension Strings {
    /// A Happy Cloud server's projects (`ServerProject`).
    enum ServerProjects {
        static var title: String { L.native_sidebarRows_projects }
        static var untitled: String { L.native_serverProjects_untitled }
        static var empty: String { L.native_serverProjects_empty }
        static func owner(_ name: String) -> String { L.native_serverProjects_owner(name: name) }
    }
}
