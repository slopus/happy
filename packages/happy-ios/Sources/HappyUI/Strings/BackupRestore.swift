import Foundation

extension Strings {
    // A Happy CLI account's Account and Backup & Restore pages in Settings.
    enum BackupRestore {
        static var title: String { L.native_backupRestore_title }
        static var showKey: String { L.native_backupRestore_showKey }
        static var hideKey: String { L.native_backupRestore_hideKey }
        static var copyKey: String { L.native_backupRestore_copyKey }
        static var linkFooter: String { L.native_backupRestore_linkFooter }
        static var restore: String { AccountKind.restoreAnotherCLIAccount }
        static var restoreFooter: String { AccountKind.restoreAnotherFooter }
        static var madeForComputer: String { L.native_backupRestore_madeForComputer }
        static var copyID: String { L.native_backupRestore_copyID }
        static var username: String { L.native_backupRestore_username }
        static var server: String { L.native_backupRestore_server }
        static let defaultServer = "Happy Cloud"
    }
}
