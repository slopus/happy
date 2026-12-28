import Foundation

/// The four welcomes the mobile welcome experiment compares, by the names
/// of `mobile-welcome`'s variants in PostHog and of `welcome_variant`.
public enum WelcomeVariant: String, CaseIterable, Sendable {
    /// The slides over the Self Hosted / Cloud toggle.
    case toggle
    /// The slides over Continue and Scan QR code, then the computer.
    case computerFirst = "computer-first"
    /// The same, with an account before the computer.
    case accountFirstThenComputer = "account-first-then-computer"
    /// The slides over the ways to sign in and Scan QR code, then the computer.
    case loginFirst = "login-first"
}

/// The welcome PostHog's `mobile-welcome` flag gives this install, shared
/// by first launch and Add. Its last answer is kept on the phone, so the
/// same welcome is there at once on every launch and without a network; a
/// new answer replaces it for the next one. The flag off, a variant this
/// build doesn't know, and an opt-out leave nothing kept.
///
/// With none, the welcome is the toggle and the install isn't in the
/// experiment: its arrival carries no `welcome_variant`.
@MainActor
public final class WelcomeAssignment {
    /// Also a launch argument (`-HappyWelcomeVariant computer-first`), which
    /// outranks what is kept.
    static let key = "HappyWelcomeVariant"
    /// How long a first launch waits for the flag before it goes on without.
    public static let wait: Duration = .seconds(2)

    private let flag: FeatureFlag
    private let defaults: UserDefaults
    private var observation: AccountsObservation?

    public init(flag: FeatureFlag = .mobileWelcome, defaults: UserDefaults = .standard) {
        self.flag = flag
        self.defaults = defaults
        observation = flag.observe { [weak self] in self?.flagChanged() }
    }

    /// The flag's last answer; nil for none, or none of the four.
    public var kept: WelcomeVariant? { defaults.string(forKey: Self.key).flatMap(WelcomeVariant.init(rawValue:)) }

    private func flagChanged() {
        // It stopped counting: analytics went off, and its answer goes too.
        guard flag.isAnswering else { return defaults.removeObject(forKey: Self.key) }
        guard let answer = flag.answer else { return }
        if let variant = answer.variant.flatMap(WelcomeVariant.init(rawValue:)) {
            defaults.set(variant.rawValue, forKey: Self.key)
        } else {
            defaults.removeObject(forKey: Self.key)
        }
    }
}
