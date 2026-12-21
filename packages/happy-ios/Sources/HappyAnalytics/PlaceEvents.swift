import Foundation
import HappyCore

// Onboarding, accounts, Settings and configuration, recorded exhaustively
// (catalog `principle`): where the person is and was (`previous_screen`),
// every control they use (`control_used`), every change they make and how
// it ended (`config_started`, `config_ended`), and every step or gate they
// leave unfinished (`onboarding_left`). Core screens have no tap tracking:
// a control on one sends nothing. Everything kept for these (the place
// shown last, when each step arrived) is in memory, only while analytics
// is on, and goes as it goes off.

extension Analytics {
    /// `place` is on top now: the place before it, for its arrival's
    /// `previous_screen` (`none` the first time this launch).
    func arrive(_ place: AnalyticsEvent.Place) -> AnalyticsEvent.Place {
        guard isRecording else { return .none }
        let previous = shownPlace ?? .none
        shownPlace = place
        return previous
    }

    /// A screen the catalog doesn't list came on top: the next arrival's
    /// `previous_screen` is `other`.
    public func otherShown() {
        _ = arrive(.other)
    }

    /// The place on top now, as the last arrival said; nil before any.
    public var currentPlace: AnalyticsEvent.Place? { shownPlace }

    /// The sheets opened from the onboarding chat's cards belong to
    /// `connection`, the server they set up, for as long as `owner` lives.
    public func chatSheets(of owner: AnyObject, connection: String) {
        guard isRecording else { return }
        chatSheets = ({ [weak owner] in owner }, connection)
    }

    /// The account a screen, sheet or dialog is used in: the one on screen,
    /// or the server the onboarding chat is setting up.
    var screenAccount: EventAccount {
        guard let sheets = chatSheets, sheets.owner() != nil else { return .shown }
        return .connection(sheets.connection)
    }

    // MARK: Controls

    /// The person used `control` on `place`: a button, row, link, menu item,
    /// switch or picker, back, close, a sheet swiped down. Nothing on a
    /// core screen. `target`: where an `open` leads. `isOn`: a `setting.*`
    /// switch's new state. `provider`: the vendor a provider's control
    /// names. `gate`: the gate a sheet it opened belongs to (a gate's own
    /// control says its gate itself). `card`: the setup card a control of
    /// the onboarding chat is on.
    public func controlUsed(_ control: AnalyticsEvent.Control, on place: AnalyticsEvent.Place, target: AnalyticsEvent.Place? = nil,
                            isOn: Bool? = nil, provider: AnalyticsEvent.ProviderKind? = nil, gate: AnalyticsEvent.OnboardingGate? = nil,
                            card: AnalyticsEvent.ChatStep? = nil) {
        guard isRecording, let screen = AnalyticsEvent.TrackedPlace(place) else { return }
        var gate = gate
        var surface: AnalyticsEvent.OnboardingSurface?
        var account = screenAccount
        switch place {
        case .gate(let shown): gate = gate ?? shown
        case .step(let step):
            surface = stepSurfaces[step]
            account = stepAccounts[step] ?? .shown
        default: break
        }
        log(.controlUsed(.init(screen: screen, control: control, target: target, isOn: isOn, providerKind: provider, gate: gate, surface: surface, step: card)),
            in: account)
    }

    /// `controlUsed` on a screen, sheet or dialog.
    public func controlUsed(_ control: AnalyticsEvent.Control, on screen: AnalyticsEvent.Screen, target: AnalyticsEvent.Place? = nil,
                            isOn: Bool? = nil, provider: AnalyticsEvent.ProviderKind? = nil, gate: AnalyticsEvent.OnboardingGate? = nil) {
        controlUsed(control, on: .screen(screen), target: target, isOn: isOn, provider: provider, gate: gate)
    }

    /// `controlUsed` on a getting-in step.
    public func controlUsed(_ control: AnalyticsEvent.Control, on step: AnalyticsEvent.OnboardingStep, target: AnalyticsEvent.Place? = nil) {
        controlUsed(control, on: .step(step), target: target)
    }

    // MARK: Configuration

    /// The person began `action` on `place`: the press that sends it, opens
    /// its browser or system sheet, or begins its request. The attempt
    /// answers how it ended, once. `surface` is read off the place unless
    /// given: onboarding from a step or gate, Settings from a
    /// configuration page, other from the account switcher. `account`:
    /// the account the change is made in, read now.
    public func configStarted(_ action: AnalyticsEvent.ConfigAction, on place: AnalyticsEvent.Place, surface: AnalyticsEvent.ConfigSurface? = nil,
                              provider: AnalyticsEvent.ProviderKind? = nil, gate: AnalyticsEvent.OnboardingGate? = nil,
                              in account: EventAccount = .shown) -> ConfigAttempt {
        guard isRecording, let screen = AnalyticsEvent.TrackedPlace(place) else { return ConfigAttempt(analytics: nil) }
        var gate = gate
        if case .gate(let shown) = place { gate = gate ?? shown }
        let surface = surface ?? Self.configSurface(place)
        let change = AnalyticsEvent.ConfigChange(action: action, surface: surface, screen: screen, providerKind: provider,
                                                 gate: surface == .onboarding ? gate : nil)
        let origin = origin(account == .shown ? screenAccount : account)
        log(.configStarted(change), from: origin)
        return ConfigAttempt(analytics: self, change: change, origin: origin, started: now(), generation: generation)
    }

    /// `configStarted` from a screen, sheet or dialog.
    public func configStarted(_ action: AnalyticsEvent.ConfigAction, on screen: AnalyticsEvent.Screen, surface: AnalyticsEvent.ConfigSurface? = nil,
                              provider: AnalyticsEvent.ProviderKind? = nil, gate: AnalyticsEvent.OnboardingGate? = nil,
                              in account: EventAccount = .shown) -> ConfigAttempt {
        configStarted(action, on: .screen(screen), surface: surface, provider: provider, gate: gate, in: account)
    }

    static func configSurface(_ place: AnalyticsEvent.Place) -> AnalyticsEvent.ConfigSurface {
        switch place {
        case .step, .gate: .onboarding
        case .screen(.accountSwitcher), .other, .none: .other
        case .screen: .settings
        }
    }

    // MARK: Leaving onboarding

    /// `step` was finished and the person goes on: whatever takes its
    /// screen away after is no leaving.
    public func onboardingStepFinished(_ step: AnalyticsEvent.OnboardingStep) {
        stepArrivedAt[step] = nil
    }

    /// The person left `step` unfinished (`how`): back, closed, swiped
    /// down, signed out of the account it was for, or switched away. Timed
    /// from its latest arrival; nothing for a step not shown this launch.
    public func onboardingLeft(_ step: AnalyticsEvent.OnboardingStep, how: AnalyticsEvent.LeftHow) {
        guard isRecording, AnalyticsEvent.OnboardingStep.placed.contains(step), let arrived = stepArrivedAt.removeValue(forKey: step) else { return }
        let duration = AnalyticsEvent.DurationBucket(seconds: max(0, now().timeIntervalSince(arrived)))
        log(.onboardingLeft(.init(.step(step, surface: stepSurfaces[step]), how: how, duration: duration)), in: stepAccounts[step] ?? .shown)
    }

    /// The person left the gate on screen in `connection`'s onboarding
    /// unfinished (`how`). `walkEnded`: leaving ends the server's
    /// onboarding altogether, not a step back to an earlier gate. Its next
    /// showing is a new arrival.
    public func gateLeft(connection: String, how: AnalyticsEvent.LeftHow, walkEnded: Bool = true) {
        guard isRecording, var walk = walks[connection], let left = walk.left() else { return }
        walks[connection] = walk
        let duration = AnalyticsEvent.DurationBucket(seconds: max(0, now().timeIntervalSince(left.at)))
        log(.onboardingLeft(.init(.gate(left.gate, part: left.part, isWalkEnded: walkEnded), how: how, duration: duration)), in: .connection(connection))
    }
}

/// One configuration change under way (`Analytics.configStarted`): it
/// ends once, as `ok`, `failed` with why, or `cancelled`, timed from its
/// start. One begun while analytics was off, or ended after it went off,
/// sends nothing.
@MainActor
public final class ConfigAttempt {
    private weak var analytics: Analytics?
    private let change: AnalyticsEvent.ConfigChange?
    private let origin: Analytics.Origin?
    private let started: Date
    private let generation: Int
    public private(set) var isEnded = false

    init(analytics: Analytics?, change: AnalyticsEvent.ConfigChange? = nil, origin: Analytics.Origin? = nil, started: Date = .distantPast, generation: Int = 0) {
        self.analytics = analytics; self.change = change; self.origin = origin; self.started = started; self.generation = generation
        isEnded = analytics == nil
    }

    /// The server or the system took it.
    public func succeeded() { end(.ok, nil) }

    /// It couldn't be made, for `code`.
    public func failed(_ code: AnalyticsEvent.ConfigErrorCode) { end(.failed, code) }

    /// The person left it unfinished.
    public func cancelled() { end(.cancelled, nil) }

    /// Ended by what it threw: nil is ok, a cancellation is the person
    /// leaving it, anything else a failure by its type and status alone.
    public func ended(_ error: Error?) {
        guard let error else { return succeeded() }
        guard let code = AnalyticsEvent.ConfigErrorCode(error) else { return cancelled() }
        failed(code)
    }

    private func end(_ result: AnalyticsEvent.ConfigResult, _ code: AnalyticsEvent.ConfigErrorCode?) {
        guard !isEnded else { return }
        isEnded = true
        guard let analytics, let change, let origin, analytics.isCurrent(generation) else { return }
        let duration = AnalyticsEvent.DurationBucket(seconds: max(0, analytics.now().timeIntervalSince(started)))
        analytics.log(.configEnded(change, result: result, errorCode: code, duration: duration), from: origin)
    }
}

extension AnalyticsEvent.ConfigErrorCode {
    /// A change's failure, by its error's type and HTTP status alone; nil
    /// for a cancellation, which is the person leaving it.
    public init?(_ error: Error) {
        if case CloudAccountError.refused(let status, _, _) = error { self.init(status: status); return }
        guard let problem = Problem(error) else { return nil }
        self = switch problem {
        case .offline, .unreachable: .offline
        case .timeout: .timeout
        case .unauthorized, .revoked: .unauthorized
        case .versionMismatch: .versionMismatch
        case .invalidResponse: .invalidResponse
        case .status(let status): .init(status: status)
        case .network, .unknown: .unknown
        }
    }

    /// An HTTP status's class.
    public init(status: Int) {
        self = switch status {
        case 400, 422: .invalidInput
        case 401: .unauthorized
        case 402: .paymentRequired
        case 403: .forbidden
        case 404: .notFound
        case 408: .timeout
        case 409: .conflict
        case 413: .tooLarge
        case 429: .rateLimited
        case 500...599: .serverError
        default: .unknown
        }
    }
}
