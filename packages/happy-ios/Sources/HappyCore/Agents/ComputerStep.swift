import Foundation

/// Continue on your computer: a step of a Happy Cloud server's onboarding
/// made on the phone, never read from the server, right after its AI and
/// Tools steps. The person gets Happy on their computer and signs it in to
/// the server from here (`ComputerSignIn`). It replaces handing the
/// server's setup to the computer (`SetupWait` is a pairing's alone now).
///
/// - Nothing linked for AI on the server yet: required, with no Skip; AI
///   is then set up on the computer, so once the computer is signed in
///   the phone passes over AI (`Onboarding.computerStep(signedIn:)`).
/// - AI linked: optional, and Skip for now goes on as before.
/// - A server with no AI step (one from before gates, or onboarding
///   finished) has no such step.
///
/// Signing the computer in is kept per server on this phone
/// (`OnboardingCache.computerSignedIn`); a skip lasts the walk.
extension Onboarding {
    /// The step's gate, made here.
    public static let computerGate = "continueOnComputer"

    /// The server's onboarding with Continue on your computer in place:
    /// open after the AI and Tools steps, or done once the computer was
    /// signed in, when AI is the computer's to set up and is passed over.
    public func computerStep(signedIn: Bool) -> Onboarding {
        guard !legacy, gate(Self.computerGate) == nil, let ai = gates.firstIndex(where: { if case .inference = $0.kind { true } else { false } }) else { return self }
        var shaped = self
        let linked = Self.linked(gates[ai])
        let at = (gates.lastIndex { if case .plugins = $0.kind { true } else { false } }).map { max($0, ai) } ?? ai
        let step = signedIn
            ? OnboardingGate(id: Self.computerGate, scope: .member, requirement: .optional, status: .done, kind: .computerSignIn(linked: linked))
            : OnboardingGate(id: Self.computerGate, scope: .member, requirement: linked ? .optional : .required, status: .open, kind: .computerSignIn(linked: linked))
        shaped.gates.insert(step, at: at + 1)
        // Signed in with nothing linked: the computer sets AI up.
        if signedIn, !linked { shaped.gates.remove(at: ai) }
        return shaped
    }

    /// Whether the server has an AI provider linked: the gate is done, or
    /// lists a connection.
    static func linked(_ gate: OnboardingGate) -> Bool {
        guard case .inference(let inference) = gate.kind else { return false }
        return gate.status == .done || !inference.connected.isEmpty
    }
}

extension OnboardingCache {
    private static let computersKey = "happy.onboarding.computer-signed-in.v1"

    /// Whether a computer was signed in to `server` from its onboarding on
    /// this phone (Continue on your computer).
    public static func computerSignedIn(_ server: String) -> Bool {
        (UserDefaults.standard.stringArray(forKey: computersKey) ?? []).contains(server)
    }

    public static func keepComputerSignedIn(_ server: String) {
        var kept = UserDefaults.standard.stringArray(forKey: computersKey) ?? []
        guard !kept.contains(server) else { return }
        kept.append(server)
        UserDefaults.standard.set(kept, forKey: computersKey)
    }
}
