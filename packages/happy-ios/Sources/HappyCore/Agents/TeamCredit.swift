import Foundation

/// What a conversation says and offers once the team's prepaid Happy
/// credits ran out (`Failure.creditsSpent`): only what the server said of
/// this person's permissions and the team's account.
public enum TeamCredit: Equatable, Sendable {
    /// Not a Happy Cloud server, or its permissions aren't read yet.
    case unknown
    /// The person can't pay (`payments.manage`): an owner has to.
    case askOwner
    /// The person can add credit; the account is unread or has none.
    case spent
    /// The team's monthly spending cap is reached, with credit left or
    /// without: more credit wouldn't help until it is raised. The server
    /// sends the same failure for both.
    case capped
    /// The server says the team has credit to spend again.
    case available

    /// `account`: as read since the failure; nil while unread.
    public init(gate: RoleGate, account: PaymentsAccount?) {
        guard case .cloud(let permissions?) = gate else { self = .unknown; return }
        guard permissions.allows(.paymentsManage) else { self = .askOwner; return }
        guard let account else { self = .spent; return }
        self = account.capReached ? .capped : account.hasCredit ? .available : .spent
    }
}

extension PaymentsAccount {
    /// Nothing is left of the monthly spending cap; false without one.
    public var capReached: Bool { cap.map { $0.remaining.minor <= 0 } ?? false }
}

/// A top-up of Happy credits from a conversation, outside onboarding.
public enum TopUp {
    /// The amounts to choose from: the ones the server gave onboarding's
    /// `payment` gate, open or not, else onboarding's standard ones.
    public static func payment(onboarding: Onboarding?, account: PaymentsAccount) -> OnboardingGate.Payment {
        for gate in onboarding?.gates ?? [] { if case .payment(let payment) = gate.kind { return payment } }
        return OnboardingGate.Payment(currency: account.currency, hasCredit: account.hasCredit, hasPaymentMethod: account.hasPaymentMethod)
    }
}

/// `POST /v0/payments/top-ups`: one top-up as the server has it now.
public struct TopUpPage: Equatable, Sendable {
    public enum State: String, Sendable {
        case open, paid
        /// Ended unpaid: Stripe's page expired, or the payment failed.
        case ended
        case unknown
    }

    public var id: String?
    public var state: State
    /// Stripe's page; nil once it was paid or ended.
    public var url: URL?
}
