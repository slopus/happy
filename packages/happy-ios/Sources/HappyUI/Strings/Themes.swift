import HappyCore

extension Strings {
    /// Settings › Appearance's custom themes (Happy Theme v1).
    enum Themes {
        static var onlyThisDevice: String { L.native_themes_onlyThisDevice }
        static var onlyThisDeviceFooter: String { L.native_themes_onlyThisDeviceFooter }
        static func deviceNote(_ name: String) -> String { L.native_themes_deviceNote(name: name) }
        static func iosNote(_ name: String) -> String { L.native_themes_iosNote(name: name) }
        static func mobileNote(_ name: String) -> String { L.native_themes_mobileNote(name: name) }
    }
}
