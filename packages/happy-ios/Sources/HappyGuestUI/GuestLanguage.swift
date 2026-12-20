import Foundation

/// The guest chat's language: the app's own choice when the installed app
/// made one (Settings › Language), else the nearest of the app's languages
/// to the device's, else English. The Clip has only the device's.
enum GuestLanguage {
    static let supported: Set<String> = ["en", "ru", "pl", "es", "it", "pt", "ca", "zh-Hans", "zh-Hant", "ja", "de", "ko", "fr"]

    static var words: any GuestText { guestText(for: current) }

    static var current: String {
        if let chosen = UserDefaults.standard.string(forKey: "happy.appLanguage"), supported.contains(chosen) { return chosen }
        for identifier in Locale.preferredLanguages {
            if let code = nearest(identifier) { return code }
        }
        return "en"
    }

    /// "zh-Hant-TW", "zh-HK" → zh-Hant; "zh-CN" → zh-Hans; "pt-PT" → pt;
    /// "fr-CA" → fr; "de-AT" → de; "ko-KR" → ko.
    static func nearest(_ identifier: String) -> String? {
        let locale = Locale(identifier: identifier)
        guard let language = locale.language.languageCode?.identifier else { return nil }
        if language == "zh" {
            if locale.language.script?.identifier == "Hant" { return "zh-Hant" }
            if locale.language.script?.identifier == "Hans" { return "zh-Hans" }
            return ["TW", "HK", "MO"].contains(locale.language.region?.identifier ?? "") ? "zh-Hant" : "zh-Hans"
        }
        return supported.contains(language) ? language : nil
    }
}
