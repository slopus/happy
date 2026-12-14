import Foundation

extension Onboarding {
    /// The server's view of this session. Only `none` lets a phone walk
    /// its steps and finish locally. The existence of a connection says
    /// nothing about whether it works or satisfies the inference gate.
    public struct DesktopHandoff: Decodable, Equatable, Sendable {
        public enum State: String, Decodable, Sendable { case none, pending, waiting, desktop, paired, complete }
        public var state: State
        public var required: Bool
        public var expiresAt: Double?
        public var handoffId: String?

        public var waiting: Bool { state == .pending || state == .waiting }
        public var expiry: Date? {
            state == .pending ? expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) } : nil
        }
    }

    public static let computerGate = "continueOnComputer"

    /// A handoff replaces the walk, even when the last blocking gate
    /// turned done. The desktop still has to finish onboarding. An idle
    /// walk keeps its final pairing step when the last server gate closes.
    public func computerStep(signedIn: Bool = false, walking: Bool = false) -> Onboarding {
        guard let handoff = desktopHandoff else { return oldComputerStep(signedIn: signedIn) }
        var shaped = self
        if handoff.waiting {
            shaped.finished = false
            shaped.gates = [OnboardingGate(id: Self.setupGate, requirement: .required, kind: .setup)]
        } else if handoff.state != .none {
            // Already complete, or a target session. Neither is a source.
            shaped.finished = true
            shaped.gates = []
        } else if handoff.required || !finished || walking {
            shaped.finished = false
            shaped.gates.append(OnboardingGate(id: Self.computerGate, requirement: handoff.required ? .required : .optional,
                                                kind: .computerSignIn(linked: !handoff.required)))
        }
        return shaped
    }

    /// Servers without desktop handoffs still put the step after AI and
    /// Tools and rely on the old local mark when the computer signs in.
    private func oldComputerStep(signedIn: Bool) -> Onboarding {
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
