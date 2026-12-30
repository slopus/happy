#if canImport(UIKit)
import AVFoundation
import CallKit
import Foundation
import HappyCore

/// Every Happy Call this phone rings for or takes part in, as CallKit
/// knows it: the system's incoming call screen for a call that rang through
/// PushKit, the green pill and lock screen controls while in one, and the
/// audio session CallKit activates. The calls store stays the truth: CallKit
/// actions turn into the store's start, join, answer, decline, leave and
/// mute, and what the store says (live, ended, failed) is told to CallKit.
@MainActor
public final class HappyCallKit: NSObject {
    public static let shared = HappyCallKit()

    /// The store of the server and member a push names, reading the
    /// accounts first where the app was launched for the push. Set by the app.
    public var resolve: (NotificationRouting.MessagingTarget) async -> HappyCallsStore? = { _ in nil }

    /// One call CallKit knows.
    private struct Entry {
        var callId: String?
        var destination: HappyCallWire.Destination
        var sidebarSpaceId: String?
        var agentQuote: AgentVoiceOffer?
        var store: HappyCallsStore?
        var target: NotificationRouting.MessagingTarget?
        /// Rings here and isn't answered yet.
        var ringing: Bool
        var outgoing: Bool
        /// The store has listed it ringing: once it no longer does, it rang out.
        var seenRinging = false
        /// The store has had it as its own call.
        var seenActive = false
        var connectingReported = false
        var connectedReported = false
    }

    private let provider: CXProvider
    private let controller = CXCallController()
    private var entries: [UUID: Entry] = [:]
    private var watching: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var ringTimers: [UUID: Task<Void, Never>] = [:]

    override private init() {
        let configuration = CXProviderConfiguration()
        configuration.supportsVideo = false
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.supportedHandleTypes = [.generic]
        // A recent call can't be placed again from the Phone app.
        configuration.includesCallsInRecents = false
        provider = CXProvider(configuration: configuration)
        super.init()
        provider.setDelegate(self, queue: nil)
    }

    // MARK: From the app

    /// Starts a call in a channel, or joins the one going on there.
    public func start(channelId: String, title: String, store: HappyCallsStore) {
        watch(store)
        let uuid = UUID()
        entries[uuid] = Entry(destination: .channel(channelId), store: store, ringing: false, outgoing: true)
        request(CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: channelId)), title: title, uuid: uuid) {
            Task { try? await store.start(channelId: channelId) }
        }
    }

    /// The same outgoing CallKit transaction and audio activation as a call
    /// in a channel. The handle is a display name and never a channel ID.
    func startAgent(_ agentId: String?, title: String, sidebarSpaceId: String?, quote: AgentVoiceOffer, store: HappyCallsStore) {
        guard !entries.values.contains(where: { !$0.ringing && $0.store === store }) else { return }
        watch(store)
        let uuid = UUID()
        entries[uuid] = Entry(destination: .agent(id: agentId, title: title), sidebarSpaceId: sidebarSpaceId, agentQuote: quote, store: store, ringing: false, outgoing: true)
        request(CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: title)), title: title, uuid: uuid) {
            Task { try? await store.startAgent(agentId, title: title, sidebarSpaceId: sidebarSpaceId, quote: quote) }
        }
    }

    /// Joins a call by its ID: one going on in a channel, or one ringing.
    public func join(callId: String, channelId: String, title: String, store: HappyCallsStore) {
        watch(store)
        if let uuid = uuid(of: callId), entries[uuid]?.ringing == true {
            entries[uuid]?.store = store
            controller.request(CXTransaction(action: CXAnswerCallAction(call: uuid))) { error in
                guard error != nil else { return }
                Task { try? await store.join(callId: callId) }
            }
            return
        }
        let uuid = UUID()
        entries[uuid] = Entry(callId: callId, destination: .channel(channelId), store: store, ringing: false, outgoing: false)
        request(CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: channelId)), title: title, uuid: uuid) {
            Task { try? await store.join(callId: callId) }
        }
    }

    public func decline(callId: String, store: HappyCallsStore) {
        guard let uuid = uuid(of: callId) else {
            Task { await store.decline(callId) }
            return
        }
        entries[uuid]?.store = store
        end(uuid) { Task { await store.decline(callId) } }
    }

    /// Leaves the call this phone is in.
    public func hangUp(store: HappyCallsStore) {
        guard let uuid = entries.first(where: { !$0.value.ringing && $0.value.store === store })?.key else {
            Task { await store.leave() }
            return
        }
        end(uuid) { Task { await store.leave() } }
    }

    public func mutedUpdate(_ muted: Bool, store: HappyCallsStore) {
        guard let uuid = entries.first(where: { !$0.value.ringing && $0.value.store === store })?.key else {
            Task { await store.mutedUpdate(muted) }
            return
        }
        controller.request(CXTransaction(action: CXSetMutedCallAction(call: uuid, muted: muted))) { error in
            guard error != nil else { return }
            Task { await store.mutedUpdate(muted) }
        }
    }

    /// Asks CallKit for `action`; where it refuses (no CallKit, as in some
    /// simulators), `fallback` does it without.
    private func request(_ action: CXStartCallAction, title: String, uuid: UUID, fallback: @escaping @Sendable () -> Void) {
        action.contactIdentifier = title
        controller.request(CXTransaction(action: action)) { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                if let error {
                    HappyCallMediaLog.note("CallKit start refused: \(error.localizedDescription)")
                    self.entries[uuid] = nil
                    fallback()
                    return
                }
                let update = CXCallUpdate()
                update.localizedCallerName = title
                update.hasVideo = false
                self.provider.reportCall(with: uuid, updated: update)
            }
        }
    }

    private func end(_ uuid: UUID, fallback: @escaping @Sendable () -> Void) {
        controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { [weak self] error in
            guard error != nil else { return }
            Task { @MainActor in
                self?.forget(uuid)
                fallback()
            }
        }
    }

    // MARK: From PushKit

    /// A VoIP push: CallKit is told before this returns, as PushKit
    /// requires of every one, even one that can't be read.
    public func received(_ payload: [AnyHashable: Any], completion: @escaping @Sendable () -> Void) {
        guard let push = HappyCallPush(payload) else {
            let uuid = HappyCallPush.callId(in: payload).flatMap { self.uuid(of: $0) } ?? UUID()
            reportThenEnd(uuid, reason: .failed, completion: completion)
            return
        }
        switch push {
        case .ring(let ring): ringReceived(ring, completion: completion)
        case .ended(let ended): endedReceived(ended, completion: completion)
        }
    }

    private func ringReceived(_ ring: HappyCallPush.Ring, completion: @escaping @Sendable () -> Void) {
        let now = Date().timeIntervalSince1970 * 1000
        let expiresAt = ring.expiresAt ?? now + HappyCallWire.ringSeconds * 1000
        if let uuid = uuid(of: ring.callId) {
            // Rang already, or answered here: PushKit is answered all the same.
            provider.reportNewIncomingCall(with: uuid, update: update(ring)) { _ in completion() }
            return
        }
        let uuid = UUID()
        guard expiresAt > now else {
            reportThenEnd(uuid, reason: .unanswered, completion: completion)
            return
        }
        entries[uuid] = Entry(callId: ring.callId, destination: .channel(ring.target.channelId), target: ring.target, ringing: true, outgoing: false)
        provider.reportNewIncomingCall(with: uuid, update: update(ring)) { [weak self] error in
            Task { @MainActor in
                defer { completion() }
                guard let self else { return }
                if let error {
                    // Do Not Disturb, a blocked caller, or a call already in progress.
                    HappyCallMediaLog.note("CallKit refused a ring: \(error.localizedDescription)")
                    self.entries[uuid] = nil
                    return
                }
                self.ringTimers[uuid] = Task { [weak self] in
                    try? await Task.sleep(for: .milliseconds(Int(expiresAt - now)))
                    guard !Task.isCancelled else { return }
                    self?.rangOut(uuid, reason: .unanswered)
                }
            }
        }
        // The store reads the call, so it rings in the app too and hears its end.
        Task { [weak self] in
            guard let self, let store = await self.resolve(ring.target) else { return }
            guard self.entries[uuid] != nil else { return }
            self.entries[uuid]?.store = store
            self.watch(store)
            await store.rang(callId: ring.callId)
        }
    }

    private func endedReceived(_ ended: HappyCallPush.Ended, completion: @escaping @Sendable () -> Void) {
        let reason: CXCallEndedReason = switch ended.reason {
        case .answered: .answeredElsewhere
        case .declined: .declinedElsewhere
        case .missed, nil: .unanswered
        }
        guard let uuid = uuid(of: ended.callId) else {
            // Never rang here: reported, as PushKit requires, and ended at once.
            reportThenEnd(UUID(), reason: reason, completion: completion)
            return
        }
        // Answered here, this phone's own answer is the one it says.
        if entries[uuid]?.ringing == false {
            provider.reportNewIncomingCall(with: uuid, update: CXCallUpdate()) { _ in completion() }
            return
        }
        rangOut(uuid, reason: reason)
        provider.reportNewIncomingCall(with: uuid, update: CXCallUpdate()) { _ in completion() }
    }

    private func reportThenEnd(_ uuid: UUID, reason: CXCallEndedReason, completion: @escaping @Sendable () -> Void) {
        provider.reportNewIncomingCall(with: uuid, update: CXCallUpdate()) { [weak self] _ in
            Task { @MainActor in
                self?.provider.reportCall(with: uuid, endedAt: nil, reason: reason)
                completion()
            }
        }
    }

    private func update(_ ring: HappyCallPush.Ring) -> CXCallUpdate {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: ring.target.channelId)
        update.localizedCallerName = ring.callerName ?? Strings.HappyCalls.someone
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        return update
    }

    /// Stopped ringing without an answer here.
    private func rangOut(_ uuid: UUID, reason: CXCallEndedReason) {
        guard entries[uuid]?.ringing == true else { return }
        provider.reportCall(with: uuid, endedAt: nil, reason: reason)
        forget(uuid)
    }

    private func forget(_ uuid: UUID) {
        entries[uuid] = nil
        ringTimers.removeValue(forKey: uuid)?.cancel()
    }

    private func uuid(of callId: String) -> UUID? {
        entries.first { $0.value.callId == callId }?.key
    }

    // MARK: The store's word

    private func watch(_ store: HappyCallsStore) {
        let key = ObjectIdentifier(store)
        guard watching[key] == nil else { return }
        watching[key] = Task { [weak self] in
            for await state in await store.states() {
                guard let self else { return }
                self.take(state, from: store)
            }
            self?.watching[key] = nil
        }
    }

    private func take(_ state: HappyCallsStore.State, from store: HappyCallsStore) {
        for (uuid, entry) in entries where entry.store === store {
            if entry.ringing {
                guard let callId = entry.callId else { continue }
                let listed = state.incoming.contains { $0.id == callId }
                if listed { entries[uuid]?.seenRinging = true }
                // Declined, answered or missed somewhere else.
                else if entry.seenRinging, state.active?.callId != callId { rangOut(uuid, reason: .remoteEnded) }
                continue
            }
            guard let active = state.active, active.destination.isAgent == entry.destination.isAgent, active.callId == nil || entry.callId == nil || active.callId == entry.callId else {
                // Over here: ended by the server, refused, or left elsewhere.
                if entry.seenActive {
                    provider.reportCall(with: uuid, endedAt: nil, reason: state.failure == nil ? .remoteEnded : .failed)
                    forget(uuid)
                }
                continue
            }
            entries[uuid]?.seenActive = true
            if entry.callId == nil, let callId = active.callId { entries[uuid]?.callId = callId }
            guard entry.outgoing else { continue }
            if !entry.connectingReported, active.phase != .starting {
                entries[uuid]?.connectingReported = true
                provider.reportOutgoingCall(with: uuid, startedConnectingAt: nil)
            }
            if !entry.connectedReported, active.phase == .live {
                entries[uuid]?.connectedReported = true
                provider.reportOutgoingCall(with: uuid, connectedAt: nil)
            }
        }
    }
}

extension HappyCallKit: CXProviderDelegate {
    nonisolated public func providerDidReset(_ provider: CXProvider) {
        Task { @MainActor in
            for entry in self.entries.values where !entry.ringing { await entry.store?.leave() }
            for uuid in Array(self.entries.keys) { self.forget(uuid) }
        }
    }

    nonisolated public func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        nonisolated(unsafe) let action = action
        Task { @MainActor in
            guard let entry = self.entries[action.callUUID], let store = entry.store else { return action.fail() }
            do {
                switch entry.destination {
                case .agent(let id, let title):
                    guard let quote = entry.agentQuote else { throw HappyCallsError.off }
                    try await store.startAgent(id, title: title, sidebarSpaceId: entry.sidebarSpaceId, quote: quote)
                case .channel(let id):
                    if let callId = entry.callId { try await store.join(callId: callId) }
                    else { try await store.start(channelId: id) }
                }
                self.entries[action.callUUID]?.seenActive = true
                action.fulfill()
            } catch {
                self.forget(action.callUUID)
                action.fail()
            }
        }
    }

    nonisolated public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        nonisolated(unsafe) let action = action
        Task { @MainActor in
            guard var entry = self.entries[action.callUUID], let callId = entry.callId, let channelId = entry.destination.channelId else { return action.fail() }
            self.ringTimers.removeValue(forKey: action.callUUID)?.cancel()
            if entry.store == nil, let target = entry.target { entry.store = await self.resolve(target) }
            guard let store = entry.store else {
                self.forget(action.callUUID)
                return action.fail()
            }
            self.watch(store)
            entry.ringing = false
            self.entries[action.callUUID] = entry
            do {
                try await store.answer(callId: callId, channelId: channelId)
                self.entries[action.callUUID]?.seenActive = true
                action.fulfill()
            } catch {
                self.forget(action.callUUID)
                action.fail()
            }
        }
    }

    nonisolated public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        nonisolated(unsafe) let action = action
        Task { @MainActor in
            guard let entry = self.entries[action.callUUID] else { return action.fulfill() }
            self.forget(action.callUUID)
            if entry.ringing, let callId = entry.callId {
                var store = entry.store
                if store == nil, let target = entry.target { store = await self.resolve(target) }
                await store?.decline(callId)
            } else {
                await entry.store?.leave()
            }
            action.fulfill()
        }
    }

    nonisolated public func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        nonisolated(unsafe) let action = action
        Task { @MainActor in
            await self.entries[action.callUUID]?.store?.mutedUpdate(action.isMuted)
            action.fulfill()
        }
    }

    nonisolated public func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        #if canImport(HappyCallsCore)
        HappyCallMediaEngine.audioSessionActivated()
        #endif
    }
}
#endif
