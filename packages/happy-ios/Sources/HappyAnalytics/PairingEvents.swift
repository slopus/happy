import Foundation
import HappyCore

// How a scan or a pairing ended, as the catalog says it; HappyUI's scan
// and pairing screens call these with their own types.

extension Analytics {
    /// A scanned or pasted code that couldn't be used: a pairing that
    /// failed, or for a team server's code, a sign-in.
    public func scanFailed(_ problem: ScanProblem, start: PairingStart) {
        let event = Self.event(problem, start: start)
        // A team server's code that can't be used is that server's sign-in failing.
        if case .signInFailed = event { log(event, in: .flow(.teamServer)) } else { log(event) }
    }

    /// A relay pairing answered from a scan or a paste.
    public func relayPairingEnded(_ result: LegacyPairingResult, start: PairingStart) {
        log(Self.event(result, start: start))
    }

    /// The computer's code made a Happy account: the pairing, and the
    /// account made, or if its creation failed with it, why.
    public func accountForComputerEnded(_ result: LegacyPairingResult, start: PairingStart) {
        log(Self.event(result, start: start))
        if let failed = Self.accountCreateFailed(result) { log(failed, in: .flow(.happyRelay)) }
        else { log(.signInCompleted(method: .happyRelayCreate, isNewAccount: true, surface: surface(.shown))) }
    }

    /// A direct pairing with a Happy Agent that ended paired: the computer
    /// is open now.
    public func directPairingCompleted(start: PairingStart) {
        log(.mobilePairingCompleted(method: .direct, start: AnalyticsEvent.PairingStart(start)))
        log(.signInCompleted(method: .computerCode, isNewAccount: false, surface: surface(.shown)))
    }

    /// A direct pairing left, or turned down because the emoji didn't match
    /// (`emojiMismatch`).
    public func directPairingCancelled(start: PairingStart, emojiMismatch: Bool = false) {
        log(emojiMismatch ? .mobilePairingFailed(method: .direct, start: AnalyticsEvent.PairingStart(start), errorCode: .emojiMismatch)
                          : .mobilePairingCancelled(method: .direct, start: AnalyticsEvent.PairingStart(start)))
    }

    /// A direct pairing that failed, by its error's type alone.
    public func directPairingFailed(_ error: Error, start: PairingStart) {
        log(.mobilePairingFailed(method: .direct, start: AnalyticsEvent.PairingStart(start), errorCode: .init(error)))
    }

    /// Signing a computer in from this phone (`ComputerSignIn`) failed:
    /// the computer's Happy Cloud sign-in, by the failure's kind alone,
    /// on the server it was asked for (none: no server was open).
    public func computerSignInFailed(_ failure: ComputerSignIn.Failure?, connection: String?) {
        log(Self.event(failure), in: connection.map(EventAccount.connection) ?? .cloudAccount)
    }

    /// Nil: no Happy Cloud server was open to sign the computer in to.
    static func event(_ failure: ComputerSignIn.Failure?) -> AnalyticsEvent {
        let error: AnalyticsEvent.SignInErrorCode = switch failure {
        case nil, .unauthorized?: .noSignIn
        case .expired?, .notFound?, .alreadyApproved?: .expired
        case .claimed?, .cancelled?, .forbidden?, .ineligible?: .denied
        case .unverified?: .invalidToken
        case .invalid?: .invalidResponse
        case .busy?: .rateLimited
        case .offline?: .unreachable
        }
        return .signInFailed(method: .happyCloud, errorCode: error)
    }

    static func event(_ problem: ScanProblem, start: PairingStart) -> AnalyticsEvent {
        let start = AnalyticsEvent.PairingStart(start)
        return switch problem {
        case .agentConnection(let error): .mobilePairingFailed(method: .direct, start: start, errorCode: .init(error))
        case .invalidServer: .signInFailed(method: .teamServer, errorCode: .invalidAddress)
        case .invalidPhonePairing, .invalidSignInRequest: .signInFailed(method: .happyCloud, errorCode: .invalidToken)
        case .retiredDesktopSignIn: .signInFailed(method: .happyCloud, errorCode: .expired)
        case .notHappy, .downloadCode, .invalidTerminal, .invalidAccount: .mobilePairingFailed(method: .relay, start: start, errorCode: .invalidCode)
        case .deviceNeedsAccount: .mobilePairingFailed(method: .relay, start: start, errorCode: .signInRequired)
        case .accountNotShareable: .mobilePairingFailed(method: .relay, start: start, errorCode: .rejected)
        }
    }

    static func event(_ result: LegacyPairingResult, start: PairingStart) -> AnalyticsEvent {
        let start = AnalyticsEvent.PairingStart(start)
        guard result != .approved else { return .mobilePairingCompleted(method: .relay, start: start) }
        let error: AnalyticsEvent.PairingErrorCode = switch result {
        case .alreadyHandled: .expired
        case .invalidLink: .invalidCode
        case .terminalNeedsUpdate: .updateRequired
        case .approved, .failed: .unknown
        }
        return .mobilePairingFailed(method: .relay, start: start, errorCode: error)
    }

    static func accountCreateFailed(_ result: LegacyPairingResult) -> AnalyticsEvent? {
        guard result != .approved else { return nil }
        let error: AnalyticsEvent.SignInErrorCode = switch result {
        case .alreadyHandled: .expired
        case .invalidLink, .terminalNeedsUpdate: .rejected
        case .approved, .failed: .unknown
        }
        return .signInFailed(method: .relayCreate, errorCode: error)
    }
}
