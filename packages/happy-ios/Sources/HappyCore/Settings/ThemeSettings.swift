import Foundation
import HappyLayout
import HappyWire

/// A theme choice as every level of Happy Theme v1 stores it: `"system"`,
/// `"light"`, `"dark"` or `"custom:<id>"`.
public enum ThemeChoice: Equatable, Hashable, Sendable {
    case system
    case light
    case dark
    case custom(String)

    public init?(_ text: String) {
        switch text {
        case "system": self = .system
        case "light": self = .light
        case "dark": self = .dark
        default:
            guard text.hasPrefix("custom:") else { return nil }
            let id = String(text.dropFirst("custom:".count))
            guard CustomTheme.validID(id) else { return nil }
            self = .custom(id)
        }
    }

    public var rawValue: String {
        switch self {
        case .system: "system"
        case .light: "light"
        case .dark: "dark"
        case .custom(let id): "custom:\(id)"
        }
    }

    /// The phone's own preference for a built-in choice; nil for a custom one.
    public var preference: ThemePreference? {
        switch self {
        case .system: .adaptive
        case .light: .light
        case .dark: .dark
        case .custom: nil
        }
    }

    public init(_ preference: ThemePreference) {
        switch preference {
        case .adaptive: self = .system
        case .light: self = .light
        case .dark: self = .dark
        }
    }
}

/// The person's themes on one server (happy-cluster docs/themes): the
/// library (`ui.themes`), the default (`ui.theme`) and the more specific
/// choices (`ui.theme.overrides`), read tolerantly, so an older app reads a
/// newer library: an unknown role or a bad colour is dropped on its own, a
/// theme with a bad id, name or base is skipped, and a level that is
/// invalid or names a theme the library lacks is passed over.
public struct ThemeSettings: Equatable, Sendable {
    public static let themeKey = "ui.theme"
    public static let libraryKey = "ui.themes"
    public static let overridesKey = "ui.theme.overrides"
    public static let keys = [themeKey, libraryKey, overridesKey]
    /// This app's platform entry, and the one it shares with Android.
    public static let platform = "ios"
    public static let family = "mobile"

    /// Which level decided a device's theme, most specific first.
    public enum Level: Equatable, Sendable {
        /// `devices[<this device>]`.
        case device
        /// `platforms.ios`.
        case platform
        /// `platforms.mobile`.
        case mobile
        /// `ui.theme`.
        case `default`
        /// Nothing usable was set: the system's.
        case fallback
    }

    public struct Resolution: Equatable, Sendable {
        public var choice: ThemeChoice
        public var level: Level
        /// The library's theme when `choice` is custom.
        public var theme: CustomTheme?

        public init(choice: ThemeChoice, level: Level, theme: CustomTheme? = nil) {
            self.choice = choice
            self.level = level
            self.theme = theme
        }
    }

    public var library: [CustomTheme]
    /// The stored values, kept whole so a write changes only its own entry
    /// and passes along what other apps set.
    public var defaultValue: JSONValue?
    public var overrides: JSONValue?

    public init(_ settings: [String: JSONValue]) {
        library = Self.library(settings[Self.libraryKey])
        defaultValue = settings[Self.themeKey]
        overrides = settings[Self.overridesKey]
    }

    /// Whether any of the theme settings differ between `a` and `b`, without
    /// reading either: what a settings stream checks before resolving.
    public static func changed(_ a: [String: JSONValue], _ b: [String: JSONValue]) -> Bool {
        keys.contains { a[$0] != b[$0] }
    }

    public func theme(_ id: String) -> CustomTheme? { library.first { $0.id == id } }

    /// What this device shows: its own entry, then iOS's, then mobile's,
    /// then the default, then the system's.
    public func resolve(device: String?) -> Resolution {
        let levels: [(Level, JSONValue?)] = [
            (.device, device.flatMap { overrides?["devices"]?[$0] }),
            (.platform, overrides?["platforms"]?[Self.platform]),
            (.mobile, overrides?["platforms"]?[Self.family]),
            (.default, defaultValue),
        ]
        for (level, value) in levels {
            if let resolution = usable(value, level: level) { return resolution }
        }
        return Resolution(choice: .system, level: .fallback)
    }

    /// What every other device of the same kind shows without this device's
    /// own entry: what the picker's note names.
    public func resolveWithoutDevice() -> Resolution { resolve(device: nil) }

    /// What `ui.theme` alone resolves to, as desktop shows it when no
    /// platform entry names desktop.
    public func resolveDefault() -> Resolution {
        usable(defaultValue, level: .default) ?? Resolution(choice: .system, level: .fallback)
    }

    private func usable(_ value: JSONValue?, level: Level) -> Resolution? {
        guard let text = value?.stringValue, let choice = ThemeChoice(text) else { return nil }
        if case .custom(let id) = choice {
            guard let theme = theme(id) else { return nil }
            return Resolution(choice: choice, level: level, theme: theme)
        }
        return Resolution(choice: choice, level: level)
    }

    // MARK: Writing

    /// One setting to write: a key and its whole new value.
    public struct Write: Equatable, Sendable {
        public var key: String
        public var value: JSONValue

        public init(key: String, value: JSONValue) {
            self.key = key
            self.value = value
        }
    }

    /// Picking `choice` in the Appearance screen: it goes to the level that
    /// decides this device now (its own entry, else iOS's or mobile's, else
    /// the default). With `onlyThisDevice` it goes to this device's entry.
    public func choosing(_ choice: ThemeChoice, device: String?, onlyThisDevice: Bool) -> Write {
        if onlyThisDevice, let device { return deviceEntry(device, choice) }
        switch resolve(device: device).level {
        case .device: return device.map { deviceEntry($0, choice) } ?? Write(key: Self.themeKey, value: .string(choice.rawValue))
        case .platform: return platformEntry(Self.platform, choice)
        case .mobile: return platformEntry(Self.family, choice)
        case .default, .fallback: return Write(key: Self.themeKey, value: .string(choice.rawValue))
        }
    }

    /// The "Only on this device" switch: on keeps what the device shows now
    /// as its own entry; off removes the entry, so the general choice shows.
    public func onlyThisDevice(_ on: Bool, device: String) -> Write {
        on ? deviceEntry(device, resolve(device: device).choice) : deviceEntry(device, nil)
    }

    private func deviceEntry(_ device: String, _ choice: ThemeChoice?) -> Write {
        Write(key: Self.overridesKey, value: overridesSetting(section: "devices", entry: device, choice))
    }

    private func platformEntry(_ platform: String, _ choice: ThemeChoice) -> Write {
        Write(key: Self.overridesKey, value: overridesSetting(section: "platforms", entry: platform, choice))
    }

    /// `ui.theme.overrides` with one entry set or removed and everything
    /// else as it was.
    private func overridesSetting(section: String, entry: String, _ choice: ThemeChoice?) -> JSONValue {
        var object = overrides?.objectValue ?? [:]
        var entries = object[section]?.objectValue ?? [:]
        entries[entry] = choice.map { .string($0.rawValue) }
        object["version"] = .number(1)
        object[section] = .object(entries)
        for other in ["platforms", "devices"] where object[other]?.objectValue == nil { object[other] = .object([:]) }
        return .object(object)
    }

    // MARK: Reading the library

    /// `{ version: 1, themes: [Theme, …] }`; a theme that can't be read is
    /// skipped, and the first of two with one id is kept.
    static func library(_ value: JSONValue?) -> [CustomTheme] {
        var seen = Set<String>()
        return (value?["themes"]?.arrayValue ?? []).compactMap { item in
            guard let theme = Self.theme(item), seen.insert(theme.id).inserted else { return nil }
            return theme
        }
    }

    /// `theme` as the library stores it.
    public static func json(_ theme: CustomTheme) -> JSONValue {
        .object([
            "id": .string(theme.id), "name": .string(theme.name), "base": .string(theme.base.rawValue),
            "colors": .object(Dictionary(uniqueKeysWithValues: theme.colors.map { ($0.key.rawValue, .string($0.value.hexString)) })),
        ])
    }

    public static func theme(_ value: JSONValue) -> CustomTheme? {
        guard let id = value["id"]?.stringValue, CustomTheme.validID(id),
              let base = value["base"]?.stringValue.flatMap(ThemeBase.init(rawValue:)) else { return nil }
        let name = value["name"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var colors: [ThemeRole: RGBA] = [:]
        for (key, color) in value["colors"]?.objectValue ?? [:] {
            guard let role = ThemeRole(rawValue: key), let hex = color.stringValue, let rgba = RGBA(themeHex: hex) else { continue }
            colors[role] = rgba
        }
        // A missing or overlong name still shows the theme, under its id.
        return CustomTheme(id: id, name: name.isEmpty || name.count > 60 ? id : name, base: base, colors: colors)
    }
}

extension ThemeSettings {
    /// This installation's key in `ui.theme.overrides.devices`: `i-` and the
    /// installation ID it signs in with (`CloudDevice`), as
    /// `GET /v0/me/devices` names it. Nil where it has none.
    public static let deviceKey: String? = CloudDevice.current.deviceId.map { "i-\($0)" }
}
