import Foundation
import HappyCore

// Settings › Devices on a Happy Cloud server, worded as desktop's. English
// only, as the rest of V2 is.
extension Strings {
    enum Devices {
        static let title = "Devices"
        static let footer = "Every device signed in to your Happy account, the most recently used first."
        static let loading = "Reading your devices…"
        static let empty = "No devices"
        static let failed = "Couldn’t read your devices."
        static let unavailable = "This server doesn’t list devices."
        static let unsupported = "This server can’t list devices yet."
        static let phone = "Phone"
        static let tablet = "Tablet"
        static let computer = "Computer"
        static let browser = "Browser"
        static let unknown = "Unknown device"
        static let account = "Account"
        static let thisDevice = "This device"
        static let activeNow = "Active now"
        static let yesterday = "Yesterday"
        static func appVersion(_ version: String) -> String { "Happy \(version)" }
        static func minutesAgo(_ minutes: Int) -> String { "\(minutes) min ago" }
        static func hoursAgo(_ hours: Int) -> String { "\(hours) h ago" }
        static func daysAgo(_ days: Int) -> String { "\(days) days ago" }
    }
}
