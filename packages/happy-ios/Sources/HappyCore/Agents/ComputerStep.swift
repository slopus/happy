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
        /// Only the approving session sees this, after optional redemption
        /// and until the phone's completion has been durably recorded.
        public var pairRedeemed: Bool?
        /// Opaque proof that a skip or completion belongs to this login.
        /// Stays stable through a token refresh. Never stored on the phone.
        public var sessionBinding: String?
        /// The server's word that this person has Happy Desktop signed in
        /// to it; nil from a server that doesn't say.
        public var desktop: Bool?

        static func validBinding(_ binding: String) -> Bool {
            binding.utf8.count == 43 && binding.allSatisfy {
                $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_")
            }
        }

        public var waiting: Bool { state == .pending || state == .waiting }
        public var expiry: Date? {
            state == .pending ? expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) } : nil
        }
    }

    public static let computerGate = "continueOnComputer"

    /// An interrupted optional approval can finish without another scan.
    /// Even a gate this phone cannot show can now block the person.
    public var canFinishOnPhone: Bool {
        guard let handoff = desktopHandoff, handoff.state == .none, !handoff.required else { return false }
        return blocking.isEmpty && !gates.contains(where: \.blocking)
    }

    var recoverPair: Bool { desktopHandoff?.pairRedeemed == true && canFinishOnPhone }

    /// The person already has a computer: Happy Desktop signed in to this
    /// server, as the server says, else (a server that doesn't say) one of
    /// their own computers running work. Nothing to ask them to set up.
    public var hasDesktop: Bool {
        if let desktop = desktopHandoff?.desktop { return desktop }
        if case .computer(let computer)? = gate("computer")?.kind { return computer.own }
        return false
    }

    /// A handoff replaces the walk, even when the last blocking gate
    /// turned done. The desktop still has to finish onboarding. An idle
    /// walk keeps its final pairing step when the last server gate closes.
    public func computerStep(signedIn: Bool = false, walking: Bool = false) -> Onboarding {
        if chatFirst != nil, gates.isEmpty, blocking.isEmpty, desktopHandoff?.waiting != true { return self }
        guard let handoff = desktopHandoff else { return oldComputerStep(signedIn: signedIn) }
        var shaped = self
        if handoff.waiting {
            shaped.finished = false
            shaped.gates = [OnboardingGate(id: Self.setupGate, requirement: .required, kind: .setup)]
        } else if handoff.state != .none || recoverPair {
            // Already complete, a target, or a redeemed optional pairing
            // whose only outstanding work is a silent phone completion.
            shaped.finished = true
            shaped.gates = []
        } else if !hasDesktop, handoff.required || !finished || walking {
            // No desktop yet: the phone's last step signs one in. One
            // already signed in is set up there, as the server's gates say.
            shaped.finished = false
            shaped.gates.append(OnboardingGate(id: Self.computerGate, requirement: handoff.required ? .required : .optional,
                                                kind: .computerSignIn(linked: !handoff.required)))
        }
        return shaped
    }

    /// Servers without desktop handoffs still put the step after AI and
    /// Tools and rely on the old local mark when the computer signs in.
    private func oldComputerStep(signedIn: Bool) -> Onboarding {
        guard !legacy, gate(Self.computerGate) == nil, !hasDesktop, let ai = gates.firstIndex(where: { if case .inference = $0.kind { true } else { false } }) else { return self }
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
    /// Older clusters have no handoff state. Only this sign-in may use
    /// its local mark, even when two members share the same server. The
    /// old server-address marks don't identify a login and are ignored.
    private static let computersKey = "happy.onboarding.computer-signed-in.v2."

    public static func computerSignedIn(for id: String) -> Bool {
        UserDefaults.standard.bool(forKey: computersKey + id)
    }

    public static func keepComputerSignedIn(for id: String) {
        UserDefaults.standard.set(true, forKey: computersKey + id)
    }

    static func forgetComputer(for id: String) {
        UserDefaults.standard.removeObject(forKey: computersKey + id)
    }
}
