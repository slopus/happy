#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Happy Calls on a channel's page: the call button in its header, the
/// strip under the header for the call going on there (the phone's own, one
/// ringing for the person, or one to join), and the calls its call messages
/// refer to, as their cards. Shown only while the server offers calls; a call going
/// on here still finishes when it stops. A port of the desktop's call
/// button, join banner, incoming card and call bar, as a phone has room
/// for them.
@MainActor
final class HappyCallChannel {
    let store: HappyCallsStore
    let channelId: String
    private let me: () -> String?
    private(set) var state = HappyCallsStore.State()
    let strip = HappyCallStripView()
    /// The header changed (the button came, went or turned into hang-up).
    var onHeader: (() -> Void)?
    /// The calls the transcript's call messages show changed.
    var onEntries: (() -> Void)?
    /// The strip came, went or changed size.
    var onStrip: (() -> Void)?
    /// What the call is in, as the header names it.
    var title: () -> String = { "" }
    weak var host: UIViewController?
    private var following: Task<Void, Never>?
    private var clock: Timer?
    private(set) var entries = ChannelChat.Calls()
    private var shownFailure: String?
    /// The recording playing, for its call.
    private weak var player: HappyCallRecordingViewController?

    init(store: HappyCallsStore, channelId: String, me: @escaping () -> String?) {
        self.store = store
        self.channelId = channelId
        self.me = me
        strip.onButton = { [weak self] action in self?.tapped(action) }
    }

    func start() {
        guard following == nil else { return }
        let store = store
        following = Task { [weak self] in
            for await state in await store.states() {
                guard let self, !Task.isCancelled else { return }
                self.take(state)
            }
        }
        let channelId = channelId
        Task { await store.channelOpen(channelId) }
    }

    func stop() {
        following?.cancel()
        following = nil
        clock?.invalidate()
        clock = nil
        let (store, channelId) = (store, channelId)
        Task { await store.channelClose(channelId) }
    }

    /// The calls the transcript's call messages refer to: those not held are read.
    func want(_ callIds: [String]) {
        guard !callIds.isEmpty else { return }
        let store = store
        Task { await store.want(callIds) }
    }

    /// A call message was deleted: its call went with it.
    func messageDeleted(callId: String) {
        guard !entries.gone.contains(callId) else { return }
        let store = store
        Task { await store.messageDeleted(callId: callId) }
    }

    // MARK: State

    /// The phone's own call, when it is in this channel.
    var activeHere: HappyCallsStore.Active? { state.active?.channelId == channelId ? state.active : nil }
    var ringingHere: HappyCallWire.Call? { state.incoming.first { $0.channelId == channelId } }
    var liveHere: HappyCallWire.Call? { state.live(in: channelId) }

    private func take(_ next: HappyCallsStore.State) {
        let before = state
        state = next
        if before.available != next.available || (before.active?.channelId == channelId) != (next.active?.channelId == channelId)
            || (before.live(in: channelId) == nil) != (next.live(in: channelId) == nil) { onHeader?() }
        let joinedId = activeHere?.callId
        var made = ChannelChat.Calls(gone: next.gone)
        for call in next.held.values where call.channelId == channelId {
            var entry = HappyCallEntry(call, recording: next.recordings[call.id])
            entry.joined = call.id == joinedId
            made.held[call.id] = entry
        }
        if made != entries {
            entries = made
            onEntries?()
        }
        // A call deleted takes its recording with it.
        if let player, next.gone.contains(player.callId) { player.dismiss(animated: true) }
        stripUpdate()
        if let failure = next.failure, failure != shownFailure {
            shownFailure = failure
            failureShow(failure)
        } else if next.failure == nil {
            shownFailure = nil
        }
    }

    private func failureShow(_ words: String) {
        guard let host, host.presentedViewController == nil else { return }
        let alert = UIAlertController(title: nil, message: words, preferredStyle: .alert)
        let store = store
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default) { _ in Task { await store.failureDismiss() } })
        host.present(alert, animated: true)
    }

    // MARK: Header

    /// The header's call button: start or join, or hang up while the phone
    /// is in this channel's call. None while calls aren't offered.
    func headerItem() -> UIBarButtonItem? {
        let inCall = activeHere != nil
        guard state.available || inCall else { return nil }
        let item = UIBarButtonItem(image: inCall ? Self.hangUpImage : .icon(.ionicons("call-outline"), size: 22),
                                   primaryAction: UIAction { [weak self] _ in self?.headerTapped() })
        item.accessibilityIdentifier = "happy-call"
        item.accessibilityLabel = inCall ? Strings.HappyCalls.leaveCall : liveHere == nil ? Strings.HappyCalls.startCall : Strings.HappyCalls.joinCall
        if inCall { item.tintColor = UIColor(Palette.callHangUp) }
        return item
    }

    private static var hangUpImage: UIImage {
        UIImage(systemName: "phone.down.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)) ?? UIImage()
    }

    private func headerTapped() {
        if activeHere != nil {
            HappyCallKit.shared.hangUp(store: store)
            return
        }
        if let live = liveHere { ask(join: live.id) } else { ask(join: nil) }
    }

    /// Asks first, with the one line every call says before anyone joins.
    private func ask(join callId: String?) {
        guard let host else { return }
        typealias S = Strings.HappyCalls
        let busy = state.active != nil
        let alert = UIAlertController(title: callId == nil ? S.startQuestion : S.joinQuestion, message: busy ? S.endsCurrent : S.recordedNotice, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: S.cancel, style: .cancel))
        let confirm = UIAlertAction(title: callId == nil ? S.startCall : S.joinCall, style: .default) { [weak self] _ in self?.go(join: callId) }
        alert.addAction(confirm)
        alert.preferredAction = confirm
        host.present(alert, animated: true)
    }

    private func go(join callId: String?) {
        if let callId {
            HappyCallKit.shared.join(callId: callId, channelId: channelId, title: title(), store: store)
        } else {
            HappyCallKit.shared.start(channelId: channelId, title: title(), store: store)
        }
    }

    // MARK: Transcript

    /// A call's card was tapped: join it while it goes on, play its recording once ready.
    func open(_ callId: String) {
        guard let entry = entries.held[callId] else { return }
        if entry.status != .ended {
            if entry.joined { return }
            if entry.status == .ringing, ringingHere?.id == callId {
                HappyCallKit.shared.join(callId: callId, channelId: channelId, title: title(), store: store)
            } else {
                ask(join: callId)
            }
            return
        }
        guard case .ready = entry.recording, let host else { return }
        let player = HappyCallRecordingViewController(store: store, callId: callId, title: title(), startedAt: entry.startedAt)
        self.player = player
        host.present(UINavigationController(rootViewController: player), animated: true)
    }

    // MARK: Strip

    enum Strip: Equatable {
        case none
        case active(HappyCallsStore.Active)
        case ringing(HappyCallWire.Call)
        case live(HappyCallWire.Call)
    }

    var stripState: Strip {
        if let active = activeHere { return .active(active) }
        if state.available, let ringing = ringingHere { return .ringing(ringing) }
        if state.available, let live = liveHere, live.status == .active { return .live(live) }
        return .none
    }

    private func stripUpdate() {
        let shown = stripState
        let wasHidden = strip.isHidden
        strip.show(shown, busy: state.active != nil && activeHere == nil, now: Date().timeIntervalSince1970 * 1000)
        strip.isHidden = shown == .none
        // The clock runs while a call shows its length.
        let ticks: Bool = switch shown {
        case .active(let active): active.phase == .live
        case .live: true
        default: false
        }
        if ticks, clock == nil {
            clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.stripTick() }
            }
        } else if !ticks {
            clock?.invalidate()
            clock = nil
        }
        if wasHidden != strip.isHidden || strip.needsMeasure { onStrip?() }
    }

    private func stripTick() {
        strip.show(stripState, busy: state.active != nil && activeHere == nil, now: Date().timeIntervalSince1970 * 1000)
        if strip.needsMeasure { onStrip?() }
    }

    private func tapped(_ action: HappyCallStripView.Action) {
        switch action {
        case .mute:
            guard let active = activeHere else { return }
            if case .unavailable = active.microphone {
                Task { [store] in await store.microphoneRetry() }
            } else {
                HappyCallKit.shared.mutedUpdate(!active.muted, store: store)
            }
        case .leave:
            HappyCallKit.shared.hangUp(store: store)
        case .accept:
            guard let call = ringingHere else { return }
            HappyCallKit.shared.join(callId: call.id, channelId: channelId, title: title(), store: store)
        case .decline:
            guard let call = ringingHere else { return }
            HappyCallKit.shared.decline(callId: call.id, store: store)
        case .join:
            guard let call = liveHere else { return }
            ask(join: call.id)
        case .settings:
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }
    }
}
#endif
