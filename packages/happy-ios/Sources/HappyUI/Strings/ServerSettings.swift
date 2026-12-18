import Foundation

// The server's own settings, in desktop's Settings › Administration words.
// English only, as desktop is.
extension Strings {
    enum ServerSettings {
        static let title = "Server"
        static let readReceipts = "Read receipts"
        static let readReceiptsFooter = "Show people when their messages were read, by the agent or by others. Off, every message shows one tick."
        static let keepReadTimes = "Keep read times"
        static let keepReadTimesFooter = "How long the time someone read a message is kept. Older reads still count; only their time goes."
        static let readTimesUpTo = "Read times in conversations up to"
        static let readTimesUpToFooter = "Larger conversations show who read a message, but not when."
        static let dontKeep = "Don't keep"
        static let oneYear = "1 year"
        static let byDefault = " (default)"
        static let couldNotSave = "Couldn’t save the setting"
        static func days(_ count: Int) -> String { count == 1 ? "1 day" : "\(count) days" }
        static func members(_ count: Int) -> String { count == 1 ? "1 member" : "\(count.formatted()) members" }
    }
}
