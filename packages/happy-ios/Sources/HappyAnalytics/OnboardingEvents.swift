import Foundation
import HappyCore

// Getting in: Start, the sign-ins, Happy Cloud's servers and a server's
// onboarding, as the catalog says them. HappyUI's screens call these with
// their own types; each call site is one line.

extension Analytics {
    // MARK: Start

    /// Start's button: Happy Cloud, or the person's own computer.
    public func onboardingWayChosen(cloud: Bool) {
        log(.onboardingWayChosen(way: cloud ? .happyCloud : .myComputer, surface: hasOtherAccounts(.none) ? .addAccount : .firstLaunch), in: .none)
    }

    // MARK: Signing in

    /// The surface a sign-in to `account` came from: a session that ended
    /// signed in to again (`again`), else the phone's first, or one more
    /// beside those it has.
    func surface(_ account: EventAccount, again: Bool = false) -> AnalyticsEvent.OnboardingSurface {
        again ? .signInAgain : hasOtherAccounts(account) ? .addAccount : .firstLaunch
    }

    /// Happy Cloud's sign-in is offered: its flow opened, or its account's
    /// session ended here (`again`). The surface its sign-in will say is
    /// read now.
    public func cloudSignInOffered(again: Bool) {
        cloudSurface = isRecording ? surface(.cloudAccount, again: again) : nil
    }

    /// The Happy Cloud account's session began. `listed`: how many servers
    /// the flow's own `GET /v1/servers` listed right after, unfiltered;
    /// nil when the flow didn't list them (an invite's sign-in), which
    /// leaves `is_new_account` out.
    public func cloudSignedIn(listed: Int?) {
        let surface = cloudSurface ?? surface(.cloudAccount)
        cloudSurface = nil
        log(.signInCompleted(method: .happyCloud, isNewAccount: listed.map { $0 == 0 }, surface: surface), in: .cloudAccount)
    }

    /// A Happy Cloud sign-in that failed; leaving it is not one.
    public func cloudSignInFailed(_ error: Error) {
        log(.signInFailed(method: .happyCloud, errorCode: .init(cloud: error)), in: .cloudAccount)
    }

    /// A Happy relay account restored here, by its secret key or a QR code.
    public func accountRestored() {
        log(.signInCompleted(method: .happyRelayRestore, isNewAccount: false, surface: surface(.shown)))
    }

    /// A server's own sign-in begins at `server`, `again` when this phone
    /// has it already (its sign-in renewed). Its kind comes from the
    /// server's address, never the account on screen, and its surface is
    /// read now; the result reports how it ended.
    public func serverSignIn(server: String, again: Bool) -> ServerSignInReport {
        ServerSignInReport(analytics: self, cloud: HappyCloud.isCloud(server), surface: surface(.none, again: again))
    }

    // MARK: Happy Cloud's servers

    /// Creating a server ended, `started` being when it was asked for; a
    /// nil `error` made it.
    public func cloudServerCreated(_ error: Error?, started: Date) {
        let duration = AnalyticsEvent.DurationBucket(seconds: now().timeIntervalSince(started))
        let code = error.map { AnalyticsEvent.CreateErrorCode(cloud: $0) }
        log(.cloudServerCreated(result: error == nil ? .ok : .failed, errorCode: code, duration: duration), in: .cloudAccount)
    }

    /// A server added here as `connection`: from an invite link, or one
    /// the account already belonged to. A phone has no typed invite code.
    public func cloudServerJoined(connection: String, invite: Bool) {
        log(.cloudServerJoined(via: invite ? .inviteLink : .signIn), in: .connection(connection))
    }

    /// What `GET /v0/permissions` said of the person on `connection`:
    /// `member_role` from now on.
    public func permissionsRead(connection: String, owner: Bool) {
        owners[connection] = owner
    }

    // MARK: A server's onboarding

    /// The gate `gate` is on screen in `connection`'s onboarding, as it
    /// stands (`stance`) (catalog `definitions.walk`): viewed once per
    /// arrival on it, a stance changing on the gate already shown being no
    /// new arrival; blocked each time it goes from passable to one the
    /// person can't pass.
    public func gateShown(_ gate: HappyCore.OnboardingGate, stance: OnboardingPlan.Stance, connection: String) {
        guard isRecording else { return }
        let word = AnalyticsEvent.OnboardingGate(gate)
        let part = AnalyticsEvent.OnboardingPart(gate.scope)
        var walk = walks[connection] ?? OnboardingWalk()
        let open = gate.status != .done && gate.status != .skipped
        let arrived = walk.shown(gate.id, organization: part == .organization, open: open, at: now())
        let reason: AnalyticsEvent.GateBlockReason? = switch stance {
        case .act: nil
        case .waitForAdmin: .waitingOnOwner
        case .update: .updateRequired
        case .unavailable: .unavailable
        }
        let blocked = reason != nil && !walk.blocked
        walk.blocked = reason != nil
        walks[connection] = walk
        if arrived {
            log(.onboardingGateViewed(gate: word, part: part, requirement: gate.requirement == .required ? .required : .optional), in: .connection(connection))
        }
        if blocked, let reason { log(.onboardingGateBlocked(gate: word, reason: reason), in: .connection(connection)) }
    }

    /// `connection`'s onboarding as the server answered it: each gate shown
    /// on this walk that is done now is completed, once.
    public func onboardingRead(_ onboarding: Onboarding, connection: String) {
        for gate in onboarding.gates where gate.status == .done { gateEnded(gate, outcome: .done, connection: connection) }
    }

    /// The person skipped `gate`, and the server took it.
    public func gateSkipped(_ gate: HappyCore.OnboardingGate, connection: String) {
        gateEnded(gate, outcome: .skipped, connection: connection)
    }

    /// The person connected a credential in the inference gate, saved as
    /// `vendor` (nil for a custom endpoint, which says none).
    public func inferenceConnected(vendor: String?, connection: String) {
        guard isRecording else { return }
        walks[connection, default: OnboardingWalk()].provider = vendor.map(AnalyticsEvent.ProviderKind.init(vendor:))
    }

    private func gateEnded(_ gate: HappyCore.OnboardingGate, outcome: AnalyticsEvent.GateOutcome, connection: String) {
        guard isRecording, var walk = walks[connection], let shown = walk.ended(gate.id) else { return }
        walks[connection] = walk
        log(.onboardingGateCompleted(gate: .init(gate), part: .init(gate.scope), outcome: outcome,
                                     duration: .init(seconds: now().timeIntervalSince(shown)), providerKind: walk.provider),
            in: .connection(connection))
    }

    /// `POST /v0/onboarding/complete` answered 200 on `connection`, naming
    /// `landing` (`landingAgentId`, the person's own Chief of Staff) or no
    /// conversation, which is home.
    public func onboardingCompleted(connection: String, landing: String?) {
        let walk = walks.removeValue(forKey: connection)
        log(.onboardingCompleted(part: walk?.organization == true ? .organization : .person, landsOn: landing == nil ? .home : .chiefOfStaff,
                                 duration: walk?.started.map { .init(seconds: now().timeIntervalSince($0)) }),
            in: .connection(connection))
    }

    // MARK: Teammates

    /// `connection`'s server took a new invite: a link, or one sent to an
    /// address (`email`), as an owner or not, from onboarding or Settings.
    public func inviteCreated(email: Bool, owner: Bool, onboarding: Bool, connection: String) {
        log(.inviteCreated(method: email ? .email : .link, role: owner ? .owner : .member, surface: onboarding ? .onboarding : .settings),
            in: .connection(connection))
    }
}

/// How a server's own sign-in ended, as the flow it began in says
/// (`Analytics.serverSignIn`): a team server's is `team_server`, sent with
/// `team_server_signed_in` for one release; a Happy Cloud server's is the
/// Happy Cloud account's, on no server.
public struct ServerSignInReport {
    weak var analytics: Analytics?
    let cloud: Bool
    let surface: AnalyticsEvent.OnboardingSurface

    /// Kept here; `newMember` when the person had no profile there yet.
    @MainActor public func completed(newMember: Bool) {
        guard let analytics else { return }
        if cloud {
            analytics.log(.signInCompleted(method: .happyCloud, isNewAccount: nil, surface: surface), in: .cloudAccount)
        } else {
            analytics.log(.signInCompleted(method: .teamServer, isNewAccount: newMember, surface: surface), in: .flow(.teamServer))
            analytics.log(.teamServerSignedIn, in: .flow(.teamServer))
        }
    }

    @MainActor public func failed(_ error: Error) {
        analytics?.log(.signInFailed(method: cloud ? .happyCloud : .teamServer, errorCode: .init(error)), in: cloud ? .cloudAccount : .flow(.teamServer))
    }
}

/// One server's onboarding walked on this phone (catalog
/// `definitions.walk`), in memory: when it began, the gate on screen and
/// whether it is blocked, each gate's latest arrival while it was still to
/// do, and which have been reported done or skipped.
struct OnboardingWalk: Equatable, Sendable {
    var started: Date?
    var current: String?
    var blocked = false
    var shownAt: [String: Date] = [:]
    var ended: Set<String> = []
    /// A gate of the server's own (an owner's) was shown.
    var organization = false
    var provider: AnalyticsEvent.ProviderKind?

    /// `gate` is on screen, still to do (`open`) or not; true when it has
    /// just arrived there. A gate done before it was shown never completes.
    mutating func shown(_ gate: String, organization: Bool, open: Bool, at now: Date) -> Bool {
        if organization { self.organization = true }
        guard current != gate else { return false }
        if started == nil { started = now }
        current = gate
        blocked = false
        if open { shownAt[gate] = now }
        return true
    }

    /// When `gate` was last shown, the first time it ends; else nil.
    mutating func ended(_ gate: String) -> Date? {
        guard let at = shownAt[gate], !ended.contains(gate) else { return nil }
        ended.insert(gate)
        return at
    }
}

extension AnalyticsEvent.OnboardingGate {
    /// A gate by the id the server gives it; one this app doesn't know is `unknown`.
    init(_ gate: HappyCore.OnboardingGate) {
        self = switch gate.id {
        case "mobileApp": .mobileApp
        case "paymentMethod": .paymentMethod
        default: Self(rawValue: gate.id) ?? .unknown
        }
    }
}

extension AnalyticsEvent.OnboardingPart {
    init(_ scope: HappyCore.OnboardingGate.Scope) {
        self = scope == .server ? .organization : .person
    }
}

extension AnalyticsEvent.SignInErrorCode {
    /// A Happy Cloud sign-in's failure, by its type and status alone.
    init(cloud error: Error) {
        switch error {
        case let error as CloudAccountError:
            self = switch error {
            case .signInRequired: .expired
            case .refused(let status, _, _): status == 429 ? .rateLimited : status >= 500 ? .serverError : .rejected
            case .locked, .rateLimited: .rateLimited
            case .invalidResponse: .invalidResponse
            }
        case is OAuthError: self = .init(error)
        case is URLError: self = .unreachable
        default: self = .unknown
        }
    }
}

extension AnalyticsEvent.CreateErrorCode {
    /// A server that couldn't be made: refused, unreachable, or else.
    init(cloud error: Error) {
        self = switch error {
        case CloudAccountError.refused: .refused
        case is URLError: .offline
        default: .unknown
        }
    }
}
