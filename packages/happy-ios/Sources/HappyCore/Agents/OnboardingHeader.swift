import Foundation

/// Whether onboarding shows its header, home's account switcher (Kirill,
/// 2026-12-15): only with more than one account on the phone, counting
/// the ones signed in and the one being onboarded alike. Every onboarding
/// screen asks this one rule, so they all agree. Android's
/// `showsOnboardingHeader`.
public enum OnboardingHeader {
    /// `accounts`: the accounts the phone has, the one being onboarded
    /// among them once it is added (the walk). `adding`: that account is
    /// not added yet (Connect, pairing, Happy Cloud's sign-in, Your
    /// servers), so it counts as one more.
    public static func shows(accounts: Int, adding: Bool) -> Bool {
        accounts + (adding ? 1 : 0) > 1
    }
}

extension AccountController {
    /// `OnboardingHeader.shows` over the accounts the switcher lists.
    public func showsOnboardingHeader(adding: Bool) -> Bool {
        OnboardingHeader.shows(accounts: accounts.count, adding: adding)
    }
}
