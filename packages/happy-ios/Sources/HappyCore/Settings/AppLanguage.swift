import Foundation

/// The languages happy-app ships (text/_all.ts `SUPPORTED_LANGUAGES`), for
/// Settings › Language. The choice is this phone's own (`deviceChoice`),
/// and synced as the account's `preferredLanguage` so happy-app on other
/// devices follows it; a phone that never chose follows the account's.
public enum AppLanguage {
    public struct Language: Equatable, Sendable {
        public var code: String
        public var nativeName: String
    }

    public static let supported: [Language] = [
        Language(code: "en", nativeName: "English"),
        Language(code: "ru", nativeName: "Русский"),
        Language(code: "pl", nativeName: "Polski"),
        Language(code: "es", nativeName: "Español"),
        Language(code: "it", nativeName: "Italiano"),
        Language(code: "pt", nativeName: "Português"),
        Language(code: "ca", nativeName: "Català"),
        Language(code: "zh-Hans", nativeName: "中文(简体)"),
        Language(code: "zh-Hant", nativeName: "中文(繁體)"),
        Language(code: "ja", nativeName: "日本語"),
        Language(code: "de", nativeName: "Deutsch"),
        Language(code: "ko", nativeName: "한국어"),
        Language(code: "fr", nativeName: "Français"),
    ]

    public static func nativeName(_ code: String) -> String? {
        supported.first { $0.code == code }?.nativeName
    }

    /// The language System speaks on this device, by name: the nearest
    /// of `supported` to the device's languages (`resolve`).
    public static func detectedName(deviceLanguages: [String]) -> String {
        nativeName(resolve(preferred: nil, deviceLanguages: deviceLanguages)) ?? nativeName("en")!
    }

    /// Where this phone's choice is kept (UserDefaults): a code of
    /// `supported`, or `systemChoice`. The guest chat reads it too.
    public static let deviceChoiceKey = "happy.appLanguage"
    /// The stored choice of System: the device's languages, whatever the
    /// account prefers.
    public static let systemChoice = "system"

    /// This phone's choice: a code, `systemChoice`, or nil when it never
    /// chose.
    public static func deviceChoice(_ defaults: UserDefaults = .standard) -> String? {
        defaults.string(forKey: deviceChoiceKey)
    }

    public static func setDeviceChoice(_ code: String?, _ defaults: UserDefaults = .standard) {
        defaults.set(code ?? systemChoice, forKey: deviceChoiceKey)
    }

    /// The language chosen for these screens, or nil for System: this
    /// phone's choice when it made one, else the account's.
    public static func preferred(deviceChoice: String?, account: String?) -> String? {
        if let deviceChoice { return selection(deviceChoice) }
        return selection(account)
    }

    /// The selected code, or nil for Automatic. An unknown stored code reads
    /// as Automatic.
    public static func selection(_ preferred: String?) -> String? {
        guard let preferred, nativeName(preferred) != nil else { return nil }
        return preferred
    }

    /// The catalog the app speaks (text/index.ts at launch): the preferred
    /// language when it is one of `supported`, else the first device
    /// language that is, Chinese by its script (Traditional for `Hant`,
    /// Simplified otherwise), else English. Device languages are BCP 47 tags
    /// such as `Locale.preferredLanguages` gives (`zh-Hant-TW`, `pt-BR`).
    public static func resolve(preferred: String?, deviceLanguages: [String]) -> String {
        if let preferred, nativeName(preferred) != nil { return preferred }
        for tag in deviceLanguages {
            let parts = tag.split(whereSeparator: { $0 == "-" || $0 == "_" })
            guard let first = parts.first, !first.isEmpty else { continue }
            let language = first.lowercased()
            if language == "zh" {
                // expo-localization's `languageScriptCode`: the tag's
                // four-letter subtag.
                // Without one, the region: Taiwan, Hong Kong and Macao write
                // Traditional.
                let script = parts.dropFirst().first { $0.count == 4 }?.capitalized
                if let script { return script == "Hant" ? "zh-Hant" : "zh-Hans" }
                let region = parts.dropFirst().first { $0.count == 2 }?.uppercased()
                return ["TW", "HK", "MO"].contains(region ?? "") ? "zh-Hant" : "zh-Hans"
            }
            if nativeName(language) != nil { return language }
        }
        return "en"
    }

    /// appearance.tsx `getLanguageDisplayText`.
    public static func displayText(preferred: String?, deviceLanguages: [String], automatic: String) -> String {
        guard let preferred else {
            return "\(automatic) (\(detectedName(deviceLanguages: deviceLanguages)))"
        }
        return nativeName(preferred) ?? automatic
    }
}
