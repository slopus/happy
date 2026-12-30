#if canImport(UIKit)
import AVFAudio
import CallKit
import HappyCore
import HappyLayout
#if DEBUG
import LiveKit
#endif
import UIKit

/// The voice call: started from an agent connection's home or a Happy
/// account's (Happy CLI), shown as the bar across the window's top
/// (`ShellViewController`), bound to the one connection or account it
/// started on. Both are the same call, with the same bar, lifecycle,
/// sheets and free time (`CallAllowance`); only what its tools reach
/// differs (`SessionCallTargets`, `LegacyCallTargets`).
///
/// It behaves as a phone call (docs/agent-voice-call.md, "Principle:
/// behave like a phone call"): it goes on in the background and with the
/// phone locked (the `audio` background mode; the system's microphone
/// indicator shows it) until it is ended, with its conversations still
/// followed (`AppCoordinator.appStateChanged`). Audio taken from it (a
/// phone call, Siri, an alarm, a Happy Call) holds it, however long, and
/// it carries on after (`CallSession.hold`); a headset that goes leaves it
/// on the speaker, and a reset of the media services reconnects it,
/// carried over. It ends when it is hung up, drops, or the connection or
/// account changes. What each call said is kept for the connection's next
/// one (`CallHistory`), and a call that ends unasked plays
/// `CallDropSound`. Its audio session is `CallAudioSession`'s.
@MainActor
final class CallController {
    static let shared = CallController()
    /// Posted as `state` changes, for what shows it outside the bar: the
    /// header's call button (`CallBarButtonItem`).
    static let stateDidChange = Notification.Name("CallController.stateDidChange")

    private var session: CallSession?
    private var context: CallContext?
    private var targets: (any LiveCallTargets)?
    private var directoryWatch: Watch?
    private var directorySettle: DirectorySettle?
    private var connectionID: String?
    private weak var shell: ShellViewController?
    private var clock: Timer?
    private(set) var state: CallState = .idle
    /// A call has the microphone: dictation waits for it to end.
    var holdsMicrophone: Bool { state.isLive || regularCalls > 0 }
    private let audio = VoiceConnectionLifetime()
    private var regularCalls = 0
    private var systemInterrupted = false
    private var focus: String?
    private var observers: [NSObjectProtocol] = []
    #if DEBUG
    private var fixture: Task<Void, Never>?
    #endif

    /// The build's public hosted agent, if it has one (`CallAgent`).
    private static var grants: any CallGrantSource {
        CallAgent.hostedAgentId.map { PublicAgentCallGrants(agentId: $0) } ?? UnconfiguredCallGrants()
    }

    /// 20 free minutes in 30 days, or the subscription's 2 hours a month.
    private let allowance = CallAllowance(period: { Offers.shared.month() })
    private let offers = Offers.shared

    private init() {
        let center = NotificationCenter.default
        // Every audio object is gone: a new connection makes new ones.
        observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                CallAudioSession.shared.reset()
                self?.session?.reconnect()
            }
        })
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let interruption = CallInterruption(note.userInfo ?? [:])
            MainActor.assumeIsolated { if let interruption { self?.interrupted(interruption) } }
        })
        // A headset that goes is no reason to end: iOS moves the call to
        // its speaker (`.defaultToSpeaker`), as a phone call moves to the
        // phone, and a headset that comes takes it, as it takes a phone call.
        // Suspended on hold, the app may never hear the hold end: coming
        // back is its end, as WebRTC takes it, unless a phone call still
        // has the audio.
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.onHold != nil, !self.phoneCalls.calls.contains(where: { !$0.hasEnded }) else { return }
                self.interrupted(.ended(resume: true))
            }
        })
    }

    var isShowing: Bool { state.isShown }

    /// The voice button on an agent connection: a call on this
    /// connection, or the one already on.
    func start(session account: Session, from controller: UIViewController) {
        guard !account.isCloud || account.legacyVoice else { return }
        guard let shell = controller.view.window?.rootViewController as? ShellViewController else { return }
        if state.isLive, connectionID == account.accountID { return }
        guard !welcomes(over: shell, then: { [weak self, weak controller] in
            guard let controller else { return }
            self?.start(session: account, from: controller)
        }) else { return }
        let targets = SessionCallTargets(session: account, shell: shell)
        begin(binding: account.accountID, shell: shell, targets: targets, context: CallContext(targets: targets),
              history: CallHistory(store: account.offline.map { OfflineCallHistoryStore(offline: $0) })) {
            await Self.person(account)
        }
    }

    /// The voice button on a Happy account's home: a call over its
    /// sessions (Happy CLI's, and Happy Agent's over the relay), or the one
    /// already on. The same hosted agent, prompt, tools, bar and free time;
    /// only what the tools reach differs (`LegacyCallTargets`).
    func start(account: AccountSession, from controller: UIViewController) {
        guard let shell = controller.view.window?.rootViewController as? ShellViewController else { return }
        let binding = Self.binding(account)
        if state.isLive, connectionID == binding { return }
        guard !welcomes(over: shell, then: { [weak self, weak controller] in
            guard let controller else { return }
            self?.start(account: account, from: controller)
        }) else { return }
        let targets = LegacyCallTargets(session: account, context: shell.context, shell: shell)
        begin(binding: binding, shell: shell, targets: targets, context: CallContext(targets: targets),
              history: CallHistory(store: account.callHistoryFile.map { FileCallHistoryStore(url: $0) })) { nil }
    }

    /// What a call on a Happy account is bound to, as `connectionDidChange`
    /// is told: the signed-in account, until it signs out or another opens.
    static func binding(_ account: AccountSession) -> String {
        "happy:\(ObjectIdentifier(account))"
    }

    /// While a subscription is on sale, a device's first tap is voice's
    /// welcome instead of a call, once: its "Start Voice Session" calls
    /// (`then`), and from then on the button does. With nothing on sale
    /// there is no welcome. True when the tap went to the welcome, or an
    /// offer sheet already shows.
    private func welcomes(over shell: ShellViewController, then start: @escaping @MainActor () -> Void) -> Bool {
        if regularCalls > 0 {
            let alert = UIAlertController(title: Strings.HappyCalls.inProgress, message: nil, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: Strings.Call.ok, style: .default))
            Self.top(of: shell).present(alert, animated: true)
            return true
        }
        guard !offers.isShowing else { return true }
        guard offers.welcomes() else { return false }
        // Only its "Start Voice Session" calls; closing it, or buying there, starts nothing.
        Task { [weak self] in
            guard let self, await self.offers.ask(.welcome, over: Self.top(of: shell)) == .start else { return }
            start()
        }
        return true
    }

    /// One call, whatever its account: `targets` reach its conversations,
    /// `context` tells the agent of them, `history` is what its earlier
    /// calls said, `person` who it talks to in a team.
    private func begin(binding: String, shell: ShellViewController, targets: any LiveCallTargets, context: CallContext,
                       history: CallHistory, person: @escaping @MainActor () async -> String?) {
        #if DEBUG
        guard !Self.typedButAudible else { return }
        #endif
        close()
        self.shell = shell
        connectionID = binding
        let call = CallSession(grants: Self.grants, allowance: allowance, permission: {
            await AVAudioApplication.requestRecordPermission()
        }, lifetime: audio, history: history) { grant, request, events in
            try await ElevenLabsCallConnection.connect(grant: grant, request: request, events: events)
        }
        // Not the person's own end, nor the agent's goodbye: those were heard coming.
        call.onEnded = { ending in if ending.isUnexpected { CallDropSound.play() } }
        Task { [weak call] in
            await context.onRestart {
                await MainActor.run { call?.requestRestart() } ?? CallToolResult(text: #"{"ok":false,"reason":"The call has ended."}"#, isError: true)
            }
        }
        // What a read's refresh found after the read answered: context, never a cue.
        Task { [weak call] in
            await context.onReading { line in
                Task { @MainActor in call?.deliver(CallUpdate(context: [line])) }
            }
        }
        self.targets = targets
        self.context = context
        session = call
        call.onState = { [weak self, weak call] state in
            guard let self, let call, self.session === call else { return }
            // Ended, it hears from nothing more: only its bar stays, saying why.
            if case .ended = state { self.letGo() }
            self.show(state)
        }
        call.onOverflow = { [weak self, weak call] in
            Task {
                let update = await context.resync()
                guard let self, let call, self.session === call else { return }
                self.deliver(update)
            }
        }
        // The agent hung up: as if End were tapped, with no bar left.
        call.onHangUp = { [weak self, weak call] in
            guard let self, let call, self.session === call else { return }
            self.close()
        }
        call.onLevel = { [weak self, weak call] level in
            guard let self, let call, self.session === call else { return }
            self.shell?.callBar.update(level: level)
        }
        // Each callback belongs to this call: once it ends, or another one
        // starts, what it still says goes nowhere.
        targets.onChange = { [weak self, weak call] state in
            guard let self, let call, self.session === call else { return }
            Task {
                let update = await context.targetChanged(state)
                if self.session === call { self.deliver(update) }
            }
        }
        // A change to the sidebar settles for a second from the first one,
        // never longer, then goes as one update of what changed.
        let settle = DirectorySettle { [weak self, weak call] in
            guard let self, let call, self.session === call else { return }
            let update = await context.directoryUpdate()
            if self.session === call { self.deliver(update) }
        }
        directorySettle = settle
        directoryWatch = targets.watchDirectory { [weak self, weak call, weak settle] rows in
            guard let self, let call, self.session === call else { return }
            Task {
                guard await context.directoryChanged(rows), self.session === call else { return }
                settle?.changed()
            }
        }
        focus = targets.focusedNow
        call.start(language: nil, context: {
            let initial = await context.initial(previous: history.slots, person: await person())
            await Self.hold(await context.followed, in: targets)
            return initial
        }, tool: { call in
            let result = await context.handle(call)
            // A message makes where it went one the call hears from.
            await Self.hold(await context.followed, in: targets)
            return result
        })
        // A call that can't start says so in the bar; one that can starts connecting there.
        show(call.state)
    }

    /// The screen on top changed: the conversation in front is the call's
    /// focus, and the latest it has visited.
    func topDidChange() {
        guard state.isLive, let targets, let context else { return }
        let now = targets.focusedNow
        guard now != focus else { return }
        focus = now
        let call = session
        Task {
            let update = await context.focusChanged(to: now)
            guard session === call else { return }
            deliver(update)
            await Self.hold(await context.followed, in: targets)
        }
    }

    /// Who the call talks to, in a team: the person's name on this
    /// computer; nil outside one, or while it can't be read.
    private static func person(_ account: Session) async -> String? {
        guard account.home.userId != nil else { return nil }
        var name = account.profile.state.name
        if name.isEmpty { name = (try? await account.client.profile())?.name ?? "" }
        name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : name
    }

    /// Exactly the conversations the call hears from stay read: one that
    /// dropped out of the last visited is let go.
    private static func hold(_ followed: [String], in targets: any LiveCallTargets) async {
        for id in targets.following where !followed.contains(id) { await targets.follow(id, false) }
        for id in followed where !targets.following.contains(id) { await targets.follow(id, true) }
    }

    /// The window's connection or Happy account changed (`binding`): a
    /// call bound to another one ends.
    func connectionDidChange(to id: String?) {
        guard state.isShown, id != connectionID else { return }
        close()
    }

    private func deliver(_ update: CallUpdate) {
        guard !update.isEmpty else { return }
        session?.deliver(update)
    }

    /// End: the call, or the bar of one that ended; `ending` says why, for
    /// the call's history.
    func close(_ ending: CallEnding = .hungUp) {
        #if DEBUG
        fixture?.cancel(); fixture = nil
        #endif
        let old = session
        session = nil
        old?.stop(ending)
        letGo()
        connectionID = nil
        show(.idle)
    }

    /// What the call followed, let go of: its context and the conversations it held.
    private func letGo() {
        letGoOfHold()
        let context = self.context
        self.context = nil
        Task { await context?.close() }
        targets?.close()
        targets = nil
        directoryWatch?.invalidate()
        directoryWatch = nil
        directorySettle?.cancel()
        directorySettle = nil
        focus = nil
    }

    private var onHold: (call: CallSession, task: UIBackgroundTaskIdentifier)?
    /// Calls reported to the system, including Happy Calls.
    private let phoneCalls = CXCallObserver()

    /// Both engines use the process's single AVAudioSession. A Happy Call
    /// takes precedence, including when CallKit never posts an interruption.
    /// Wait for the SDK's actual teardown before opening the other engine.
    func takeAudioForHappyCall() async throws -> VoiceConnectionLifetime.Lease {
        regularCalls += 1
        if regularCalls == 1 {
            hold()
            session?.reconnect()
            NotificationCenter.default.post(name: Self.stateDidChange, object: self)
        }
        do { return try await audio.acquire() }
        catch { happyCallEnded(); throw error }
    }

    func happyCallEnded() {
        regularCalls -= 1
        guard regularCalls == 0 else { return }
        resumeIfPossible()
        NotificationCenter.default.post(name: Self.stateDidChange, object: self)
    }

    /// The system took the call's audio, or gave it back: the call is held
    /// meanwhile, however long, as a phone call is. In the background a task
    /// keeps the app running for as long as iOS gives one (about 30 s); past
    /// that the app is suspended, its connection may go, and the call is
    /// made again when the hold ends (`CallSession.resume`).
    private func interrupted(_ interruption: CallInterruption) {
        switch interruption {
        case .began:
            guard state.isLive else { return }
            systemInterrupted = true
            hold()
        case .ended:
            systemInterrupted = false
            resumeIfPossible()
        }
    }

    private func hold() {
        guard state.isLive, onHold == nil, let call = session else { return }
        call.hold()
        let task = UIApplication.shared.beginBackgroundTask(withName: "happy.call.hold") { [weak self] in
            MainActor.assumeIsolated { self?.endHoldTask() }
        }
        onHold = (call, task)
    }

    private func resumeIfPossible() {
        guard regularCalls == 0, !systemInterrupted, let held = onHold?.call else { return }
        letGoOfHold()
        guard session === held else { return }
        held.resume()
        // Its engine starts again on its own. If it doesn't, reconnect.
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, self.session === held, !held.isHeld, case .active = self.state, !CallAudioSession.isEngineRunning else { return }
            held.reconnect()
        }
    }

    private func endHoldTask() {
        guard let hold = onHold, hold.task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(hold.task)
        onHold = (hold.call, .invalid)
    }

    private func letGoOfHold() {
        endHoldTask()
        onHold = nil
        systemInterrupted = false
    }

    private func show(_ state: CallState) {
        let changed = self.state != state
        self.state = state
        if changed { NotificationCenter.default.post(name: Self.stateDidChange, object: self) }
        updateClock()
        guard let shell else { return }
        let bar = shell.callBar
        bar.onMute = { [weak self] in Task { await self?.session?.toggleMute() } }
        bar.onEnd = { [weak self] in self?.close() }
        bar.onTap = { [weak self] in
            switch self?.state {
            case .ended(.microphonePermission):
                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            default: break
            }
        }
        // The free time is used, on a tap or mid-call: the paywall, once,
        // full height in place of the bar, which goes; the voice button
        // shows it again.
        if state == .ended(.limitReached) {
            showPaywall()
            return close()
        }
        // A bar going away keeps what it last said while it slides out.
        if state.isShown { bar.apply(state, clock: clockText, animated: shell.callBarShown) }
        shell.setCallBarShown(state.isShown, animated: true)
        if !state.isShown { self.shell = nil }
    }

    /// The voice paywall over whatever is on top, unless an offer sheet
    /// already is. Bought there, the voice button calls again.
    private func showPaywall() {
        guard let shell, !offers.isShowing else { return }
        let now = Date().timeIntervalSince1970
        let freeAgain = allowance.freeAgain(after: now).flatMap { $0 > now ? Date(timeIntervalSince1970: $0) : nil }
        offers.show(.used(freeAgain: freeAgain), over: Self.top(of: shell))
    }

    private static func top(of shell: UIViewController) -> UIViewController {
        var top = shell
        while let next = top.presentedViewController { top = next }
        return top
    }

    private var clockText: String? {
        guard case .active(_, _, let since) = state else { return nil }
        return Self.clock(seconds: Int(max(0, Date().timeIntervalSince1970 - since)))
    }

    private func updateClock() {
        guard case .active = state else {
            clock?.invalidate()
            clock = nil
            return
        }
        guard clock == nil else { return }
        clock = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let shell = self.shell else { return }
                shell.callBar.apply(self.state, clock: self.clockText, animated: false)
            }
        }
    }

    /// Telegram's call clock: m:ss, then h:mm:ss.
    static func clock(seconds: Int) -> String {
        if seconds < 3600 { return String(format: "%d:%02d", seconds / 60, seconds % 60) }
        return String(format: "%d:%02d:%02d", seconds / 3600, (seconds % 3600) / 60, seconds % 60)
    }

    #if DEBUG
    /// Test runs only, from the launch environment: `HAPPY_CALL_INTRO=due`
    /// shows the welcome again (`seen`: never), `HAPPY_CALL_USED=1` spends the free time
    /// (a 20-minute call that ended now), and `HAPPY_CALL_STEPS` presses
    /// what a person would, one step every 3 s: `tap` the voice button,
    /// `subscribe`, `session` or `close` on voice's sheet on top, `dismiss` an alert,
    /// the bar's `mute` (again to unmute) and `end`; any other word waits. Each step logs what is
    /// on top and the call's state (`[call-steps]`).
    func applyTestEnvironment(tap: @escaping @MainActor () -> Void) {
        let environment = ProcessInfo.processInfo.environment
        if environment["HAPPY_CALL_INTRO"] == "due" { UserDefaults.standard.removeObject(forKey: CallIntro.key) }
        if environment["HAPPY_CALL_INTRO"] == "seen" { offers.intro.seen() }
        if environment["HAPPY_CALL_USED"] == "1" {
            let now = Date().timeIntervalSince1970
            allowance.record(call: "test-used", from: now - CallAllowance.freeSeconds, to: now)
        }
        if let typed = environment["HAPPY_CALL_TYPE"]?.split(separator: "|").map(String.init), !typed.isEmpty {
            // Typed, the call is silent: no microphone and no speaker, as the
            // harness's live check (`CallLiveCheck`). A run that can't be
            // silent makes no call at all.
            try? AudioManager.shared.setManualRenderingMode(true)
            Self.typedButAudible = !AudioManager.shared.isManualRenderingMode
            CallDropSound.muted = true
            print("[call-type] silent: \(!Self.typedButAudible)")
            Task { await Self.typeTurns(typed) }
        }
        guard let steps = environment["HAPPY_CALL_STEPS"]?.split(separator: ",").map(String.init) else { return }
        Task { [weak self] in
            for step in steps {
                try? await Task.sleep(for: .seconds(3))
                guard let self else { return }
                let sheet = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first.map(Self.top(of:)) as? CallSheetViewController
                switch step {
                case "tap": tap()
                case "subscribe": sheet?.subscribe?.sendActions(for: .touchUpInside)
                case "session": if sheet?.session.isEnabled == true { sheet?.session.sendActions(for: .touchUpInside) }
                case "close": sheet?.close.sendActions(for: .primaryActionTriggered)
                // The bar's own buttons, as a finger presses them.
                case "mute": self.shell?.callBar.onMute?()
                case "end": self.shell?.callBar.onEnd?()
                case "dismiss": (UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first.map(Self.top(of:)) as? UIAlertController)?.dismiss(animated: true)
                default: break
                }
                try? await Task.sleep(for: .seconds(1))
                let top = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first.map(Self.top(of:))
                let shown = (top as? CallSheetViewController).map { "\($0.screen)" } ?? top.map { String(describing: type(of: $0)) } ?? "nothing"
                print("[call-steps] \(step) -> top \(shown), call \(self.state), intro due \(self.offers.intro.due), bar \(self.state.isShown)")
            }
            print("[call-steps] done")
        }
    }

    /// A typed run (`HAPPY_CALL_TYPE`) that couldn't silence the audio: it calls no one.
    private static var typedButAudible = false

    /// `HAPPY_CALL_TYPE=first|second|…`: the person's turns typed into the
    /// live call (`CallProbe.type`), each once the agent has answered the one
    /// before, as Android's live check types its prompts: a real call with
    /// no one to speak, logged as `[call-type]` with the agent's answers.
    private static func typeTurns(_ prompts: [String]) async {
        func agentLines() -> Int { CallProbe.transcript.filter { $0.role == "agent" }.count }
        /// The agent has said more than `lines` lines and been quiet for 2 s, or `limit` passed.
        func answered(after lines: Int, limit: Double) async -> Bool {
            let end = Date().addingTimeInterval(limit)
            var quietSince: Date?
            while Date() < end {
                try? await Task.sleep(for: .milliseconds(250))
                guard agentLines() > lines, !CallProbe.agentSpeaking else { quietSince = nil; continue }
                if let since = quietSince { if Date().timeIntervalSince(since) >= 2 { return true } } else { quietSince = Date() }
            }
            return false
        }
        let connected = Date().addingTimeInterval(90)
        while CallProbe.type == nil || CallProbe.transcript.isEmpty, Date() < connected { try? await Task.sleep(for: .milliseconds(250)) }
        guard CallProbe.type != nil else { return print("[call-type] never connected") }
        // The agent's greeting first.
        _ = await answered(after: 0, limit: 20)
        for prompt in prompts {
            let lines = agentLines()
            print("[call-type] \(prompt)")
            CallProbe.type?(prompt)
            if await !answered(after: lines, limit: 90) { print("[call-type] no answer") }
            for line in CallProbe.transcript.filter({ $0.role == "agent" }).dropFirst(lines) { print("[call-type] agent: \(line.text)") }
        }
        print("[call-type] done")
    }

    /// Screenshots only: draws the bar in one state from a script, with no
    /// microphone, provider or grant (`HAPPY_CALL_FIXTURE`), or `cycle`
    /// through them all and out again. Never a call.
    func showFixture(_ name: String, from controller: UIViewController) {
        // Home may be under a screen pushed meanwhile (`HAPPY_CALL_DELAY`): its window is the scene's.
        let window = controller.view.window ?? UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        guard let shell = window?.rootViewController as? ShellViewController else { return }
        close()
        self.shell = shell
        let since = Date().timeIntervalSince1970 - 42
        let states: [String: CallState] = [
            "connecting": .connecting,
            "listening": .active(.listening, muted: false, since: since),
            "speaking": .active(.agentSpeaking, muted: false, since: since),
            "user": .active(.userSpeaking, muted: false, since: since),
            "muted": .active(.listening, muted: true, since: since),
            "ended": .ended(.connection),
            "limit": .ended(.limitReached),
        ]
        let script: [(CallState, Double)]
        if name == "cycle" {
            script = [(.connecting, 2), (states["listening"]!, 2), (states["speaking"]!, 4), (states["user"]!, 3),
                      (states["muted"]!, 2), (.idle, 2), (states["speaking"]!, 3), (.idle, 1)]
        } else if let state = states[name] {
            script = [(state, .infinity)]
        } else { return }
        fixture = Task { [weak self, weak shell] in
            var phase = 0.0
            for (state, seconds) in script {
                guard let self, let shell, !Task.isCancelled else { return }
                self.shell = shell
                self.show(state)
                shell.callBar.onEnd = { [weak self] in self?.close() }
                let until = Date().addingTimeInterval(seconds.isFinite ? seconds : 1e9)
                while Date() < until, !Task.isCancelled {
                    phase += 0.12
                    let speaking: Bool = if case .active(let activity, let muted, _) = state { activity != .listening && !muted } else { false }
                    shell.callBar.update(level: speaking ? 0.7 + 0.6 * sin(phase) * sin(phase * 0.37) : 0)
                    try? await Task.sleep(for: .milliseconds(100))
                }
            }
        }
    }
    #endif
}

/// An `AVAudioSession.interruptionNotification`, as the call reads it.
private enum CallInterruption {
    case began
    /// With whether the system says the audio may resume (`.shouldResume`).
    case ended(resume: Bool)

    init?(_ info: [AnyHashable: Any]) {
        switch (info[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:)) {
        case .began?: self = .began
        case .ended?:
            let options = AVAudioSession.InterruptionOptions(rawValue: info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            self = .ended(resume: options.contains(.shouldResume))
        default: return nil
        }
    }
}
#endif
