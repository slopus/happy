import Foundation

extension Strings {
    enum ServerSettings {
        static var title: String { L.native_serverSettings_title }
        static var general: String { L.cloudSettings_general }
        static let happyMcp = "Happy MCP" // localization: ignore (product name)
        static var happyMcpFooter: String { L.cloudSettings_happyMcpFooter }
        static var readReceipts: String { L.native_serverSettings_readReceipts }
        static var readReceiptsFooter: String { L.native_serverSettings_readReceiptsFooter }
        static var keepReadTimes: String { L.native_serverSettings_keepReadTimes }
        static var keepReadTimesFooter: String { L.native_serverSettings_keepReadTimesFooter }
        static var readTimesUpTo: String { L.native_serverSettings_readTimesUpTo }
        static var readTimesUpToFooter: String { L.native_serverSettings_readTimesUpToFooter }
        static var dontKeep: String { L.native_serverSettings_dontKeep }
        static var oneYear: String { L.native_serverSettings_oneYear }
        static var byDefault: String { L.native_serverSettings_byDefault }
        static var couldNotSave: String { L.native_serverSettings_couldNotSave }
        static func days(_ count: Int) -> String { L.native_serverSettings_days(count: count) }
        static func members(_ count: Int) -> String { L.native_serverSettings_members(count: count) }
    }
}
