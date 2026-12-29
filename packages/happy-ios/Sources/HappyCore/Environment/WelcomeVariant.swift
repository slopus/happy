import Foundation

/// The two first screens the mobile onboarding experiment compares, by the names
/// of `mobile-onboarding`'s variants in PostHog and of `welcome_variant`.
public enum WelcomeVariant: String, CaseIterable, Sendable {
    /// The slides over Continue, then Open Happy on your computer.
    case computerFirst = "computer-first"
    /// The slides over the ways to sign in.
    case loginFirst = "login-first"
}

/// The first screen PostHog's `mobile-onboarding` flag gives this install,
/// decided once and kept on the phone for good.
///
/// Only a new install is asked for: `settle` takes the flag's answer as the
/// first launch has it. No answer in time, an opt-out and a variant this
/// build doesn't know are settled too, as outside the experiment, so a
/// later answer never changes what somebody has already seen. Outside it,
/// the first screen is `computerFirst` and its arrival carries no
/// `welcome_variant`.
@MainActor
public final class WelcomeAssignment {
    /// Also a launch argument (`-HappyMobileOnboarding login-first`), which
    /// outranks what is kept.
    public static let key = "HappyMobileOnboarding"
    /// How long a first launch waits for the flag.
    public static let wait: Duration = .seconds(2)
    private static let outside = "none"

    private let flag: FeatureFlag
    private let defaults: UserDefaults
    /// Nothing of an earlier launch was on the phone as this one started.
    private let isNewInstall: Bool

    public init(flag: FeatureFlag = .mobileOnboarding, defaults: UserDefaults = .standard, isNewInstall: Bool) {
        self.flag = flag
        self.defaults = defaults
        self.isNewInstall = isNewInstall
    }

    /// The variant this install is in; nil outside the experiment.
    public var kept: WelcomeVariant? { defaults.string(forKey: Self.key).flatMap(WelcomeVariant.init(rawValue:)) }

    /// A new install whose first screen is still to be decided.
    public var isOpen: Bool { isNewInstall && defaults.string(forKey: Self.key) == nil }

    /// The first screen is about to show, or (`asked` false) someone is
    /// signed in already and it never will: decided, for good.
    public func settle(asked: Bool = true) {
        guard isOpen else { return }
        let answer = asked && flag.isAnswering ? flag.answer?.variant.flatMap(WelcomeVariant.init(rawValue:)) : nil
        defaults.set(answer?.rawValue ?? Self.outside, forKey: Self.key)
    }

    /// The development and preview builds' switch.
    public func choose(_ variant: WelcomeVariant) { defaults.set(variant.rawValue, forKey: Self.key) }
}
