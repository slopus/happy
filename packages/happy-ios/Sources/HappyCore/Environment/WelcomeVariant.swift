import Foundation

/// One local coin flip per installation, shared by first launch and Add.
/// Assigned synchronously before building the welcome, even with analytics off.
public enum WelcomeVariant: String, CaseIterable, Sendable {
    case classic
    case qrFirst = "qr_first"

    @MainActor
    public static func installed(in defaults: UserDefaults = .standard, draw: () -> Bool = { Bool.random() }) -> Self {
        let key = "HappyWelcomeVariant"
        if let value = defaults.string(forKey: key), let saved = Self(rawValue: value) { return saved }
        let selected: Self = draw() ? .qrFirst : .classic
        defaults.set(selected.rawValue, forKey: key)
        return selected
    }
}
