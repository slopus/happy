import Foundation
import HappyCore

/// The words as their sources write them, for tests that hold each
/// language's words against English and against what the generated
/// catalogs say: this app's own (`Localization/<language>.json`) and
/// happy-app's shared catalogs (`packages/happy-i18n/translations`).
enum LocalizationSources {
    private static let package = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    static func nativeEntries(_ code: String) throws -> [String: Any] {
        let url = package.appendingPathComponent("Localization/\(code).json")
        return try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] ?? [:]
    }

    /// This app's own words by language, then key: a word's template as
    /// written (`t` for one with typed parameters), and a word a language
    /// counts by its `other` form (`many` where it has none).
    static let native: [String: [String: String]] = Dictionary(uniqueKeysWithValues: AppLanguage.supported.map { language in
        let json = (try? nativeEntries(language.code)) ?? [:]
        let words = json.compactMapValues { value -> String? in
            if let text = value as? String { return text }
            guard let fields = value as? [String: Any] else { return nil }
            let forms = fields["t"] as? [String: Any] ?? fields
            return fields["t"] as? String ?? forms["other"] as? String ?? forms["many"] as? String
        }
        return (language.code, words)
    })

    /// `native`'s words whose keys start with `prefix`, by language.
    static func native(prefix: String) -> [String: [String: String]] {
        native.mapValues { $0.filter { $0.key.hasPrefix(prefix) } }
    }

    /// Each shared catalog's JSON as written, by language code.
    static let shared: [(code: String, json: String)] = AppLanguage.supported.map { language in
        let url = package.appendingPathComponent("../happy-i18n/translations/\(language.code).json").standardizedFileURL
        return (language.code, (try? String(contentsOf: url, encoding: .utf8)) ?? "")
    }
}
