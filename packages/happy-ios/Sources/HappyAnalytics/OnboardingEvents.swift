import Foundation
import HappyCore

// Getting in: Start, the sign-ins, Happy Cloud's servers and a server's
// onboarding, as the catalog says them. HappyUI's screens call these with
// their own types; each call site is one line.

extension Analytics {
    // MARK: Start

    /// Start's way on: its button (Happy Cloud, or the person's own
    /// computer), or Scan QR code or Enter link (`scanCode`).
    public func onboardingWayChosen(_ way: AnalyticsEvent.OnboardingWay) {
        log(.onboardingWayChosen(way: way, surface: hasOtherAccounts(.none) ? .addAccount : .firstLaunch), in: .none)
    }

    // MARK: Getting in's steps

    /// `step` came on top in `screen`: `onboarding_step_viewed` once per
    /// arrival. The same step again in the same screen, before it left
    /// (`onboardingStepLeft`), is no new one: a re-render, an edge swipe
    /// let go of halfway, a sheet over it. A step with no screen of its own
    /// (the scanner, Enter link's prompt) arrives each time it opens. Its
    /// surface and account are read as its sign-in's will be: Start's,
    /// install desktop's and the scanner's as a way chosen on Start, on no
    /// account; Happy Cloud's steps as the flow's sign-in, read when it was
    /// offered, on the Happy Cloud account, or on `connection` where the
    /// step is a kept server's (a waitlisted one's). A server's sign-in is
    /// `serverSignInViewed`'s.
    public func onboardingStepViewed(_ step: AnalyticsEvent.OnboardingStep, on screen: AnyObject? = nil, connection: String? = nil,
                                     avatar: InterviewAvatar? = nil, welcomeVariant: WelcomeVariant? = nil) {
        switch step {
        case .welcome, .installDesktop, .pair:
            stepViewed(step, surface: { $0.surface(.none) }, in: .none, on: screen, welcomeVariant: welcomeVariant)
        // Happy Desktop's code: a Happy Cloud sign-in outside the flow.
        case .qrSignIn:
            stepViewed(step, surface: { $0.surface(.cloudAccount) }, in: .cloudAccount, on: screen)
        case .signIn, .email, .emailCode, .servers, .interview, .createServer, .waitlist, .invite, .profile:
            let account = connection.map(EventAccount.connection) ?? .cloudAccount
            stepViewed(step, surface: { $0.cloudFlowSurface ?? $0.surface(account) }, in: account, on: screen, avatar: avatar, welcomeVariant: welcomeVariant)
        // A Happy CLI account restored, or its server's address: no account yet.
        case .restoreAccount, .customServer:
            stepViewed(step, surface: { $0.surface(.none) }, in: .flow(.happyRelay), on: screen)
        // A server's sign-in names its server; the rest aren't a phone's.
        case .serverSignIn, .setup, .sandbox, .subscriptions, .getApp, .connectPhone, .notifications, .done:
            break
        }
    }

    /// The sign-in to `server` came on top in `screen`, `again` when this
    /// phone has it already (its sign-in renewed): read as `serverSignIn`
    /// reads its sign-in, a Happy Cloud server's on the Happy Cloud account.
    public func serverSignInViewed(server: String, again: Bool, on screen: AnyObject) {
        stepViewed(.serverSignIn, surface: { $0.surface(.none, again: again) },
                   in: HappyCloud.isCloud(server) ? .cloudAccount : .flow(.teamServer), on: screen)
    }

    private func stepViewed(_ step: AnalyticsEvent.OnboardingStep, surface: @escaping (Analytics) -> AnalyticsEvent.OnboardingSurface,
                            in account: EventAccount, on screen: AnyObject?, avatar: InterviewAvatar? = nil, welcomeVariant: WelcomeVariant? = nil) {
        guard isRecording else { return }
        stepsShown.removeAll { $0.screen == nil }
        if let screen {
            if let at = stepsShown.firstIndex(where: { $0.screen === screen }) {
                guard stepsShown[at].step != step else { return }
                stepsShown[at].step = step
            } else {
                stepArrivals += 1
                stepsShown.append(ShownStep(screen: screen, step: step, arrival: stepArrivals, resume: { [weak self, weak screen] in
                    guard let screen else { return }
                    self?.stepViewed(step, surface: surface, in: account, on: screen, avatar: avatar, welcomeVariant: welcomeVariant)
                }))
            }
        }
        let surface = surface(self)
        stepArrivedAt[step] = now()
        stepSurfaces[step] = surface
        stepAccounts[step] = account
        log(.onboardingStepViewed(step: step, surface: surface, previous: arrive(.step(step)), avatar: avatar, welcomeVariant: welcomeVariant), in: account)
    }

    /// `screen`'s arrival on its step now, for `onboardingStepResumed`;
    /// nil when it shows none.
    public func onboardingStepArrival(_ screen: AnyObject) -> Int? {
        stepsShown.first { $0.screen === screen }?.arrival
    }

    /// A step with no screen of its own (Enter link's prompt) went from
    /// over `screen`, which never left: its step, the same `arrival`,
    /// comes back on top, a new arrival. A screen that left and came back
    /// meanwhile has said so already.
    public func onboardingStepResumed(_ screen: AnyObject, arrival: Int?) {
        guard let arrival, let at = stepsShown.firstIndex(where: { $0.screen === screen && $0.arrival == arrival }) else { return }
        let shown = stepsShown.remove(at: at)
        shown.resume()
    }

    /// Happy Cloud's steps shown outside a flow (a kept server's waitlist,
    /// from the switcher): none of them is any sign-in's.
    public func cloudStepsOutsideFlow() {
        cloudFlowSurface = nil
    }

    /// `screen` left the screen (covered or gone): its step's next
    /// appearance is a new arrival.
    public func onboardingStepLeft(_ screen: AnyObject) {
        stepsShown.removeAll { $0.screen == nil || $0.screen === screen }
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
        cloudFlowSurface = cloudSurface
    }

    /// The Happy Cloud account's session began, by `provider` (nil for a
    /// test account's). `listed`: how many servers the flow's own
    /// `GET /v1/servers` listed right after, unfiltered; nil when the flow
    /// didn't list them (an invite's sign-in), which leaves
    /// `is_new_account` out.
    public func cloudSignedIn(listed: Int?, provider: CloudLastSignIn.Method?) {
        let surface = cloudSurface ?? surface(.cloudAccount)
        cloudSurface = nil
        log(.signInCompleted(method: .happyCloud, isNewAccount: listed.map { $0 == 0 }, surface: surface, provider: provider.map(AnalyticsEvent.SignInProvider.init)),
            in: .cloudAccount)
    }

    /// A Happy Cloud sign-in by `provider` (nil for a test account's) was
    /// asked for: its surface read as its end's will be.
    public func cloudSignInStarted(provider: CloudLastSignIn.Method?) {
        log(.signInStarted(method: .happyCloud, surface: cloudSurface ?? surface(.cloudAccount), provider: provider.map(AnalyticsEvent.SignInProvider.init)),
            in: .cloudAccount)
    }

    /// The person left a Happy Cloud sign-in by `provider` in its sheet.
    public func cloudSignInCancelled(provider: CloudLastSignIn.Method?) {
        log(.signInCancelled(method: .happyCloud, surface: cloudSurface ?? surface(.cloudAccount), provider: provider.map(AnalyticsEvent.SignInProvider.init)),
            in: .cloudAccount)
    }

    /// Happy Desktop's code for this phone was read: its surface is read
    /// now, before the server it brings is added; the result reports how
    /// it ended.
    public func qrSignIn() -> QRSignInReport {
        QRSignInReport(analytics: self, surface: surface(.cloudAccount))
    }

    /// A Happy Cloud sign-in by `provider` that failed; leaving it is not one.
    public func cloudSignInFailed(_ error: Error, provider: CloudLastSignIn.Method?) {
        log(.signInFailed(method: .happyCloud, errorCode: .init(cloud: error), provider: provider.map(AnalyticsEvent.SignInProvider.init)), in: .cloudAccount)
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

    /// Joining a Happy Cloud server failed: an invite refused or the join
    /// itself, by `via`.
    public func cloudServerJoinFailed(_ error: Error, invite: Bool) {
        log(.cloudServerJoinFailed(via: invite ? .inviteLink : .signIn, errorCode: .init(join: error)), in: .cloudAccount)
    }

    /// A server added here as `connection`: from an invite link, or one
    /// the account already belonged to. A phone has no typed invite code.
    public func cloudServerJoined(connection: String, invite: Bool) {
        log(.cloudServerJoined(via: invite ? .inviteLink : .signIn), in: .connection(connection))
    }

    /// Home's notice that a kept waitlisted server was let in: shown, tapped
    /// (`opened`) or put away with its × (`dismissed`). Only the Happy Cloud
    /// account's: no server, handle or connection.
    public func cloudWaitlistNoticeShown() { log(.cloudWaitlistNoticeShown, in: .cloudAccount) }
    public func cloudWaitlistNoticeOpened() { log(.cloudWaitlistNoticeOpened, in: .cloudAccount) }
    public func cloudWaitlistNoticeDismissed() { log(.cloudWaitlistNoticeDismissed, in: .cloudAccount) }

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
        walk.words[gate.id] = .init(gate: word, part: part)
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
            log(.onboardingGateViewed(gate: word, part: part, requirement: gate.requirement == .required ? .required : .optional,
                                      previous: arrive(.gate(word))), in: .connection(connection))
        }
        if blocked, let reason { log(.onboardingGateBlocked(gate: word, reason: reason), in: .connection(connection)) }
    }

    /// `connection`'s onboarding as the server answered it: each gate shown
    /// on this walk that is done now is completed, once.
    public func onboardingRead(_ onboarding: Onboarding, connection: String) {
        for gate in onboarding.gates where gate.status == .done { gateEnded(gate, outcome: .done, connection: connection) }
    }

    /// The server took what the person entered on `gate` (Create your
    /// profile's name): it is done, whatever a read after says. A walk
    /// passes the profile on its own record once it is saved, so a read
    /// that lags, or never shows it done, would otherwise leave it
    /// uncompleted.
    public func gateDone(_ gate: HappyCore.OnboardingGate, connection: String) {
        gateEnded(gate, outcome: .done, connection: connection)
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
    public func onboardingCompleted(connection: String, landing: String?, avatar: InterviewAvatar? = nil) {
        let walk = walks.removeValue(forKey: connection)
        log(.onboardingCompleted(part: walk?.organization == true ? .organization : .person, landsOn: landing == nil ? .home : .chiefOfStaff,
                                 duration: walk?.started.map { .init(seconds: now().timeIntervalSince($0)) }, avatar: avatar),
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

    /// The person asked to sign in.
    @MainActor public func started() {
        analytics?.log(.signInStarted(method: cloud ? .happyCloud : .teamServer, surface: surface), in: account)
    }

    /// The person left the sign-in in the browser or the name prompt.
    @MainActor public func cancelled() {
        analytics?.log(.signInCancelled(method: cloud ? .happyCloud : .teamServer, surface: surface), in: account)
    }

    private var account: EventAccount { cloud ? .cloudAccount : .flow(.teamServer) }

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

/// How a Happy Cloud sign-in with Happy Desktop's code ended
/// (`Analytics.qrSignIn`): on the Happy Cloud account, `qr_code`.
public struct QRSignInReport {
    weak var analytics: Analytics?
    let surface: AnalyticsEvent.OnboardingSurface

    /// The server is kept here as `connection`, `added` when it is new.
    @MainActor public func completed(connection: String, added: Bool) {
        guard let analytics else { return }
        analytics.log(.signInCompleted(method: .happyCloud, isNewAccount: nil, surface: surface, provider: .qrCode), in: .cloudAccount)
        if added { analytics.cloudServerJoined(connection: connection, invite: false) }
    }

    @MainActor public func failed(_ error: Error) {
        analytics?.log(.signInFailed(method: .happyCloud, errorCode: .init(qr: error), provider: .qrCode), in: .cloudAccount)
    }

    /// The person cancelled it on this phone.
    @MainActor public func cancelled() {
        analytics?.log(.signInCancelled(method: .happyCloud, surface: surface, provider: .qrCode), in: .cloudAccount)
    }
}

/// A screen showing a getting-in step (`Analytics.onboardingStepViewed`),
/// in memory: it arrived there, and hasn't left.
struct ShownStep {
    weak var screen: AnyObject?
    var step: AnalyticsEvent.OnboardingStep
    /// Which arrival this is, counted this launch.
    var arrival = 0
    /// The step arriving again on the same screen, read as it was.
    var resume: @MainActor () -> Void = {}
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
    /// When the gate on screen last arrived, open or not.
    var arrivedAt: Date?
    /// Each gate shown, as the catalog names it.
    var words: [String: Word] = [:]
    struct Word: Equatable, Sendable {
        var gate: AnalyticsEvent.OnboardingGate
        var part: AnalyticsEvent.OnboardingPart
    }

    /// `gate` is on screen, still to do (`open`) or not; true when it has
    /// just arrived there. A gate done before it was shown never completes.
    mutating func shown(_ gate: String, organization: Bool, open: Bool, at now: Date) -> Bool {
        if organization { self.organization = true }
        guard current != gate else { return false }
        if started == nil { started = now }
        current = gate
        arrivedAt = now
        blocked = false
        if open { shownAt[gate] = now }
        return true
    }

    /// The gate on screen was left unfinished: which, and when it arrived;
    /// nil with none on screen, or one already done. Its next showing is a
    /// new arrival.
    mutating func left() -> (gate: AnalyticsEvent.OnboardingGate, part: AnalyticsEvent.OnboardingPart, at: Date)? {
        guard let gate = current, let at = arrivedAt else { return nil }
        current = nil
        arrivedAt = nil
        blocked = false
        guard !ended.contains(gate), let word = words[gate] else { return nil }
        return (word.gate, word.part, at)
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
    public init(_ gate: HappyCore.OnboardingGate) {
        self = switch gate.id {
        case "mobileApp": .mobileApp
        case "paymentMethod": .paymentMethod
        case Onboarding.computerGate, Onboarding.setupGate: .computer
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

extension AnalyticsEvent.SignInErrorCode {
    /// Happy Desktop's code that didn't sign this phone in: cancelled on
    /// the computer, used or unknown, expired, or Happy Cloud unreachable.
    init(qr error: Error) {
        self = switch error as? PhonePairing.Failure {
        case .expired?: .expired
        case .cancelled?, .forbidden?: .denied
        case .claimed?, .notFound?, .invalid?: .invalidToken
        case .retry?: .rateLimited
        case .offline?: .unreachable
        case nil: error is URLError ? .unreachable : .unknown
        }
    }
}

extension AnalyticsEvent.JoinErrorCode {
    /// An invite refused, by its reason; any other failure by its type alone.
    init(join error: Error) {
        switch error {
        case let refusal as CloudInviteRefusal:
            self = switch refusal.reason {
            case .invalid: .invalid
            case .expired: .expired
            case .revoked: .revoked
            case .exhausted: .usedUp
            case .accepted: .alreadyAccepted
            case .emailMismatch: .emailMismatch
            }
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
