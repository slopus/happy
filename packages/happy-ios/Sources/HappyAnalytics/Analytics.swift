import Foundation
import HappyCore
import HappyWire

/// The app's one way to send an analytics event (docs/analytics-catalog.json).
/// Until `start` is given a destination it sends nothing, so tests, harnesses
/// and previews never do; `launch` gives none to debug builds, test runs,
/// UI automation or a build without a PostHog key. Nothing is recorded until
/// every signed-in account's setting has been read and allows it, nor while
/// anyone here has opted out (`AnalyticsConsent`); opting out deletes all
/// of analytics' state, the install id included.
@MainActor
public final class Analytics {
    public static let shared = Analytics()

    /// The common properties that follow the agent the app is looking at.
    public struct Agent: Equatable, Sendable {
        public var location: AnalyticsEvent.AgentLocation
        public var os: AnalyticsEvent.AgentOS?
        public var version: String?

        public init(location: AnalyticsEvent.AgentLocation, os: AnalyticsEvent.AgentOS? = nil, version: String? = nil) {
            self.location = location; self.os = os; self.version = version
        }
    }

    public struct Setup: Sendable {
        public var destination: AnalyticsEngine.Destination
        public var transport: HTTPTransport
        /// Where the install id is kept, the one thing analytics keeps.
        public var storage: KeyValueStore
        public var variant: AppVariant
        public var appVersion: String
        public var osVersion: OperatingSystemVersion
        public var deviceClass: AnalyticsEvent.DeviceClass
        /// The PostHog key `/flags` is asked with for the migration card;
        /// nil asks nothing, as in a debug run.
        public var flagKey: String?

        public init(destination: AnalyticsEngine.Destination, transport: HTTPTransport, storage: KeyValueStore, variant: AppVariant,
                    appVersion: String, osVersion: OperatingSystemVersion, deviceClass: AnalyticsEvent.DeviceClass,
                    flagKey: String? = nil) {
            self.destination = destination; self.transport = transport; self.storage = storage; self.variant = variant
            self.appVersion = appVersion; self.osVersion = osVersion; self.deviceClass = deviceClass; self.flagKey = flagKey
        }
    }

    /// A foreground after this long in the background is a new visit.
    public static let reopenAfter: TimeInterval = 30 * 60
    /// How often the queue goes while the app is in front.
    public var flushInterval: Duration = .seconds(30)

    public private(set) var consent = AnalyticsConsent(storage: InMemoryKeyValueStore())
    /// Nothing of an earlier launch was kept on the phone as this one
    /// started: no install id, and no opt-out, which deletes that id.
    public private(set) var isNewInstall = false
    /// The agent being looked at, read as each event is made.
    public var agent: () -> Agent? = { nil }
    /// Who an event's account is (`AnalyticsIdentity`), read as it is made.
    var identity: (EventAccount) -> AnalyticsIdentity = { _ in .none }
    /// The account on screen, by its id on this phone (never sent): what
    /// tells an account switch that happened from one that didn't.
    var shownAccount: () -> String? = { nil }
    /// Whether the phone has an account besides the event's, read as a
    /// sign-in is recorded: it is then adding one, not on its first.
    var hasOtherAccounts: (EventAccount) -> Bool = { _ in false }
    /// What `app_opened` carries, read as it is made.
    public var appConfig: @MainActor @Sendable () async -> AnalyticsEvent.AppConfig = { .init() }
    public var now: () -> Date = Date.init

    private(set) var engine: AnalyticsEngine?
    /// PostHog's flags (the migration card's), which only
    /// this module asks for.
    var flags: [FeatureFlag] = FeatureFlag.all
    private(set) var flagAsk: FeatureFlagAsk?
    var flagAsking: Task<Void, Never>?
    private var fixed: [String: JSONValue] = [:]
    private var opened = false
    private var backgroundedAt: Date?
    private var foreground = false
    /// A launch or return seen before the accounts' settings were read:
    /// its `app_opened` (cold or not) goes once they allow it.
    private var waitingOpen: Bool?
    private var ticker: Task<Void, Never>?
    private(set) var pending: Task<Void, Never>?
    /// Bumped by each opt-out: work handed on before it is dropped unrun,
    /// however long it waited behind a slow request.
    private(set) var generation = 0
    /// `conversation_created` for new work sent but not yet made, by its
    /// conversation's id, with the account it was sent in; it goes once
    /// the core says it was made.
    var opening: [String: (event: AnalyticsEvent, origin: Origin)] = [:]
    /// The account each piece of new work began in, by its conversation's
    /// id, for its `task_created` or `bot_created` when it ends.
    var starts: [String: Origin] = [:]
    static let openingLimit = 20
    var accountsBridge: AccountsBridge?
    /// Whether the person owns each Happy Cloud server, by its connection,
    /// as its `GET /v0/permissions` last said: `member_role`. In memory.
    var owners: [String: Bool] = [:]
    /// Each server's onboarding walked on this phone this launch, by its
    /// connection: when each gate was last shown, for its duration.
    var walks: [String: OnboardingWalk] = [:]
    /// The surface Happy Cloud's sign-in will say, read as it was offered.
    var cloudSurface: AnalyticsEvent.OnboardingSurface?
    /// The same, kept for the flow's steps after the sign-in.
    var cloudFlowSurface: AnalyticsEvent.OnboardingSurface?
    /// The screens on a getting-in step now, each until it leaves.
    var stepsShown: [ShownStep] = []
    var stepArrivals = 0
    /// When each screen last sent `screen_viewed`.
    var screensShown: [AnalyticsEvent.Screen: Date] = [:]
    /// The place that last arrived on top: the next one's `previous_screen`.
    var shownPlace: AnalyticsEvent.Place?
    /// Each getting-in step's latest arrival, the surface it said and the
    /// account it was for: what leaving it and its controls say.
    var stepArrivedAt: [AnalyticsEvent.OnboardingStep: Date] = [:]
    var stepSurfaces: [AnalyticsEvent.OnboardingStep: AnalyticsEvent.OnboardingSurface] = [:]
    var stepAccounts: [AnalyticsEvent.OnboardingStep: EventAccount] = [:]
    /// The server being set up in the onboarding chat, which isn't open yet,
    /// while its cards' `owner` lives: the sheets they open are its own.
    var chatSheets: (owner: () -> AnyObject?, connection: String)?

    public init() {}

    /// Called once at launch, by the app alone: `consent` is the switch
    /// Settings shows, and with a `setup` (a build that may send) sending starts.
    public func start(_ setup: Setup?, consent: AnalyticsConsent) {
        self.consent = consent
        guard let setup else { return }
        engine = AnalyticsEngine(destination: setup.destination, transport: setup.transport, storage: setup.storage)
        flagAsk = setup.flagKey.map { FeatureFlagAsk(apiKey: $0, keys: flags.map(\.key), transport: setup.transport) }
        fixed = [
            "client": .word(AnalyticsEvent.AnalyticsClient.ios),
            "app_version": AnalyticsSchema.version(setup.appVersion).map(JSONValue.string) ?? .string("0.0.0"),
            "flavor": .word(AnalyticsEvent.AnalyticsFlavor(setup.variant)),
            "os": .word(AnalyticsEvent.AnalyticsOS.ios),
            "os_version": .string(AnalyticsSchema.osVersion(major: setup.osVersion.majorVersion, minor: setup.osVersion.minorVersion)),
            "device_class": .word(setup.deviceClass),
        ]
        consent.onChange = { [weak self] in self?.consentChanged() }
        consentChanged()
    }

    /// The app's launch: the switch Settings shows, always; sending only
    /// from a build that may (`destination`), and PostHog's `/flags` for the
    /// migration card only from a release one, both with the PostHog key
    /// in `bundle`, and never following a redirect. `debug` is the build's.
    public func launch(bundle: Bundle, debug: Bool, variant: AppVariant, appVersion: String, tablet: Bool) {
        let apiKey = Self.apiKey(bundle: bundle)
        let storage = UserDefaultsStore(suiteName: "happy-analytics")
        let consent = AnalyticsConsent(storage: storage)
        isNewInstall = Self.isNewInstall(storage)
        let destination = Self.destination(apiKey: apiKey, debug: debug, automated: Self.isAutomated(),
                                           environment: ProcessInfo.processInfo.environment)
        let setup = destination.map {
            Setup(destination: $0, transport: NoRedirectURLSessionTransport(), storage: storage, variant: variant, appVersion: appVersion,
                  osVersion: ProcessInfo.processInfo.operatingSystemVersion, deviceClass: tablet ? .tablet : .phone,
                  flagKey: debug ? nil : apiKey)
        }
        start(setup, consent: consent)
    }

    static func isNewInstall(_ storage: KeyValueStore) -> Bool {
        storage.string(forKey: AnalyticsEngine.installKey) == nil && storage.string(forKey: AnalyticsConsent.deviceKey) == nil
    }

    /// `event`, as one of `account`'s: the account the action happened in,
    /// else the one on screen.
    public func log(_ event: AnalyticsEvent, in account: EventAccount = .shown) {
        log(event, from: origin(account))
    }

    /// The account an action began in, and the agent then shown, read as
    /// it begins: its event goes as theirs whatever is on screen when it
    /// ends. Kept in memory only.
    struct Origin {
        fileprivate let common: [String: JSONValue]
    }

    func origin(_ account: EventAccount = .shown) -> Origin {
        Origin(common: common(account))
    }

    /// `event`, as one of the account `origin` read.
    func log(_ event: AnalyticsEvent, from origin: Origin) {
        let common = origin.common, at = now()
        run { await $0.record(event, common: common, at: at) }
    }

    /// Whether events are recorded now. What an event will carry later (a
    /// walk's gates, an action's account) is kept only meanwhile, so
    /// nothing done while analytics was off or unsettled goes after.
    var isRecording: Bool { recording != nil }

    /// An error state shown to the person (`error_shown`, throttled).
    public func errorShown(_ area: AnalyticsEvent.ErrorArea, _ code: AnalyticsEvent.ErrorCode) {
        let common = common(), at = now()
        run { await $0.recordError(area: area, code: code, common: common, at: at) }
    }

    /// A failure card drawn in the conversation the person is looking at.
    public func failureShown(messageID: String, createdAt: Date, _ event: AnalyticsEvent) {
        let common = common(), at = now()
        run { await $0.recordFailureShown(messageID: messageID, createdAt: createdAt, event, common: common, at: at) }
    }

    // MARK: Lifecycle

    /// `app_opened` on the first foreground, and again after half an hour
    /// away; before the accounts are read, once they allow it. Then a flush
    /// every 30 s.
    public func appBecameActive() {
        let at = now()
        let cold = !opened
        let reopened = backgroundedAt.map { at.timeIntervalSince($0) >= Self.reopenAfter } ?? false
        opened = true
        foreground = true
        backgroundedAt = nil
        ConnectionWatch.shared.setForeground(true)
        if cold || reopened {
            if consent.isSettled { recordOpened(cold: cold) } else { waitingOpen = cold }
        }
        if recording != nil { startTicker() }
        // PostHog's flags, asked again each time the app comes back.
        refreshFlags()
    }

    private func recordOpened(cold: Bool) {
        let common = common(), config = appConfig, at = now(), generation = generation
        run { [weak self] engine in
            let config = await config()
            // Opted out while the settings were read: nothing of it goes.
            guard await self?.isCurrent(generation) == true else { return }
            await engine.record(.appOpened(isColdStart: cold, config: config), common: common, at: at)
        }
    }

    private func startTicker() {
        ticker?.cancel()
        let interval = flushInterval
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: interval)
                guard !Task.isCancelled, let self, recording != nil else { return }
                let at = now()
                run { await $0.flush(now: at) }
            }
        }
    }

    /// Flushes once. `finish` runs when it is done.
    public func appEnteredBackground(finish: @escaping @MainActor () -> Void = {}) {
        backgroundedAt = now()
        foreground = false
        ConnectionWatch.shared.setForeground(false)
        ticker?.cancel()
        ticker = nil
        guard recording != nil else { return finish() }
        let at = now()
        run { await $0.flush(now: at) }
        let last = pending
        Task {
            await last?.value
            finish()
        }
    }

    /// The engine while every account here allows analytics, else nil.
    private var recording: AnalyticsEngine? { consent.isSettled && !consent.isOptedOut ? engine : nil }

    func isCurrent(_ generation: Int) -> Bool { self.generation == generation && recording != nil }

    private func consentChanged() {
        updateFlags()
        guard let engine else { return }
        if consent.isOptedOut {
            stop(engine)
            return
        }
        guard consent.isSettled else { return }
        chain(engine) { await $0.resume() }
        let generation = generation
        Happenings.observe { [weak self] happening in
            Task { @MainActor in
                guard let self, self.isCurrent(generation) else { return }
                self.receive(happening)
            }
        }
        if let cold = waitingOpen {
            waitingOpen = nil
            recordOpened(cold: cold)
        }
        // Back on while the app is in front: the flushes start again.
        if foreground { startTicker() }
        // The flags, as soon as consent allows.
        refreshFlags()
    }

    /// Opted out: the observers stop, everything handed on so far is
    /// dropped, and the engine's state and the install id go now, not
    /// behind a request on its way.
    private func stop(_ engine: AnalyticsEngine) {
        ticker?.cancel()
        ticker = nil
        waitingOpen = nil
        opening = [:]
        starts = [:]
        owners = [:]
        walks = [:]
        cloudSurface = nil
        cloudFlowSurface = nil
        stepsShown = []
        screensShown = [:]
        shownPlace = nil
        stepArrivedAt = [:]
        stepSurfaces = [:]
        stepAccounts = [:]
        chatSheets = nil
        flagAsking?.cancel()
        flagAsking = nil
        for flag in flags { flag.store(nil) }
        Happenings.observe(nil)
        ConnectionWatch.shared.reset()
        generation += 1
        pending = Task { await engine.clear() }
    }

    /// Hands `work` to the engine after everything handed to it before, so
    /// events keep their order. Nothing is kept for later: before the
    /// accounts are read, or opted out, it is dropped.
    private func run(_ work: @escaping @Sendable (AnalyticsEngine) async -> Void) {
        guard let engine = recording else { return }
        chain(engine, work)
    }

    private func chain(_ engine: AnalyticsEngine, _ work: @escaping @Sendable (AnalyticsEngine) async -> Void) {
        let previous = pending, generation = generation
        pending = Task { [weak self] in
            await previous?.value
            guard let self, isCurrent(generation) else { return }
            await work(engine)
        }
    }

    private func common(_ account: EventAccount = .shown) -> [String: JSONValue] {
        var common = fixed.merging(identity(account).properties) { $1 }
        let agent = agent()
        common["agent_location"] = .word(agent?.location)
        common["agent_os"] = .word(agent?.os)
        common["happy_agent_version"] = AnalyticsSchema.version(agent?.version).map(JSONValue.string) ?? .null
        return common
    }

    // MARK: Where events go

    /// The destination a build sends to, or nil when it must send nothing:
    /// no key, a test or UI-automation run, or a debug build, which sends
    /// only to a capture endpoint on this machine it was given
    /// (`HAPPY_ANALYTICS_CAPTURE`), so it can never reach PostHog.
    public nonisolated static func destination(apiKey: String?, debug: Bool, automated: Bool, environment: [String: String]) -> AnalyticsEngine.Destination? {
        guard !automated else { return nil }
        if debug {
            guard let capture = environment["HAPPY_ANALYTICS_CAPTURE"].flatMap(URL.init(string:)),
                  capture.scheme == "http" || capture.scheme == "https",
                  let host = capture.host, ["127.0.0.1", "::1", "[::1]", "localhost"].contains(host.lowercased()) else { return nil }
            return AnalyticsEngine.Destination(apiKey: apiKey ?? "capture", url: capture)
        }
        return apiKey.map { AnalyticsEngine.Destination(apiKey: $0) }
    }

    /// XCTest loaded or configured, or a harness screen (`-screen`).
    public nonisolated static func isAutomated(environment: [String: String] = ProcessInfo.processInfo.environment,
                                               arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        environment.keys.contains { $0.hasPrefix("XCTest") } || arguments.contains("-screen") || NSClassFromString("XCTestCase") != nil
    }
}

/// Whether this phone may send analytics: its own switch in Settings, which
/// a phone with only agent connections needs, and each signed-in Happy
/// account's synced `analyticsOptOut`, as read this launch and followed
/// since. Any one of them off is off for everything, and until every
/// account's setting has been read it is off too. Only the switch is kept
/// on the phone; a stored value it can't read counts as off.
@MainActor
public final class AnalyticsConsent {
    static let deviceKey = "analytics.deviceOptOut"

    private let storage: KeyValueStore
    /// The signed-in accounts that opted out, in memory only.
    private var accounts: Set<String> = []
    /// Each account's live changes so far, so a read that began before one
    /// doesn't undo it.
    public private(set) var revisions: [String: Int] = [:]
    public private(set) var deviceOptOut: Bool
    var onChange: (() -> Void)?

    public init(storage: KeyValueStore) {
        self.storage = storage
        // Off is "1"; anything stored but that can't be read is off too.
        deviceOptOut = storage.string(forKey: Self.deviceKey) != nil
    }

    public var isOptedOut: Bool { deviceOptOut || !accounts.isEmpty }
    /// Every signed-in account's stored setting has been read this launch.
    /// Until then nothing is recorded.
    public private(set) var isSettled = false

    /// Every signed-in account's stored `analyticsOptOut`, read after the
    /// accounts are restored, from a read that began at `since`
    /// (`revisions`). Accounts not listed are no longer signed in; one that
    /// changed live after the read began keeps what it changed to.
    public func settle(_ optOuts: [String: Bool], since: [String: Int]) {
        var next = Set<String>()
        for (id, optedOut) in optOuts {
            let changed = revisions[id, default: 0] != since[id, default: 0]
            if changed ? accounts.contains(id) : optedOut { next.insert(id) }
        }
        isSettled = true
        accounts = next
        onChange?()
    }

    /// Settings' switch. False when off couldn't be written down: it is off
    /// now, but the next launch won't know.
    @discardableResult
    public func setDeviceOptOut(_ optedOut: Bool) -> Bool {
        guard deviceOptOut != optedOut else { return true }
        deviceOptOut = optedOut
        storage.set(optedOut ? "1" : nil, forKey: Self.deviceKey)
        onChange?()
        return (storage.string(forKey: Self.deviceKey) != nil) == optedOut
    }

    /// A Happy account's setting, as its settings arrived.
    public func setAccount(_ id: String, optedOut: Bool) {
        revisions[id, default: 0] += 1
        var next = accounts
        if optedOut { next.insert(id) } else { next.remove(id) }
        update(next)
    }

    /// The accounts still signed in; any other's setting no longer counts.
    public func keepAccounts(_ ids: Set<String>) {
        // Before the accounts are read, an empty list means nothing yet.
        guard isSettled else { return }
        update(accounts.intersection(ids))
    }

    private func update(_ next: Set<String>) {
        guard next != accounts else { return }
        let was = isOptedOut
        accounts = next
        if was != isOptedOut { onChange?() }
    }
}
