import Foundation

/// `theme-map.ios.json`: for each Happy Theme role, the tokens painted from
/// it and the contract's light and dark defaults, so the theme preview
/// harness paints its iPhone with what this app would use. A token whose
/// own values differ from the role's carries them.
///
/// ```json
/// { "version": 1, "platform": "ios", "roles": { "<role>": {
///     "tokens": ["Palette.background", { "name": "Palette.cardFill", "light": "#ffffff", "dark": "#212121" }],
///     "light": "#rrggbb", "dark": "#rrggbb" } } }
/// ```
public enum ThemeMap {
    /// One role's contract defaults, from `happy-theme-v1.json`.
    public struct Defaults: Equatable, Sendable {
        public var light: String
        public var dark: String

        public init(light: String, dark: String) {
            self.light = light
            self.dark = dark
        }
    }

    /// Each role's defaults from the contract file's `roles`.
    public static func defaults(contract: Data) throws -> [ThemeRole: Defaults] {
        let object = try JSONSerialization.jsonObject(with: contract) as? [String: Any]
        var defaults: [ThemeRole: Defaults] = [:]
        for entry in object?["roles"] as? [[String: Any]] ?? [] {
            guard let name = entry["role"] as? String, let role = ThemeRole(rawValue: name),
                  let light = entry["light"] as? String, let dark = entry["dark"] as? String else { continue }
            defaults[role] = Defaults(light: light.lowercased(), dark: dark.lowercased())
        }
        return defaults
    }

    /// The file's text, keys and tokens in a fixed order, so it changes
    /// only when a token or role does.
    public static func export(tokens: [(name: String, token: ColorToken)] = ThemeTokens.all, defaults: [ThemeRole: Defaults]) -> String {
        var lines = ["{", "  \"version\": 1,", "  \"platform\": \"ios\",", "  \"roles\": {"]
        let roles = ThemeRole.allCases.sorted { $0.rawValue < $1.rawValue }
        for (index, role) in roles.enumerated() {
            let fallback = Defaults(light: "#000000", dark: "#000000")
            let own = defaults[role] ?? fallback
            let used = tokens.filter { $0.token.role == role }.sorted { $0.name < $1.name }
            let entries = used.map { name, token -> String in
                let light = token.light.hexString, dark = token.dark.hexString
                if light == own.light && dark == own.dark { return "\"\(name)\"" }
                return "{ \"name\": \"\(name)\", \"light\": \"\(light)\", \"dark\": \"\(dark)\" }"
            }
            lines.append("    \"\(role.rawValue)\": {")
            if entries.isEmpty {
                lines.append("      \"tokens\": [],")
            } else {
                lines.append("      \"tokens\": [")
                lines += entries.enumerated().map { "        " + $1 + ($0 == entries.count - 1 ? "" : ",") }
                lines.append("      ],")
            }
            lines.append("      \"light\": \"\(own.light)\",")
            lines.append("      \"dark\": \"\(own.dark)\"")
            lines.append("    }" + (index == roles.count - 1 ? "" : ","))
        }
        lines += ["  }", "}", ""]
        return lines.joined(separator: "\n")
    }
}
