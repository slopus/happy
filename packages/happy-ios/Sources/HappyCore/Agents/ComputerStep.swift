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
        public var canExitWait: Bool { waiting && !required }
        public var expiry: Date? {
            state == .pending ? expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) } : nil
        }
    }

    public static let computerGate = "continueOnComputer"

    /// An interrupted optional approval can finish without another scan.
    /// Even a gate this phone cannot show can now block the person.
    public var canFinishOnPhone: Bool {
        guard !continueOnDesktop, let handoff = desktopHandoff, handoff.state == .none, !handoff.required else { return false }
        return blocking.isEmpty && !gates.contains(where: \.blocking)
    }

    var recoverPair: Bool { desktopHandoff?.pairRedeemed == true && canFinishOnPhone }

    /// Only the server can require desktop setup. In particular, a phone
    /// cannot infer that requirement from a missing provider on older servers.
    public func computerStep() -> Onboarding {
        var shaped = self
        if continueOnDesktop || desktopHandoff?.waiting == true {
            shaped.finished = false
            shaped.gates = [OnboardingGate(id: Self.setupGate, requirement: .required, kind: .setup)]
            return shaped
        }
        guard let handoff = desktopHandoff else { return self }
        if handoff.state != .none || recoverPair {
            // Already complete, a target, or a redeemed optional pairing
            // whose only outstanding work is a silent phone completion.
            shaped.finished = true
            shaped.gates = []
        } else if handoff.required {
            // Keep the server's own steps first. If the requirement is
            // still open afterwards, wait for the server to release it.
            shaped.finished = false
            shaped.gates.append(OnboardingGate(id: Self.computerGate, requirement: .required, kind: .computerSignIn))
        } else if !blocking.isEmpty && !gates.contains(where: \.blocking) {
            // A response can name a blocker before its gate is available.
            // Wait for a fresh answer instead of passing it on the phone.
            shaped.finished = false
            shaped.gates.append(OnboardingGate(id: Self.setupGate, requirement: .required, kind: .setup))
        }
        return shaped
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
