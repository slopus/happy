import Foundation

/// Whether a server's onboarding walk shows its header, home's account
/// switcher (Kirill, 2026-12-15): only with more than one account on the
/// phone, the one being onboarded among them. The walk's steps and its
/// cover ask this one rule, so they agree. The flow up to the server
/// being created (Connect, pairing, Happy Cloud's sign-in, Your servers,
/// Create) is a modal with no header, ever. Android's
/// `showsOnboardingHeader`.
public enum OnboardingHeader {
    /// `accounts`: the accounts the phone has, the onboarded one included.
    public static func shows(accounts: Int) -> Bool {
        accounts > 1
    }
}

extension AccountController {
    /// `OnboardingHeader.shows` over the accounts the switcher lists.
    public var showsOnboardingHeader: Bool {
        OnboardingHeader.shows(accounts: accounts.count)
    }
}
