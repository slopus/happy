import Foundation

/// One uniform local draw per installation, shared by first launch and Add.
/// Assigned synchronously before building the welcome, even with analytics off.
public enum WelcomeVariant: String, CaseIterable, Sendable {
    case classic
    case qrFirst = "qr_first"
    case authFirst = "auth_first"
    case authMenu = "auth_menu"
    case authRequired = "auth_required"

    public enum SkipPolicy: Sendable { case button, menu, required }

    public var signIn: SkipPolicy? {
        switch self {
        case .classic, .qrFirst: nil
        case .authFirst: .button
        case .authMenu: .menu
        case .authRequired: .required
        }
    }

    @MainActor
    public static func installed(in defaults: UserDefaults = .standard, draw: () -> Self = { Self.allCases.randomElement()! }) -> Self {
        let key = "HappyWelcomeVariant"
        if let value = defaults.string(forKey: key), let saved = Self(rawValue: value) { return saved }
        let selected = draw()
        defaults.set(selected.rawValue, forKey: key)
        return selected
    }
}
