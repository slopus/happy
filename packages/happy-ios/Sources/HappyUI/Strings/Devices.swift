import Foundation
import HappyCore

// Settings › Devices on a Happy Cloud server, worded as desktop's. English
// only, as the rest of V2 is.
extension Strings {
    enum Devices {
        static var title: String { L.native_devices_title }
        static var footer: String { L.native_devices_footer }
        static var loading: String { L.native_devices_loading }
        static var empty: String { L.native_devices_empty }
        static var failed: String { L.native_devices_failed }
        static var unavailable: String { L.native_devices_unavailable }
        static var unsupported: String { L.native_devices_unsupported }
        static var phone: String { L.native_devices_phone }
        static var tablet: String { L.native_devices_tablet }
        static var computer: String { L.native_devices_computer }
        static var browser: String { L.native_devices_browser }
        static var unknown: String { L.native_devices_unknown }
        static var account: String { L.native_devices_account }
        static var thisDevice: String { L.native_devices_thisDevice }
        static var activeNow: String { L.native_devices_activeNow }
        static var yesterday: String { L.native_devices_yesterday }
        static func appVersion(_ version: String) -> String { "Happy \(version)" }
        static func minutesAgo(_ minutes: Int) -> String { L.native_devices_minutesAgo(minutes: minutes) }
        static func hoursAgo(_ hours: Int) -> String { L.native_devices_hoursAgo(hours: hours) }
        static func daysAgo(_ days: Int) -> String { L.native_devices_daysAgo(days: days) }
    }
}
