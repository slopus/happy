import HappyCore

extension Strings {
    /// Settings › Appearance's custom themes (Happy Theme v1).
    enum Themes {
        static var onlyThisDevice: String { localized("native.themes.onlyThisDevice", "Only on This Device") }
        static var onlyThisDeviceFooter: String { localized("native.themes.onlyThisDeviceFooter", "Keep this theme on this device only. Your other devices keep theirs.") }
        static func deviceNote(_ name: String) -> String { localized("native.themes.deviceNote", ["name": .text(name)], "This device has its own theme. Without it, it would show \(name).") }
        static func iosNote(_ name: String) -> String { localized("native.themes.iosNote", ["name": .text(name)], "Chosen for iPhone and iPad. Elsewhere the default is \(name).") }
        static func mobileNote(_ name: String) -> String { localized("native.themes.mobileNote", ["name": .text(name)], "Chosen for phones and tablets. Elsewhere the default is \(name).") }
    }
}
