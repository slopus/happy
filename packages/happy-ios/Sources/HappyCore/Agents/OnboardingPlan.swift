import Foundation

/// Where a Happy Cloud server's onboarding stands on a phone: desktop's flow
/// (happy-desktop `happyAgentOnboardingFlowDerive`,
/// happyAgentOnboardingGates.ts) over the gates a phone shows, so the steps
/// and their order are desktop's. A phone passes over what is only
/// done on a computer, and what it does by being here (`passesOver`:
/// adding a computer, getting the app): never a step, never waited on.
///
/// The gate on screen stays there after it turns done until the person
/// continues (`pinned`), so a step finished in the background still says so
/// before it goes; `passed` is what they have left behind on this walk.
public struct OnboardingPlan: Equatable, Sendable {
    /// What the person can do about the gate on screen.
    public enum Stance: Equatable, Sendable {
        /// Act on it.
        case act
        /// It holds them back, and only someone else can complete it.
        case waitForAdmin
        /// It holds them back, and only a newer app can show it.
        case update
        /// The server can't evaluate it yet.
        case unavailable
    }

    /// The gates a phone shows, in the server's order.
    public var gates: [OnboardingGate]
    /// The steps the progress bar counts, in the server's order: every gate
    /// the person can stand on, finished or not, so it is the same after a
    /// restart as before.
    public var sequence: [String]
    /// The gate on screen; nil once nothing is left to show.
    public var current: OnboardingGate?
    public var stance: Stance?
    /// A required step is still open, so the server refuses work until it
    /// is done: setup can't be put away for later.
    public var blocked: Bool
    /// The owners' names, for someone waiting on one of them.
    public var owners: [String]
    /// Read from a server without gates (`Onboarding.legacy`): never
    /// completed (`completeOnboarding`).
    public var legacy: Bool

    public init(_ onboarding: Onboarding, passed: Set<String> = [], pinned: String? = nil) {
        let gates = onboarding.gates.filter { !Self.passesOver($0) }
        self.gates = gates
        legacy = onboarding.legacy
        owners = onboarding.owners.compactMap { $0.name?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        blocked = gates.contains(where: \.blocking)
        // A server that says nothing is left shows nothing new; the gate on
        // screen still stays until the person leaves it. A gate that blocks
        // shows whether or not it was passed: the server decides.
        let current = gates.first { $0.id == pinned }
            ?? (onboarding.finished ? nil : gates.first { Self.shown($0) && !passed.contains($0.id) } ?? gates.first(where: \.blocking))
        self.current = current
        sequence = gates.filter { Self.stop($0) || $0.id == current?.id }.map(\.id)
        stance = current.map(Self.stance)
    }

    /// Done on a computer, so a phone never shows or waits on it: adding a
    /// computer. Getting the app is done by this phone itself; Turn on
    /// notifications is its own gate.
    ///
    /// Both payment gates are steps here, in every storefront. Phones used
    /// to pass over them under App Store guideline 3.1.1. Steve decided on
    /// 2026-12-15 that Cloud onboarding asks owners, optionally, to put a
    /// card on file through Stripe (`paymentMethod`), with credit for doing
    /// so (the `card-bonus` promotion), and on 2026-12-16 that it shows
    /// the top-up too (`payment`: Add credit, paid through Stripe's page,
    /// required while the team runs on Happy Inference with no credit),
    /// accepting the review risk under 3.1.1 for both. Billing only manages
    /// renewals from existing server credit (`BillingViewController`).
    public static func passesOver(_ gate: OnboardingGate) -> Bool {
        switch gate.kind {
        // The app: this phone reports itself as it signs in (`AgentConnections.reportEnvironment`).
        case .computer, .mobileApp: true
        default: false
        }
    }

    /// Whether the person can stand on this gate: one that holds them back
    /// always is; otherwise one they can act on and the server can tell. An
    /// optional gate this app doesn't know is not.
    static func stop(_ gate: OnboardingGate) -> Bool {
        if gate.blocking { return true }
        if gate.kind == .unknown { return false }
        return gate.canComplete && gate.status != .unavailable
    }

    /// Whether the flow puts it in front of the person on its own: it holds
    /// them back, or it is still open.
    static func shown(_ gate: OnboardingGate) -> Bool {
        stop(gate) && (gate.blocking || gate.status == .open)
    }

    static func stance(_ gate: OnboardingGate) -> Stance {
        if gate.kind == .unknown { return .update }
        if gate.status == .unavailable { return .unavailable }
        if !gate.canComplete && gate.status != .done { return .waitForAdmin }
        return .act
    }

    /// The gate on screen is done or skipped: Continue leaves it.
    public var currentDone: Bool {
        current.map { $0.status == .done || $0.status == .skipped } ?? false
    }

    /// Skip for now: an optional gate still open that the person can do.
    public var skippable: Bool {
        guard let current else { return false }
        return current.requirement == .optional && current.status == .open && current.canComplete
    }

    /// How far along the steps are, from 0 to 1: the ones done or skipped.
    public var progress: Double {
        guard !sequence.isEmpty else { return 1 }
        let done = gates.filter { sequence.contains($0.id) && ($0.status == .done || $0.status == .skipped) }.count
        return Double(done) / Double(sequence.count)
    }
}
