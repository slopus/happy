import Foundation
import HappyWire

/// What the media reports, on its own schedule, from any thread.
public struct HappyCallMediaEvents: Sendable {
    public var connection: @Sendable (HappyCallsStore.MediaStatus) -> Void
    /// The relay would not take the session, or gave up dialing it: the call
    /// goes on once a renewed credential arrives.
    public var relayRefused: @Sendable (String) -> Void
    public var microphone: @Sendable (HappyCallsStore.Microphone) -> Void
    /// Nil once their broadcast is gone.
    public var peer: @Sendable (String, HappyCallsStore.PeerMedia?) -> Void
    public var selfSpeaking: @Sendable (Bool) -> Void

    public init(connection: @escaping @Sendable (HappyCallsStore.MediaStatus) -> Void, relayRefused: @escaping @Sendable (String) -> Void,
                microphone: @escaping @Sendable (HappyCallsStore.Microphone) -> Void, peer: @escaping @Sendable (String, HappyCallsStore.PeerMedia?) -> Void,
                selfSpeaking: @escaping @Sendable (Bool) -> Void) {
        self.connection = connection
        self.relayRefused = relayRefused
        self.microphone = microphone
        self.peer = peer
        self.selfSpeaking = selfSpeaking
    }
}

/// One call's open media: microphone, relay connection, playback. Made by
/// the app (`HappyCallMediaEngine`), closed by the store when the call ends here.
public protocol HappyCallMedia: AnyObject, Sendable {
    /// Moves to a renewed relay credential, redialing, keeping the call.
    func relayUpdate(_ relay: HappyCallWire.Relay)
    /// Everyone else in the call now: participant ID to broadcast path. Only these are played.
    func participantsUpdate(_ peers: [String: String])
    func mutedUpdate(_ muted: Bool)
    /// Asks for the microphone again where it is unavailable, keeping the call.
    func microphoneRetry()
    /// A voice's level, 0 to 1; nil for the microphone.
    func level(_ participantId: String?) -> Float
    func stats() -> HappyCallsStore.MediaStats
    /// Releases everything. Idempotent.
    func close()
}

public typealias HappyCallMediaOpen = @Sendable (HappyCallWire.Session, HappyCallMediaEvents) async throws -> any HappyCallMedia

/// The account's calls: the one call this phone is in, with its media, the
/// DM calls ringing for the person, and the calls the open channels' call
/// messages refer to, each read by its ID as its message shows. A port of
/// the desktop's `callsStore.ts`.
///
/// `calls.*` events are hints: each says which call to read again from the
/// server. A reconnect reads every call held again. Off the main thread.
public actor HappyCallsStore {
    /// Where the phone's own call stands.
    public enum Phase: String, Sendable, Equatable {
        /// The server has not answered the start or join yet.
        case starting
        /// Joined; the media is opening or has not reached the relay.
        case connecting
        case live
        /// The media lost the relay and is dialing it again, or waits for a
        /// credential it will take. Only hanging up or the server's end leaves.
        case reconnecting
    }

    public enum MediaStatus: Sendable, Equatable { case connecting, connected, reconnecting }

    /// Whether the microphone feeds the call. Without one the person stays
    /// and listens; `microphoneRetry` speaks from it once it opens.
    public enum Microphone: Sendable, Equatable {
        case opening
        case on
        case unavailable(String)
    }

    public struct PeerMedia: Sendable, Equatable {
        /// Their voice is arriving.
        public var heard: Bool
        public var speaking: Bool
        public init(heard: Bool, speaking: Bool) { self.heard = heard; self.speaking = speaking }
    }

    public struct MediaStats: Sendable, Equatable {
        public var framesSent = 0
        public var framesReceived = 0
        /// Failed to open, replayed, or not sealed when they had to be.
        public var framesDropped = 0
        public init(framesSent: Int = 0, framesReceived: Int = 0, framesDropped: Int = 0) {
            self.framesSent = framesSent
            self.framesReceived = framesReceived
            self.framesDropped = framesDropped
        }
    }

    public struct Active: Sendable, Equatable {
        public var destination: HappyCallWire.Destination
        public var channelId: String? { destination.channelId }
        /// Nil while starting a new call, whose ID the server has not said.
        public var callId: String?
        public var phase: Phase
        public var call: HappyCallWire.Call?
        public var selfParticipantId: String?
        public var muted = false
        public var microphone: Microphone = .opening
        /// When the media first connected, epoch milliseconds.
        public var since: Double?
        public var peers: [String: PeerMedia] = [:]
        public var selfSpeaking = false
        /// Whether the phone placed it (rather than answering one ringing).
        public var outgoing: Bool
    }

    public struct State: Sendable, Equatable {
        /// Whether the server offers calls (`voice_calls` and `capabilities.calls`).
        /// Off, every entry point hides; a call going on still finishes.
        public var available = false
        public var agentCalls: Bool { agentOffer != nil }
        public var agentOffer: AgentVoiceOffer?
        public var voicePlugins: [AgentVoiceOffer] = []
        public var active: Active?
        /// Media has stopped after a 409. Wait for the server's reason
        /// before deciding whether the caller needs an error message.
        public var resolvingAgentEnd: String?
        /// DM calls ringing for the person, the newest first.
        public var incoming: [HappyCallWire.Call] = []
        /// Why the last start, join, leave or decline failed, or why the call dropped.
        public var failure: String?
        /// The calls of the open channels, by call ID: those their call
        /// messages refer to, and any the server said changed there.
        public var held: [String: HappyCallWire.Call] = [:]
        /// The recordings of the held calls that have one, by call ID.
        public var recordings: [String: HappyCallWire.Recording] = [:]
        /// Calls the server no longer has, or never had for the person:
        /// deleted with their message, or not found.
        public var gone: Set<String> = []

        public init() {}

        /// The call going on in a channel, as the held calls say.
        public func live(in channelId: String) -> HappyCallWire.Call? {
            held.values.filter { $0.channelId == channelId && $0.status != .ended }.max { $0.startedAt < $1.startedAt }
        }
    }

    public static let heartbeatSeconds: Double = 15
    /// How long before the relay's credential expires a new one is asked for.
    public static let renewLeadMs: Double = 120_000
    static let renewRetryMin: Double = 2
    static let renewRetryMax: Double = 30
    /// The event that says a call was deleted, with its message: `{ callId, channelId }`.
    public static let callDeleted = "calls.call.deleted"

    private let routes: any HappyCallRoutes
    private let mediaOpen: HappyCallMediaOpen
    private let now: @Sendable () -> Double
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    /// Who the person is.
    public private(set) var me: String?
    /// Whether each channel is a DM, as the messaging list says.
    private var dms: Set<String> = []
    /// Every call not ended the server told the phone of.
    private var calls: [String: HappyCallWire.Call] = [:]
    private var declined: Set<String> = []
    /// The channels whose pages are open: their calls are held.
    private var watching: Set<String> = []
    private var reading: [String: Bool] = [:]
    private var attempt: Attempt?
    private var ringTimer: Task<Void, Never>?
    private var offeredRead: Task<Void, Never>?

    /// The call the phone is in, with everything it holds for it.
    private final class Attempt: @unchecked Sendable {
        let id = UUID()
        var callId: String?
        var session: HappyCallWire.Session?
        var media: (any HappyCallMedia)?
        var heartbeat: Task<Void, Never>?
        var renew: Task<Void, Never>?
        var requestingToken = false
        var mediaOpening: Task<Void, Never>?
        var focus: Focus?
        var pendingFocus: Focus?
        var focusSender: Task<Void, Never>?
        /// Credentials asked for in a row without the relay taking one.
        var retries = 0
        var closed = false
    }

    public init(routes: any HappyCallRoutes, mediaOpen: @escaping HappyCallMediaOpen, now: @escaping @Sendable () -> Double = { Date().timeIntervalSince1970 * 1000 }) {
        self.routes = routes
        self.mediaOpen = mediaOpen
        self.now = now
    }

    // MARK: Observing

    public func states() -> AsyncStream<State> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: State.self, bufferingPolicy: .bufferingNewest(1))
        listeners[id] = continuation
        continuation.yield(state)
        continuation.onTermination = { [weak self] _ in Task { await self?.unlisten(id) } }
        return stream
    }

    public var current: State { state }

    private func unlisten(_ id: UUID) { listeners[id] = nil }

    private func publish() {
        for listener in listeners.values { listener.yield(state) }
    }

    private func update(_ change: (inout State) -> Void) {
        var next = state
        change(&next)
        guard next != state else { return }
        state = next
        publish()
    }

    private func activeUpdate(_ change: (inout Active) -> Void) {
        update { state in
            guard var active = state.active else { return }
            change(&active)
            state.active = active
        }
    }

    // MARK: Account

    public func identify(_ me: String?, dms: Set<String>) {
        self.me = me
        self.dms = dms
        incomingUpdate()
    }

    /// Reads whether the server offers calls, and every call held again: at
    /// start and after every reconnect.
    public func resync() {
        refreshOffers()
        reconcile()
        if let attempt, state.active?.destination.isAgent == true, attempt.media != nil {
            renewRetry(attempt)
        }
    }

    /// Read only the signed-in member's settings. Policy and foreground
    /// changes must not restart audio or churn an ordinary call's relay.
    public func refreshOffers() {
        offeredRead?.cancel()
        let routes = routes
        offeredRead = Task { [weak self] in
            let offered = try? await routes.callFeatures()
            guard !Task.isCancelled else { return }
            await self?.applyRefresh(offered)
        }
    }

    private func applyRefresh(_ features: HappyCallFeatures?) {
        guard !Task.isCancelled else { return }
        featuresUpdate(features ?? HappyCallFeatures(messaging: state.available))
    }

    public func settingsChanged(_ event: String) {
        if ["plugins.changed", "policies.changed", "config.updated", "member.updated"].contains(event) { refreshOffers() }
    }

    /// Off, nothing rings and nothing new starts or joins; a call going on
    /// finishes. On, the calls held are read again.
    public func availableUpdate(_ available: Bool) {
        featuresUpdate(HappyCallFeatures(messaging: available))
    }

    public func featuresUpdate(_ features: HappyCallFeatures) {
        let available = features.messaging
        let changed = state.available != available
        guard changed || state.agentOffer != features.offer || state.voicePlugins != features.voicePlugins else { return }
        update {
            $0.available = available
            $0.agentOffer = features.offer
            $0.voicePlugins = features.voicePlugins
        }
        guard changed else { return }
        incomingUpdate()
        if available { reconcile() }
    }

    public func finish() {
        leave()
        offeredRead?.cancel()
        ringTimer?.cancel()
        for listener in listeners.values { listener.finish() }
        listeners = [:]
    }

    // MARK: Events

    /// A `calls.*` event: the call it names is read again.
    public func receive(_ event: JSONValue) {
        guard let type = event["type"]?.stringValue, type.hasPrefix(HappyCallWire.eventPrefix),
              let target = HappyCallWire.eventTarget(event["payload"]) else { return }
        if event["payload"]?["call"]?["kind"]?.stringValue == "agent" {
            guard target.callId == attempt?.callId, state.active?.destination.isAgent == true else { return }
            if let call = HappyCallWire.call(event["payload"]?["call"]), call.status == .ended {
                take(call)
                return
            }
        }
        if type == HappyCallWire.recordingUpdated {
            recordingRead(target.callId)
            return
        }
        if type == Self.callDeleted {
            deleted(target.callId)
            return
        }
        // Only while offered, or while a call here must hear its own end.
        guard state.available || attempt?.callId == target.callId else { return }
        callRead(target.callId)
    }

    /// A push said a call rings: read it, so it rings here too.
    public func rang(callId: String) {
        callRead(callId)
    }

    private func reconcile() {
        var ids = Set(calls.keys)
        if let id = attempt?.callId { ids.insert(id) }
        ids.formUnion(state.held.keys)
        for id in ids { callRead(id) }
        for channelId in watching { liveRead(channelId) }
    }

    private func callRead(_ callId: String) {
        if reading[callId] != nil {
            reading[callId] = true
            return
        }
        reading[callId] = false
        let routes = routes
        Task {
            do {
                let call = try await routes.call(callId)
                self.callReadDone(callId, call, missing: false)
            } catch AgentClientError.status(404, _, _), AgentClientError.status(403, _, _) {
                self.callReadDone(callId, nil, missing: true)
            } catch {
                self.callReadDone(callId, nil, missing: false)
            }
        }
    }

    private func callReadDone(_ callId: String, _ call: HappyCallWire.Call?, missing: Bool) {
        let again = reading.removeValue(forKey: callId) == true
        if let call { take(call) }
        if missing { deleted(callId) }
        if again, !missing { callRead(callId) }
    }

    /// The call is gone from the server, deleted with its message or
    /// never there: a live one ends here, and nothing of it is held.
    private func deleted(_ callId: String) {
        calls[callId] = nil
        declined.remove(callId)
        if let current = attempt, current.callId == callId { end(current) }
        update {
            $0.held[callId] = nil
            $0.recordings[callId] = nil
            $0.gone.insert(callId)
        }
        incomingUpdate()
    }

    /// Takes a call as the server answered it.
    private func take(_ call: HappyCallWire.Call) {
        if call.destination.isAgent {
            // No channel listing, ringing, recordings, or join-by-ID for agents.
            guard attempt?.callId == call.id, state.active?.destination.isAgent == true else { return }
        } else if call.status == .ended { calls[call.id] = nil } else { calls[call.id] = call }
        heldTake(call)
        if let current = attempt, current.callId == call.id, let active = state.active {
            guard active.destination.isAgent == call.destination.isAgent else { return }
            let selfLeft = call.participants.first { $0.participantId == active.selfParticipantId }?.leftAt != nil
            // Ended, or left from somewhere else: the call is over here too.
            if call.status == .ended || selfLeft {
                end(current, failure: call.endReason == .failed ? L.native_happyCallsStore_theCallCouldntBe : nil)
                return
            }
            // An answered DM call is over for the person once everyone else
            // hung up; the server keeps it until they do.
            if let channel = call.channelId, call.answeredAt != nil, dms.contains(channel), !call.participants.contains(where: { $0.leftAt == nil && $0.userId != me }) {
                end(current)
                leaveSend(call.id)
                return
            }
            activeUpdate { $0.call = call }
            current.media?.participantsUpdate(call.others(than: active.selfParticipantId))
        }
        incomingUpdate()
    }

    // MARK: Ringing

    /// Until when the call rings for the person, or nil.
    private func ringsUntil(_ call: HappyCallWire.Call) -> Double? {
        guard call.channelId != nil, state.available, call.status == .ringing, let me, call.startedBy != me, !declined.contains(call.id),
              !call.declinedBy.contains(me), call.id != attempt?.callId, !call.isIn(me) else { return nil }
        let until = call.startedAt + HappyCallWire.ringSeconds * 1000
        return until > now() ? until : nil
    }

    private func incomingUpdate() {
        ringTimer?.cancel()
        ringTimer = nil
        var next: Double?
        var ringing: [HappyCallWire.Call] = []
        for call in calls.values {
            guard let until = ringsUntil(call) else { continue }
            ringing.append(call)
            next = min(next ?? until, until)
        }
        ringing.sort { $0.startedAt > $1.startedAt }
        update { $0.incoming = ringing }
        if let next {
            let wait = max(0, next - now()) / 1000
            ringTimer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(wait))
                guard !Task.isCancelled else { return }
                await self?.incomingUpdate()
            }
        }
    }

    public func decline(_ callId: String) {
        guard !declined.contains(callId) else { return }
        update { $0.failure = nil }
        declined.insert(callId)
        incomingUpdate()
        let routes = routes
        Task {
            do {
                if let call = try await routes.callDecline(callId) { self.take(call) }
            } catch where !HappyCallRefusal.moot(error) {
                self.update { $0.failure = HappyCallsStore.words(error) }
            } catch {}
        }
    }

    // MARK: Joining

    private struct Focus: Equatable {
        var agentId: String?
        var spaceId: String?
    }

    /// The caller changed screens. No conversation content, channel or
    /// participant changes travel here. One request at a time, latest wins.
    public func focusUpdate(callId: String, agentId: String?, sidebarSpaceId: String?) {
        guard let current = attempt, current.callId == callId, current.focus != nil,
              state.active?.destination.isAgent == true else { return }
        let focus = Focus(agentId: agentId, spaceId: sidebarSpaceId)
        current.pendingFocus = focus == current.focus ? nil : focus
        guard current.pendingFocus != nil, current.focusSender == nil else { return }
        current.focusSender = Task {
            defer { current.focusSender = nil }
            while attempt === current, !Task.isCancelled, let next = current.pendingFocus {
                current.pendingFocus = nil
                current.focus = next
                try? await routes.callFocus(callId, agentId: next.agentId, sidebarSpaceId: next.spaceId)
            }
        }
    }

    /// Starts the channel's call, or joins the one going on there, leaving
    /// any other first. Returns once joined and the media is opening.
    public func start(channelId: String) async throws {
        let routes = routes
        try await join(destination: .channel(channelId), callId: nil, outgoing: true) { try await routes.callStart(channelId: channelId) }
    }

    /// Outgoing only. Home leaves the focus open for the server to select
    /// this member's Happy. A conversation always names its own agent.
    public func startAgent(_ agentId: String?, title: String?, sidebarSpaceId: String?, quote: AgentVoiceOffer) async throws {
        guard attempt == nil else { throw HappyCallsError.refused(L.native_happyCalls_inProgress) }
        guard state.agentOffer == quote else {
            let error = Self.offerChanged(state.agentOffer)
            update { $0.failure = error.words }
            throw error
        }
        try await join(destination: .agent(id: agentId, title: title), callId: nil, outgoing: true,
                       focus: Focus(agentId: agentId, spaceId: sidebarSpaceId)) {
            try await self.submitAgentCall(agentId, sidebarSpaceId: sidebarSpaceId, quote: quote)
        }
    }

    private static func offerChanged(_ offer: AgentVoiceOffer?) -> HappyCallsError {
        offer == nil ? .off : .refused(AgentVoiceOffer.changeNotice(offer))
    }

    /// Permission and CallKit can take time. Never substitute a different
    /// rate for the one the person had when they tapped Call.
    private func submitAgentCall(_ agentId: String?, sidebarSpaceId: String?, quote: AgentVoiceOffer) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
        guard let current = attempt else { throw HappyCallsError.gone }
        let fresh = try await routes.callFeatures()
        guard attempt === current, !Task.isCancelled else { throw HappyCallsError.gone }
        guard state.agentOffer == quote else { throw Self.offerChanged(state.agentOffer) }
        featuresUpdate(fresh)
        guard fresh.offer == quote else { throw Self.offerChanged(fresh.offer) }
        do {
            return try await routes.callAgent(agentId, sidebarSpaceId: sidebarSpaceId, quote: quote)
        } catch AgentClientError.status(409, "voice_price_changed"?, _) {
            // Fetch the replacement offer once, without replaying the POST.
            guard attempt === current else { throw HappyCallsError.gone }
            offeredRead?.cancel()
            update { $0.agentOffer = nil }
            let replacement = try? await routes.callFeatures()
            guard attempt === current, !Task.isCancelled else { throw HappyCallsError.gone }
            if let replacement { featuresUpdate(replacement) }
            throw HappyCallsError.refused(AgentVoiceOffer.changeNotice(state.agentOffer))
        } catch {
            if case AgentClientError.status(_, "voice_disabled"?, _) = error {
                update { $0.agentOffer = nil }
                refreshOffers()
            }
            throw error
        }
    }

    /// Joins a call by its ID, such as one ringing.
    public func join(callId: String) async throws {
        let channelId = calls[callId]?.channelId ?? state.held[callId]?.channelId
        guard let channelId else { throw HappyCallsError.gone }
        let routes = routes
        try await join(destination: .channel(channelId), callId: callId, outgoing: false) { try await routes.callJoin(callId) }
    }

    /// Answers a call that rang through a push, maybe before this store has
    /// heard from its server: asks whether calls are offered when it doesn't
    /// know yet, then joins the call in the channel the push named.
    public func answer(callId: String, channelId: String) async throws {
        if !state.available { availableUpdate((try? await routes.callsOffered()) ?? false) }
        let routes = routes
        try await join(destination: .channel(channelId), callId: callId, outgoing: false) { try await routes.callJoin(callId) }
    }

    private func join(destination: HappyCallWire.Destination, callId: String?, outgoing: Bool, focus: Focus? = nil, send: @Sendable () async throws -> (HappyCallWire.Call, HappyCallWire.Session)) async throws {
        guard state.available else { throw HappyCallsError.off }
        if attempt != nil { leave() }
        let current = Attempt()
        current.focus = focus
        attempt = current
        if let callId { declined.remove(callId) }
        update {
            $0.failure = nil
            $0.resolvingAgentEnd = nil
            $0.active = Active(destination: destination, callId: callId, phase: .starting, outgoing: outgoing)
        }
        let call: HappyCallWire.Call
        let session: HappyCallWire.Session
        do {
            (call, session) = try await send()
        } catch {
            let words: String
            if destination.isAgent, case AgentClientError.status(_, _, let message?) = error, !message.isEmpty {
                words = message
            } else { words = Self.words(error) }
            end(current, failure: words)
            throw HappyCallsError.refused(words)
        }
        // Left, or replaced, while the server answered.
        guard attempt === current else {
            leaveSend(call.id)
            return
        }
        guard call.channelId == destination.channelId, callId == nil || callId == call.id,
              !destination.isAgent || Self.validAgentCall(call, requested: destination, session: session) else {
            end(current, failure: Self.words(AgentClientError.invalidResponse))
            leaveSend(call.id)
            throw AgentClientError.invalidResponse
        }
        current.callId = call.id
        current.session = session
        activeUpdate {
            $0.callId = call.id
            $0.call = call
            $0.selfParticipantId = session.participantId
            $0.phase = .connecting
        }
        take(call)
        guard attempt === current else { return }
        if destination.isAgent {
            heartbeatStart(current)
            // Catch a ready/end event that raced the start response.
            callRead(call.id)
        }
        renewSchedule(current)
        current.mediaOpening = Task { await self.mediaStart(current, session: session, callId: call.id) }
    }

    private static func validAgentCall(_ call: HappyCallWire.Call, requested: HappyCallWire.Destination, session: HappyCallWire.Session) -> Bool {
        guard case .agent(let wanted, _) = requested, case .agent(let id?, _) = call.destination,
              wanted == nil || wanted == id, !call.recording, call.status != .ringing,
              call.participants.contains(where: { $0.participantId == session.participantId && $0.userId == call.startedBy }) else { return false }
        return call.participants.contains { if case .agent(let peer, _) = $0.role { return peer == id }; return false }
    }

    private func mediaStart(_ current: Attempt, session: HappyCallWire.Session, callId: String) async {
        let events = eventsOf(current)
        do {
            let media = try await mediaOpen(session, events)
            guard attempt === current, !current.closed else {
                media.close()
                return
            }
            current.media = media
            media.mutedUpdate(state.active?.muted ?? false)
            if let call = state.active?.call { media.participantsUpdate(call.others(than: session.participantId)) }
        } catch {
            guard attempt === current else { return }
            end(current, failure: Self.words(error))
            leaveSend(callId)
        }
    }

    /// Leaves the phone's call at once; the server is told in the background.
    public func leave() {
        guard let current = attempt else { return }
        let callId = current.callId
        end(current)
        if let callId { leaveSend(callId) }
    }

    private func end(_ current: Attempt, failure: String? = nil, resolvingAgentEnd: String? = nil) {
        guard attempt === current else { return }
        attempt = nil
        current.closed = true
        if let id = current.callId, state.active?.destination.isAgent == true { calls[id] = nil }
        current.heartbeat?.cancel()
        current.renew?.cancel()
        current.mediaOpening?.cancel()
        current.focusSender?.cancel()
        current.media?.close()
        update {
            $0.active = nil
            $0.resolvingAgentEnd = resolvingAgentEnd
            if let failure { $0.failure = failure }
        }
        incomingUpdate()
    }

    private func leaveSend(_ callId: String) {
        let routes = routes
        Task {
            do {
                if let call = try await routes.callLeave(callId) { self.take(call) }
            } catch where !HappyCallRefusal.moot(error) {
                self.update { $0.failure = HappyCallsStore.words(error) }
            } catch {}
        }
    }

    public func mutedUpdate(_ muted: Bool) {
        guard state.active != nil, state.active?.muted != muted else { return }
        activeUpdate { $0.muted = muted }
        attempt?.media?.mutedUpdate(muted)
    }

    public func microphoneRetry() {
        guard case .unavailable = state.active?.microphone, let media = attempt?.media else { return }
        activeUpdate { $0.microphone = .opening }
        media.microphoneRetry()
    }

    public func failureDismiss() {
        update { $0.failure = nil }
    }

    public nonisolated func level(_ participantId: String?, of media: (any HappyCallMedia)?) -> Float {
        media?.level(participantId) ?? 0
    }

    /// The phone's open media, to read levels from on the main thread.
    public var media: (any HappyCallMedia)? { attempt?.media }

    // MARK: Presence and credentials

    /// Tells the server the phone is still in its call, every 15 s while connected.
    private func heartbeatStart(_ current: Attempt) {
        guard current.heartbeat == nil, let callId = current.callId else { return }
        let routes = routes
        current.heartbeat = Task { [weak self] in
            while !Task.isCancelled {
                do {
                    try await routes.callHeartbeat(callId)
                } catch where HappyCallRefusal.moot(error) {
                    await self?.refused(current, error)
                    return
                } catch let error as AgentClientError where Self.inaccessible(error) {
                    await self?.inaccessible(current, error)
                    // A server without heartbeats stops being told.
                    return
                } catch {}
                try? await Task.sleep(for: .seconds(HappyCallsStore.heartbeatSeconds))
            }
        }
    }

    private func heartbeatStop(_ current: Attempt) {
        current.heartbeat?.cancel()
        current.heartbeat = nil
    }

    private static func inaccessible(_ error: AgentClientError) -> Bool {
        if case .status(let code, _, _) = error { return code == 403 || code == 404 }
        return false
    }

    private func inaccessible(_ current: Attempt, _ error: AgentClientError) {
        guard attempt === current, state.active?.destination.isAgent == true else { return }
        end(current, failure: Self.words(error))
    }

    private func refused(_ current: Attempt, _ error: any Error) async {
        guard attempt === current else { return }
        guard state.active?.destination.isAgent == true, let id = current.callId else {
            end(current, failure: Self.words(error))
            return
        }
        // Stop audio immediately. A normal spoken goodbye is not a failure.
        end(current, resolvingAgentEnd: id)
        // `end` cancels the heartbeat/token task that reached here. Issue
        // this read independently and never report it over a newer call.
        Task {
            let call = try? await routes.call(id)
            guard state.resolvingAgentEnd == id else { return }
            update {
                $0.resolvingAgentEnd = nil
                if call?.endReason == .failed { $0.failure = L.native_happyCallsStore_theCallCouldntBe }
            }
        }
    }

    private func renewSchedule(_ current: Attempt) {
        guard let session = current.session else { return }
        renewAfter(current, seconds: max(5, (session.relay.expiresAt - Self.renewLeadMs - now()) / 1000))
    }

    private func renewRetry(_ current: Attempt) {
        guard !current.requestingToken else { return }
        let delay = current.retries == 0 ? 0 : min(Self.renewRetryMax, Self.renewRetryMin * pow(2, Double(current.retries - 1)))
        current.retries += 1
        renewAfter(current, seconds: delay)
    }

    /// Asks for the relay's next credential after `seconds` and hands it to
    /// the media; a call the server no longer has the phone in is over.
    private func renewAfter(_ current: Attempt, seconds: Double) {
        guard attempt === current, let callId = current.callId else { return }
        current.renew?.cancel()
        let routes = routes
        current.renew = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, await self?.requestToken(current) == true else { return }
            do {
                let session = try await routes.callToken(callId)
                await self?.renewed(current, session)
            } catch where HappyCallRefusal.moot(error) {
                await self?.refused(current, error)
            } catch let error as AgentClientError where Self.inaccessible(error) {
                await self?.inaccessible(current, error)
            } catch {
                await self?.renewFailed(current)
            }
        }
    }

    private func requestToken(_ current: Attempt) -> Bool {
        guard attempt === current, !current.requestingToken, !Task.isCancelled else { return false }
        current.requestingToken = state.active?.destination.isAgent == true
        return true
    }

    private func renewed(_ current: Attempt, _ session: HappyCallWire.Session) {
        guard attempt === current else { return }
        current.requestingToken = false
        if state.active?.destination.isAgent == true, let previous = current.session,
           previous.key != session.key || previous.participantId != session.participantId || previous.namespace != session.namespace {
            end(current, failure: Self.words(AgentClientError.invalidResponse))
            if let id = current.callId { leaveSend(id) }
            return
        }
        current.session = session
        current.media?.relayUpdate(session.relay)
        renewSchedule(current)
    }

    private func renewFailed(_ current: Attempt) {
        guard attempt === current else { return }
        current.requestingToken = false
        renewRetry(current)
    }

    private func eventsOf(_ current: Attempt) -> HappyCallMediaEvents {
        HappyCallMediaEvents(
            connection: { status in Task { await self.mediaConnection(current, status) } },
            relayRefused: { _ in Task { await self.mediaRefused(current) } },
            microphone: { microphone in Task { await self.mediaMicrophone(current, microphone) } },
            peer: { id, peer in Task { await self.mediaPeer(current, id, peer) } },
            selfSpeaking: { speaking in Task { await self.mediaSelfSpeaking(current, speaking) } }
        )
    }

    private func mediaConnection(_ current: Attempt, _ status: MediaStatus) {
        guard attempt === current else { return }
        if status == .connected {
            current.retries = 0
            heartbeatStart(current)
            let at = now()
            activeUpdate {
                $0.phase = .live
                if $0.since == nil { $0.since = at }
            }
        } else {
            if state.active?.destination.isAgent == true {
                if state.active?.phase == .live {
                    if let id = current.callId { callRead(id) }
                    renewRetry(current)
                }
            } else { heartbeatStop(current) }
            activeUpdate { $0.phase = status == .connecting && $0.since == nil ? .connecting : .reconnecting }
        }
    }

    private func mediaRefused(_ current: Attempt) {
        guard attempt === current else { return }
        if state.active?.destination.isAgent != true { heartbeatStop(current) }
        // The call goes on: a fresh credential, or the server's end, decides what's next.
        activeUpdate { $0.phase = $0.since == nil ? .connecting : .reconnecting }
        renewRetry(current)
    }

    private func mediaMicrophone(_ current: Attempt, _ microphone: Microphone) {
        guard attempt === current else { return }
        activeUpdate {
            $0.microphone = microphone
            if microphone != .on { $0.selfSpeaking = false }
        }
    }

    private func mediaPeer(_ current: Attempt, _ id: String, _ peer: PeerMedia?) {
        guard attempt === current else { return }
        activeUpdate { $0.peers[id] = peer }
    }

    private func mediaSelfSpeaking(_ current: Attempt, _ speaking: Bool) {
        guard attempt === current else { return }
        activeUpdate { $0.selfSpeaking = speaking }
    }

    // MARK: Held calls

    /// Holds the calls of a channel whose page opened: those its call
    /// messages ask for (`want`), and any the server says changed there.
    public func channelOpen(_ channelId: String) {
        watching.insert(channelId)
        liveRead(channelId)
    }

    /// Reads the channel's newest call, so a call already going on there
    /// shows its strip and Join before its message is on screen. A channel
    /// has at most one; the history stays its messages'.
    private func liveRead(_ channelId: String) {
        let routes = routes
        Task {
            guard let newest = try? await routes.channelCalls(channelId, limit: 1).first, newest.status != .ended,
                  newest.channelId == channelId, self.watching.contains(channelId) else { return }
            self.take(newest)
        }
    }

    public func channelClose(_ channelId: String) {
        watching.remove(channelId)
        // The one the phone is in stays, so its card still offers what it should.
        guard state.active?.channelId != channelId else { return }
        update { state in
            let leaving = state.held.values.filter { $0.channelId == channelId }.map(\.id)
            for id in leaving {
                state.held[id] = nil
                state.recordings[id] = nil
            }
        }
    }

    /// Reads the calls these call messages refer to that aren't held,
    /// or known gone, or being read.
    public func want(_ callIds: [String]) {
        for id in callIds where state.held[id] == nil && !state.gone.contains(id) && reading[id] == nil {
            callRead(id)
        }
    }

    /// A call's message was deleted here: its call went with it.
    public func messageDeleted(callId: String) {
        guard !state.gone.contains(callId) else { return }
        deleted(callId)
    }

    private func heldTake(_ call: HappyCallWire.Call) {
        guard let channel = call.channelId, state.held[call.id] != nil || watching.contains(channel) || state.active?.callId == call.id else { return }
        update {
            $0.held[call.id] = call
            $0.gone.remove(call.id)
        }
        if call.status == .ended, call.recording, state.recordings[call.id]?.status != .ready { recordingRead(call.id) }
    }

    private func recordingRead(_ callId: String) {
        guard state.held[callId] != nil else { return }
        let routes = routes
        Task {
            guard let recording = try? await routes.callRecording(callId) else { return }
            guard self.state.held[callId] != nil else { return }
            self.update { $0.recordings[callId] = recording }
        }
    }

    // MARK: Playback

    /// A call's recording as the server has it now, for its player.
    public func recording(_ callId: String) async throws -> HappyCallWire.Recording {
        try await routes.callRecording(callId)
    }

    /// One participant's track of a recording: a fragmented MP4 of their voice.
    public func recordingTrack(_ callId: String, participantId: String, track: String) async throws -> Data {
        try await routes.callRecordingTrack(callId, participantId: participantId, track: track)
    }

    // MARK: Words

    /// What a call route's refusal says to the person.
    static func words(_ error: any Error) -> String {
        switch error {
        case let error as HappyCallsError: return error.words
        case AgentClientError.status(_, "call_ended"?, _): return L.native_happyCallsStore_thisCallHasEnded
        case AgentClientError.status(_, "not_in_call"?, _): return L.native_happyCallsStore_youreNoLongerIn
        case AgentClientError.status(_, "calls_unavailable"?, _): return L.native_happyCallsStore_thisServerDoesntOffer
        case AgentClientError.status(_, "archived"?, _): return L.native_happyCallsStore_thisChannelIsArchived
        case let error as LocalizedError where error.errorDescription != nil: return error.errorDescription ?? ""
        default: return L.native_happyCallsStore_theCallCouldntBe
        }
    }
}

public enum HappyCallsError: Error, Equatable, LocalizedError {
    case off
    case gone
    case refused(String)
    /// The media couldn't start, and says why.
    case media(String)

    public var words: String {
        switch self {
        case .off: L.native_happyCallsStore_voiceCallsAreTurned
        case .gone: L.native_happyCallsStore_thisCallIsntHere
        case .refused(let words), .media(let words): words
        }
    }

    public var errorDescription: String? { words }
}
