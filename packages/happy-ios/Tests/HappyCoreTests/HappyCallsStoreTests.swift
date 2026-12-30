import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// The calls store against a fake server and fake media: joining, presence,
/// renewed credentials, ringing, declining, the flag, and every way a call
/// ends here, as the desktop's `callsStore.ts` behaves.
final class HappyCallsStoreTests: XCTestCase {
    private static let quote = AgentVoiceOffer(.object(["pluginId": .string("elevenlabs_voice"), "name": .string("ElevenLabs Voice"),
                                                         "provider": .string("ElevenLabs"), "enabled": .bool(true), "pricePerMinuteMicros": .number(120000)]))!

    final class Server: HappyCallRoutes, @unchecked Sendable {
        let lock = NSLock()
        var offered = true
        var offersAgent = false
        var offeredQuote = HappyCallsStoreTests.quote
        var agentAnswer = "a1"
        var focusHeld = false
        var calls: [String: HappyCallWire.Call] = [:]
        var sent: [String] = []
        var heartbeatError: (any Error)?
        var tokenCount = 0
        var holdToken = false
        var tokenError: (any Error)?
        var startError: (any Error)?
        var replacement: AgentVoiceOffer?
        var holdAgentStart = false
        var submitted: [AgentVoiceOffer] = []

        func record(_ line: String) { lock.withLock { sent.append(line) } }
        var log: [String] { lock.withLock { sent } }

        static func session(_ participant: String, expiresAt: Double = 4_000_000_000_000, url: String = "https://relay/one") -> HappyCallWire.Session {
            HappyCallWire.Session(relay: .init(url: url, token: nil, protocols: ["moq-transport-18"], expiresAt: expiresAt), namespace: "calls/c1",
                                  publish: "calls/c1/\(participant)", participantId: participant, preferredCodec: "mp4a.40.2", fallbackCodec: "opus",
                                  key: Data(repeating: 7, count: 32))
        }

        func callsOffered() async throws -> Bool { lock.withLock { offered } }
        func callFeatures() async throws -> HappyCallFeatures {
            lock.withLock { HappyCallFeatures(messaging: offered, offer: offersAgent ? offeredQuote : nil) }
        }
        func callFocus(_ callId: String, agentId: String?, sidebarSpaceId: String?) async throws {
            record("focus \(callId) \(agentId ?? "home") \(sidebarSpaceId ?? "none")")
            while lock.withLock({ focusHeld }) { try await Task.sleep(for: .milliseconds(5)) }
            throw AgentClientError.status(404, code: "not_found", message: nil)
        }
        func callAgent(_ agentId: String?, sidebarSpaceId: String?, quote: AgentVoiceOffer) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
            record("agent \(agentId ?? "home") \(sidebarSpaceId ?? "none")")
            let repriced = lock.withLock {
                submitted.append(quote)
                guard let replacement else { return false }
                self.replacement = nil
                offeredQuote = replacement
                return true
            }
            if repriced { throw AgentClientError.status(409, code: "voice_price_changed", message: "Stale") }
            while lock.withLock({ holdAgentStart && submitted.count == 1 }) { try await Task.sleep(for: .milliseconds(5)) }
            if let startError = lock.withLock({ startError }) { throw startError }
            let id = lock.withLock { agentAnswer }
            let call = HappyCallWire.Call(id: "c1", destination: .agent(id: id, title: "Launch"), status: .active, startedBy: "me", startedAt: 1_000,
                                          participants: [.init(participantId: "pa", role: .agent(id: id, title: "Launch"), broadcast: "calls/c1/pa", joinedAt: 1_000, connected: false),
                                                         .init(participantId: "pme", userId: "me", broadcast: "calls/c1/pme", joinedAt: 1_000)])
            lock.withLock { calls["c1"] = call }
            return (call, Self.session("pme"))
        }
        func callStart(channelId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
            record("start \(channelId)")
            if let startError = lock.withLock({ startError }) { throw startError }
            let call = HappyCallWire.Call(id: "c1", channelId: channelId, status: .active, startedBy: "me", startedAt: 1_000,
                                          participants: [.init(participantId: "pme", userId: "me", broadcast: "calls/c1/pme", joinedAt: 1_000),
                                                         .init(participantId: "pyou", userId: "you", broadcast: "calls/c1/pyou", joinedAt: 1_000)])
            lock.withLock { calls["c1"] = call }
            return (call, Self.session("pme"))
        }
        func callJoin(_ callId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
            record("join \(callId)")
            var call = try await self.call(callId)
            call.status = .active
            call.participants.append(.init(participantId: "pme", userId: "me", broadcast: "calls/\(callId)/pme", joinedAt: 2_000))
            lock.withLock { calls[callId] = call }
            return (call, Self.session("pme"))
        }
        func callToken(_ callId: String) async throws -> HappyCallWire.Session {
            record("token \(callId)")
            let count = lock.withLock { tokenCount += 1; return tokenCount }
            while lock.withLock({ holdToken }) { try await Task.sleep(for: .milliseconds(5)) }
            if let tokenError = lock.withLock({ tokenError }) { throw tokenError }
            return Self.session("pme", url: "https://relay/\(count + 1)")
        }
        func callHeartbeat(_ callId: String) async throws {
            record("heartbeat \(callId)")
            if let error = lock.withLock({ heartbeatError }) { throw error }
        }
        func callLeave(_ callId: String) async throws -> HappyCallWire.Call? { record("leave \(callId)"); return nil }
        func callDecline(_ callId: String) async throws -> HappyCallWire.Call? { record("decline \(callId)"); return nil }
        func call(_ callId: String) async throws -> HappyCallWire.Call {
            guard let call = lock.withLock({ calls[callId] }) else { throw AgentClientError.status(404, code: nil, message: nil) }
            return call
        }
        func channelCalls(_ channelId: String, limit: Int) async throws -> [HappyCallWire.Call] {
            record("calls \(channelId)")
            return Array(lock.withLock { calls.values.filter { $0.channelId == channelId } }.sorted { $0.startedAt > $1.startedAt }.prefix(limit))
        }
        func callRecording(_ callId: String) async throws -> HappyCallWire.Recording { .init(callId: callId, status: .ready, durationMs: 1000) }
        func callRecordingTrack(_ callId: String, participantId: String, track: String) async throws -> Data { Data() }
    }

    final class Media: HappyCallMedia, @unchecked Sendable {
        let lock = NSLock()
        var events: HappyCallMediaEvents?
        var relays: [String] = []
        var peers: [[String: String]] = []
        var muted: [Bool] = []
        var retries = 0
        var closed = false
        func relayUpdate(_ relay: HappyCallWire.Relay) { lock.withLock { relays.append(relay.url) } }
        func participantsUpdate(_ peers: [String: String]) { lock.withLock { self.peers.append(peers) } }
        func mutedUpdate(_ muted: Bool) { lock.withLock { self.muted.append(muted) } }
        func microphoneRetry() { lock.withLock { retries += 1 } }
        func level(_ participantId: String?) -> Float { 0 }
        func stats() -> HappyCallsStore.MediaStats { .init() }
        func close() { lock.withLock { closed = true } }
    }

    private func make(offered: Bool = true, agent: Bool = false) async -> (HappyCallsStore, Server, Media) {
        let server = Server()
        server.offered = offered
        server.offersAgent = agent
        let media = Media()
        let store = HappyCallsStore(routes: server, mediaOpen: { _, events in
            media.lock.withLock { media.events = events }
            return media
        }, now: { 10_000 })
        await store.identify("me", dms: ["dm1"])
        await store.resync()
        try? await eventually { await store.current.available == offered }
        return (store, server, media)
    }

    private func eventually(_ what: String = "", _ condition: @escaping @Sendable () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        for _ in 0..<200 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never: \(what)", file: file, line: line)
    }

    func testPolicyAndPluginEventsRefreshThePersonalOfferIndependentlyOfHumanCalls() async throws {
        let (store, server, _) = await make()
        server.lock.withLock { server.offersAgent = true }
        await store.settingsChanged("plugins.changed")
        try await eventually { await store.current.agentOffer == Self.quote }
        server.lock.withLock { server.offersAgent = false }
        await store.settingsChanged("policies.changed")
        try await eventually { await store.current.agentOffer == nil }
        try await store.start(channelId: "humans")
        await store.leave()
        XCTAssertEqual(server.log.first, "start humans")
    }

    func testRecheckBlocksChangedOrRevokedOffersWithoutPosting() async throws {
        for revoke in [true, false] {
            let (store, server, _) = await make(agent: true)
            server.lock.withLock {
                server.offersAgent = !revoke
                server.offeredQuote = AgentVoiceOffer(.object(["pluginId": .string("elevenlabs_voice"), "name": .string("ElevenLabs Voice"),
                                                              "provider": .string("ElevenLabs"), "enabled": .bool(true), "pricePerMinuteMicros": .number(150000)]))!
            }
            do { try await store.startAgent(nil, title: nil, sidebarSpaceId: nil, quote: Self.quote); XCTFail("Stale offer") } catch {}
            XCTAssertTrue(server.log.isEmpty)
            let state = await store.current
            XCTAssertNil(state.active)
            XCTAssertNotNil(state.failure)
            XCTAssertEqual(state.agentOffer?.pricePerMinuteMicros, revoke ? nil : 150000)
        }
    }

    func testPriceChangeRefreshesTheOfferButOnlyTheNextTapPostsIt() async throws {
        let (store, server, media) = await make(agent: true)
        let next = try XCTUnwrap(AgentVoiceOffer(.object(["pluginId": .string("elevenlabs_voice"), "name": .string("ElevenLabs Voice"),
                                                            "provider": .string("ElevenLabs"), "enabled": .bool(true), "pricePerMinuteMicros": .number(175000)])))
        server.lock.withLock { server.replacement = next }
        do { try await store.startAgent("a1", title: nil, sidebarSpaceId: nil, quote: Self.quote); XCTFail("Stale offer") } catch {}
        let stopped = await store.current
        XCTAssertNil(stopped.active)
        XCTAssertNil(media.lock.withLock { media.events })
        XCTAssertEqual(stopped.agentOffer, next)
        XCTAssertTrue(stopped.failure?.contains(next.formattedUSD(locale: AppLocalization.locale)) == true)
        XCTAssertEqual(server.lock.withLock { server.submitted }, [Self.quote])
        try await store.startAgent("a1", title: nil, sidebarSpaceId: nil, quote: next)
        XCTAssertEqual(server.lock.withLock { server.submitted }, [Self.quote, next])
        await store.leave()
    }

    func testDoubleTapWhileStartingSendsOnlyOneAgentCall() async throws {
        let (store, server, _) = await make(agent: true)
        server.lock.withLock { server.holdAgentStart = true }
        defer { server.lock.withLock { server.holdAgentStart = false } }
        let first = Task { try await store.startAgent(nil, title: "Happy", sidebarSpaceId: nil, quote: Self.quote) }
        try await eventually { server.lock.withLock { server.submitted.count == 1 } }
        do { try await store.startAgent(nil, title: "Happy", sidebarSpaceId: nil, quote: Self.quote); XCTFail("Duplicate") }
        catch HappyCallsError.refused { }
        server.lock.withLock { server.holdAgentStart = false }
        try await first.value
        XCTAssertEqual(server.lock.withLock { server.submitted }, [Self.quote])
        let active = await store.current.active
        XCTAssertEqual(active?.callId, "c1")
        await store.leave()
    }

    func testBillingAndPluginRejectionsNeverRetryOrOpenMedia() async throws {
        for (code, reason) in [(402, "voice_payment_required"), (403, "voice_disabled"), (503, "calls_unavailable")] {
            let (store, server, media) = await make(agent: true)
            server.lock.withLock { server.startError = AgentClientError.status(code, code: reason, message: "Server declined this call.") }
            do { try await store.startAgent(nil, title: nil, sidebarSpaceId: nil, quote: Self.quote); XCTFail("Unavailable") } catch {}
            let state = await store.current
            XCTAssertNil(state.active)
            XCTAssertEqual(state.failure, "Server declined this call.")
            XCTAssertNil(media.lock.withLock { media.events })
            XCTAssertEqual(server.log, ["agent home none"])
        }
    }

    func testHomeUsesNoFocusAndStartsPresenceBeforeTheRelayIsReady() async throws {
        let (store, server, media) = await make(agent: true)
        try await store.startAgent(nil, title: "Happy", sidebarSpaceId: "work", quote: Self.quote)
        try await eventually("presence and peer while connecting") {
            server.log.contains("heartbeat c1") && media.lock.withLock { media.peers.last == ["pa": "calls/c1/pa"] }
        }
        XCTAssertEqual(server.log.first, "agent home work")
        let state = await store.current
        XCTAssertEqual(state.active?.phase, .connecting)
        XCTAssertNil(state.active?.channelId)
        XCTAssertEqual(state.active?.call?.destination, .agent(id: "a1", title: "Launch"))
        XCTAssertTrue(state.incoming.isEmpty && state.held.isEmpty)
        do { try await store.join(callId: "c1"); XCTFail("Agent calls cannot be joined") } catch HappyCallsError.gone {}
        await store.mutedUpdate(true)
        XCTAssertEqual(media.lock.withLock { media.muted.last }, true)
        await store.leave()
        XCTAssertTrue(media.lock.withLock { media.closed })
        try await eventually("one leave") { server.log.filter { $0 == "leave c1" }.count == 1 }
    }

    func testAgentFeatureNeedsBothFlagsAndNeverFallsBackToAnotherAgent() async throws {
        XCTAssertFalse(HappyCallFeatures(messaging: false, offer: Self.quote).agent)
        let (store, server, media) = await make()
        do { try await store.startAgent(nil, title: nil, sidebarSpaceId: nil, quote: Self.quote); XCTFail("Unflagged") } catch HappyCallsError.off {}
        XCTAssertTrue(server.log.isEmpty)
        server.lock.withLock { server.offersAgent = true }
        await store.featuresUpdate(.init(messaging: true, offer: Self.quote))
        do { try await store.startAgent("another", title: nil, sidebarSpaceId: nil, quote: Self.quote); XCTFail("Wrong agent") } catch AgentClientError.invalidResponse {}
        try await eventually { server.log == ["agent another none", "leave c1"] }
        XCTAssertNil(media.lock.withLock { media.events })
        let state = await store.current
        XCTAssertNil(state.active)
        XCTAssertNotNil(state.failure)
    }

    func testAgentReconnectRefreshesInPlaceAndKeepsGuestIdentity() async throws {
        let (store, server, media) = await make(agent: true)
        try await store.startAgent("a1", title: "Launch", sidebarSpaceId: nil, quote: Self.quote)
        try await eventually { media.lock.withLock { media.events != nil } }
        media.events?.connection(.connected)
        try await eventually { await store.current.active?.phase == .live }
        server.lock.withLock {
            server.calls["c1"]?.participants.append(.init(participantId: "p2", userId: "guest", broadcast: "calls/c1/p2", joinedAt: 2_000))
        }
        media.events?.connection(.reconnecting)
        try await eventually("new session, both peers") {
            media.lock.withLock { media.relays.last == "https://relay/2" && media.peers.last == ["pa": "calls/c1/pa", "p2": "calls/c1/p2"] }
        }
        XCTAssertEqual(server.log.filter { $0.hasPrefix("agent") || $0.hasPrefix("join") }, ["agent a1 none"])
        await store.leave()
    }

    func testEventStreamAndMediaReconnectShareOneTokenRequest() async throws {
        let (store, server, media) = await make(agent: true)
        try await store.startAgent(nil, title: nil, sidebarSpaceId: nil, quote: Self.quote)
        try await eventually { media.lock.withLock { media.peers.last != nil } }
        media.events?.connection(.connected)
        try await eventually { await store.current.active?.phase == .live }
        server.lock.withLock { server.holdToken = true }
        await store.resync()
        try await eventually { server.log.contains("token c1") }
        media.events?.connection(.reconnecting)
        try await eventually { await store.current.active?.phase == .reconnecting }
        await store.resync()
        server.lock.withLock { server.holdToken = false }
        try await eventually { media.lock.withLock { media.relays.last == "https://relay/2" } }
        XCTAssertEqual(server.log.filter { $0.hasPrefix("token") }, ["token c1"])
        XCTAssertEqual(server.log.filter { $0.hasPrefix("agent") || $0.hasPrefix("join") }, ["agent home none"])
        await store.leave()
    }

    func testAgentTokenRefusalStopsMediaAndRecoversEndReason() async throws {
        for reason in [HappyCallWire.EndReason.hangup, .failed] {
            let (store, server, media) = await make(agent: true)
            try await store.startAgent("a1", title: nil, sidebarSpaceId: nil, quote: Self.quote)
            try await eventually { media.lock.withLock { media.peers.last != nil } }
            server.lock.withLock {
                server.calls["c1"]?.endReason = reason
                server.tokenError = AgentClientError.status(409, code: "call_ended", message: nil)
            }
            media.events?.relayRefused("ended")
            try await eventually {
                let state = await store.current
                return state.active == nil && state.resolvingAgentEnd == nil
            }
            let state = await store.current
            XCTAssertEqual(state.failure != nil, reason == .failed)
            XCTAssertTrue(media.lock.withLock { media.closed })
            XCTAssertFalse(server.log.contains("leave c1"))
        }
    }

    func testFocusIsSerialBestEffortAndChangesNeitherParticipantNorCall() async throws {
        let (store, server, _) = await make(agent: true)
        server.lock.withLock { server.focusHeld = true }
        try await store.startAgent("a1", title: nil, sidebarSpaceId: "one", quote: Self.quote)
        await store.focusUpdate(callId: "c1", agentId: "a1", sidebarSpaceId: "one")
        await store.focusUpdate(callId: "other", agentId: "elsewhere", sidebarSpaceId: nil)
        await store.focusUpdate(callId: "c1", agentId: "a2", sidebarSpaceId: "one")
        try await eventually { server.log.contains("focus c1 a2 one") }
        await store.focusUpdate(callId: "c1", agentId: "a3", sidebarSpaceId: nil)
        await store.focusUpdate(callId: "c1", agentId: nil, sidebarSpaceId: "two")
        XCTAssertEqual(server.log.filter { $0.hasPrefix("focus") }, ["focus c1 a2 one"])
        server.lock.withLock { server.focusHeld = false }
        try await eventually { server.log.contains("focus c1 home two") }
        let state = await store.current
        XCTAssertEqual(state.active?.call?.destination, .agent(id: "a1", title: "Launch"))
        XCTAssertNil(state.failure)
        await store.leave()
        await store.focusUpdate(callId: "c1", agentId: "later", sidebarSpaceId: nil)
        try await store.start(channelId: "humans")
        await store.focusUpdate(callId: "c1", agentId: "human", sidebarSpaceId: nil)
        await store.leave()
        XCTAssertEqual(server.log.filter { $0.hasPrefix("focus") }, ["focus c1 a2 one", "focus c1 home two"])
    }

    func testOnlyTheCurrentAgentsEndEventClosesMediaAndFailureIsVisible() async throws {
        let (store, _, media) = await make(agent: true)
        try await store.startAgent("a1", title: nil, sidebarSpaceId: nil, quote: Self.quote)
        try await eventually { media.lock.withLock { media.events != nil } }
        func end(_ id: String) throws -> JSONValue {
            let text = #"{"type":"calls.call.updated","payload":{"call":{"kind":"agent","id":"\#(id)","agentId":"a1","channelId":null,"status":"ended","endReason":"failed","startedBy":"me","startedAt":1000,"recording":false,"participants":[]}}}"#
            return try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
        }
        await store.receive(try end("c2"))
        XCTAssertFalse(media.lock.withLock { media.closed })
        await store.receive(try end("c1"))
        XCTAssertTrue(media.lock.withLock { media.closed })
        let state = await store.current
        XCTAssertNil(state.active)
        XCTAssertNotNil(state.failure)
    }

    func testFailedAgentStartKeepsTheServerMessageAndDoesNotRetry() async throws {
        let (store, server, _) = await make(agent: true)
        server.lock.withLock { server.startError = AgentClientError.status(503, code: "calls_unavailable", message: "Try again later.") }
        do { try await store.startAgent(nil, title: nil, sidebarSpaceId: nil, quote: Self.quote); XCTFail("Unavailable") }
        catch HappyCallsError.refused(let words) { XCTAssertEqual(words, "Try again later.") }
        let state = await store.current
        XCTAssertEqual(state.failure, "Try again later.")
        XCTAssertEqual(server.log, ["agent home none"])
        XCTAssertNil(state.active)
    }

    func testStartsAConnectsAndLeaves() async throws {
        let (store, server, media) = await make()
        try await store.start(channelId: "ch1")
        let now1 = await store.current
        var active = try XCTUnwrap(now1.active)
        XCTAssertEqual(active.callId, "c1")
        XCTAssertEqual(active.selfParticipantId, "pme")
        XCTAssertEqual(active.phase, .connecting)
        try await eventually("the media opens") { media.lock.withLock { media.events != nil } }
        // Only the others, by their broadcasts.
        try await eventually("peers") { media.lock.withLock { media.peers.last == ["pyou": "calls/c1/pyou"] } }
        media.events?.connection(.connected)
        try await eventually("live") { await store.current.active?.phase == .live }
        let now2 = await store.current
        active = try XCTUnwrap(now2.active)
        XCTAssertEqual(active.since, 10_000)
        try await eventually("a heartbeat at once") { server.log.contains("heartbeat c1") }
        await store.leave()
        let now3 = await store.current
        XCTAssertNil(now3.active)
        XCTAssertTrue(media.lock.withLock { media.closed })
        try await eventually("leave sent") { server.log.contains("leave c1") }
    }

    func testARelayDropReconnectsInPlaceAndNeverEndsTheCall() async throws {
        let (store, _, media) = await make()
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        media.events?.connection(.connected)
        try await eventually { await store.current.active?.phase == .live }
        media.events?.connection(.reconnecting)
        try await eventually("reconnecting") { await store.current.active?.phase == .reconnecting }
        media.events?.connection(.connected)
        try await eventually("live again") { await store.current.active?.phase == .live }
        let now4 = await store.current
        XCTAssertNotNil(now4.active)
    }

    func testARefusedRelayAsksForAFreshSessionAndRedials() async throws {
        let (store, server, media) = await make()
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        media.events?.relayRefused("unauthorized")
        try await eventually("a token") { server.log.contains("token c1") }
        try await eventually("handed to the media") { media.lock.withLock { media.relays == ["https://relay/2"] } }
        let now5 = await store.current
        XCTAssertNotNil(now5.active)
    }

    func testRenewsTwoMinutesBeforeExpiry() async throws {
        let server = Server()
        let media = Media()
        let store = HappyCallsStore(routes: ExpiringSoon(server: server), mediaOpen: { _, events in
            media.lock.withLock { media.events = events }
            return media
        }, now: { 10_000 })
        await store.availableUpdate(true)
        try await store.start(channelId: "ch1")
        // Expiring 125 s on: asked for at 5 s, the soonest.
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertFalse(server.log.contains("token c1"))
    }

    struct ExpiringSoon: HappyCallRoutes {
        let server: Server
        func callsOffered() async throws -> Bool { true }
        func callStart(channelId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
            let (call, _) = try await server.callStart(channelId: channelId)
            return (call, Server.session("pme", expiresAt: 10_000 + 125_000))
        }
        func callJoin(_ callId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) { try await server.callJoin(callId) }
        func callToken(_ callId: String) async throws -> HappyCallWire.Session { try await server.callToken(callId) }
        func callHeartbeat(_ callId: String) async throws { try await server.callHeartbeat(callId) }
        func callLeave(_ callId: String) async throws -> HappyCallWire.Call? { try await server.callLeave(callId) }
        func callDecline(_ callId: String) async throws -> HappyCallWire.Call? { try await server.callDecline(callId) }
        func call(_ callId: String) async throws -> HappyCallWire.Call { try await server.call(callId) }
        func channelCalls(_ channelId: String, limit: Int) async throws -> [HappyCallWire.Call] { [] }
        func callRecording(_ callId: String) async throws -> HappyCallWire.Recording { try await server.callRecording(callId) }
        func callRecordingTrack(_ callId: String, participantId: String, track: String) async throws -> Data { Data() }
    }

    func testAMicrophoneFailureNeverEndsTheCall() async throws {
        let (store, _, media) = await make()
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        media.events?.microphone(.unavailable("No microphone is connected."))
        try await eventually { await store.current.active?.microphone == .unavailable("No microphone is connected.") }
        await store.microphoneRetry()
        let now6 = await store.current
        XCTAssertEqual(now6.active?.microphone, .opening)
        XCTAssertEqual(media.lock.withLock { media.retries }, 1)
        media.events?.microphone(.on)
        try await eventually { await store.current.active?.microphone == .on }
    }

    func testAHeartbeatTheServerRefusesEndsTheCallHere() async throws {
        let (store, server, media) = await make()
        server.lock.withLock { server.heartbeatError = AgentClientError.status(409, code: "not_in_call", message: nil) }
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        media.events?.connection(.connected)
        try await eventually("ended") { await store.current.active == nil }
        let now7 = await store.current
        XCTAssertEqual(now7.failure, "You're no longer in this call.")
        XCTAssertTrue(media.lock.withLock { media.closed })
    }

    func testTheServersEndEndsItHere() async throws {
        let (store, server, media) = await make()
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        server.lock.withLock { server.calls["c1"]?.status = .ended; server.calls["c1"]?.endReason = .hangup }
        await store.receive(.object(["type": .string("calls.call.updated"), "payload": .object(["call": .object(["id": .string("c1")])])]))
        try await eventually("ended") { await store.current.active == nil }
        let now8 = await store.current
        XCTAssertNil(now8.failure)
    }

    func testADMCallRingsUntilDeclined() async throws {
        let (store, server, _) = await make()
        server.lock.withLock {
            server.calls["c9"] = HappyCallWire.Call(id: "c9", channelId: "dm1", status: .ringing, startedBy: "you", startedAt: 9_000,
                                                    participants: [.init(participantId: "pyou", userId: "you", broadcast: "calls/c9/pyou", joinedAt: 9_000)])
        }
        await store.receive(.object(["type": .string("calls.call.updated"), "payload": .object(["call": .object(["id": .string("c9")])])]))
        try await eventually("rings") { await store.current.incoming.map(\.id) == ["c9"] }
        await store.decline("c9")
        let now9 = await store.current
        XCTAssertEqual(now9.incoming, [])
        try await eventually { server.log.contains("decline c9") }
    }

    func testAnsweringJoinsTheRingingCall() async throws {
        let (store, server, media) = await make()
        server.lock.withLock {
            server.calls["c9"] = HappyCallWire.Call(id: "c9", channelId: "dm1", status: .ringing, startedBy: "you", startedAt: 9_000,
                                                    participants: [.init(participantId: "pyou", userId: "you", broadcast: "calls/c9/pyou", joinedAt: 9_000)])
        }
        await store.rang(callId: "c9")
        try await eventually { await store.current.incoming.count == 1 }
        try await store.join(callId: "c9")
        let now10 = await store.current
        XCTAssertEqual(now10.incoming, [])
        let now11 = await store.current
        XCTAssertEqual(now11.active?.outgoing, false)
        try await eventually { media.lock.withLock { media.peers.last == ["pyou": "calls/c9/pyou"] } }
    }

    /// A VoIP push woke the app: the store has read nothing, and answering asks
    /// whether calls are offered, then joins in the channel the push named.
    func testAnsweringFromAPushJoinsBeforeAnythingWasRead() async throws {
        let server = Server()
        server.calls["c9"] = HappyCallWire.Call(id: "c9", channelId: "dm1", status: .ringing, startedBy: "you", startedAt: 9_000,
                                                participants: [.init(participantId: "pyou", userId: "you", broadcast: "calls/c9/pyou", joinedAt: 9_000)])
        let media = Media()
        let store = HappyCallsStore(routes: server, mediaOpen: { _, events in
            media.lock.withLock { media.events = events }
            return media
        }, now: { 10_000 })
        try await store.answer(callId: "c9", channelId: "dm1")
        let active = await store.current.active
        XCTAssertEqual(active?.callId, "c9")
        XCTAssertEqual(active?.channelId, "dm1")
        XCTAssertEqual(server.log, ["join c9"])
        try await eventually { media.lock.withLock { media.peers.last == ["pyou": "calls/c9/pyou"] } }
    }

    func testAnsweringFromAPushWhereCallsAreOffIsRefused() async throws {
        let server = Server()
        server.offered = false
        let store = HappyCallsStore(routes: server, mediaOpen: { _, _ in Media() }, now: { 10_000 })
        do {
            try await store.answer(callId: "c9", channelId: "dm1")
            XCTFail("joined")
        } catch {
            XCTAssertEqual(error as? HappyCallsError, .off)
        }
        XCTAssertEqual(server.log, [])
    }

    func testAnAnsweredDMIsOverOnceEveryoneElseHungUp() async throws {
        let (store, server, media) = await make()
        server.lock.withLock {
            server.calls["c9"] = HappyCallWire.Call(id: "c9", channelId: "dm1", status: .ringing, startedBy: "you", startedAt: 9_000,
                                                    participants: [.init(participantId: "pyou", userId: "you", broadcast: "calls/c9/pyou", joinedAt: 9_000)])
        }
        await store.rang(callId: "c9")
        try await eventually { await store.current.incoming.count == 1 }
        try await store.join(callId: "c9")
        try await eventually { media.lock.withLock { media.events != nil } }
        server.lock.withLock {
            server.calls["c9"]?.answeredAt = 9_500
            server.calls["c9"]?.participants[0].leftAt = 9_900
        }
        await store.receive(.object(["type": .string("calls.call.updated"), "payload": .object(["call": .object(["id": .string("c9")])])]))
        try await eventually("over") { await store.current.active == nil }
        try await eventually("left") { server.log.contains("leave c9") }
    }

    func testOffNothingStartsButACallGoingOnFinishes() async throws {
        let (store, server, media) = await make()
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        await store.availableUpdate(false)
        let now12 = await store.current
        XCTAssertNotNil(now12.active)
        // It still hears its own end.
        server.lock.withLock { server.calls["c1"]?.status = .ended }
        await store.receive(.object(["type": .string("calls.call.updated"), "payload": .object(["call": .object(["id": .string("c1")])])]))
        try await eventually { await store.current.active == nil }
        do {
            try await store.start(channelId: "ch1")
            XCTFail("started while off")
        } catch {
            XCTAssertEqual(error as? HappyCallsError, .off)
        }
    }

    func testARefusedStartSaysWhy() async throws {
        let (store, server, _) = await make()
        server.lock.withLock { server.startError = AgentClientError.status(409, code: "archived", message: nil) }
        do {
            try await store.start(channelId: "ch1")
            XCTFail("started")
        } catch {}
        let now13 = await store.current
        XCTAssertNil(now13.active)
        let now14 = await store.current
        XCTAssertEqual(now14.failure, "This channel is archived, so it can't have calls.")
    }

    func testACallMessageReadsItsCallByIDAndFollowsIt() async throws {
        let (store, server, _) = await make()
        server.lock.withLock {
            server.calls["c5"] = HappyCallWire.Call(id: "c5", channelId: "ch1", status: .active, startedBy: "you", startedAt: 9_000,
                                                    participants: [.init(participantId: "pyou", userId: "you", broadcast: "calls/c5/pyou", joinedAt: 9_000)])
        }
        await store.channelOpen("ch1")
        await store.want(["c5"])
        try await eventually("held") { await store.current.held["c5"]?.status == .active }
        let live = await store.current.live(in: "ch1")
        XCTAssertEqual(live?.id, "c5")
        server.lock.withLock { server.calls["c5"]?.status = .ended; server.calls["c5"]?.endedAt = 70_000; server.calls["c5"]?.recording = true }
        await store.receive(.object(["type": .string("calls.call.updated"), "payload": .object(["call": .object(["id": .string("c5")])])]))
        try await eventually("ended") { await store.current.held["c5"]?.status == .ended }
        try await eventually("its recording read") { await store.current.recordings["c5"]?.status == .ready }
        let after = await store.current.live(in: "ch1")
        XCTAssertNil(after)
        // Leaving the page lets them go.
        await store.channelClose("ch1")
        let closed = await store.current
        XCTAssertNil(closed.held["c5"])
        XCTAssertNil(closed.recordings["c5"])
    }

    func testOpeningAChannelHoldsTheCallGoingOnThere() async throws {
        let (store, server, _) = await make()
        server.lock.withLock {
            server.calls["c7"] = HappyCallWire.Call(id: "c7", channelId: "ch1", status: .active, startedBy: "you", startedAt: 9_000,
                                                    participants: [.init(participantId: "pyou", userId: "you", broadcast: "calls/c7/pyou", joinedAt: 9_000)])
        }
        await store.channelOpen("ch1")
        try await eventually("live") { await store.current.live(in: "ch1")?.id == "c7" }
        XCTAssertEqual(server.log, ["calls ch1"])
    }

    func testAnEndedNewestCallIsntHeldFromTheListing() async throws {
        let (store, server, _) = await make()
        server.lock.withLock {
            server.calls["c7"] = HappyCallWire.Call(id: "c7", channelId: "ch1", status: .ended, startedBy: "you", startedAt: 9_000)
        }
        await store.channelOpen("ch1")
        try await eventually("read") { server.log == ["calls ch1"] }
        try await Task.sleep(for: .milliseconds(50))
        let held = await store.current.held
        XCTAssertEqual(held, [:])
    }

    func testACallTheServerDoesntHaveIsGone() async throws {
        let (store, server, _) = await make()
        await store.channelOpen("ch1")
        await store.want(["nope"])
        try await eventually("gone") { await store.current.gone.contains("nope") }
        // Never asked for again.
        await store.want(["nope"])
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(server.log, ["calls ch1"])
    }

    func testADeletedCallEndsHereAndGoes() async throws {
        let (store, _, media) = await make()
        await store.channelOpen("ch1")
        try await store.start(channelId: "ch1")
        try await eventually { media.lock.withLock { media.events != nil } }
        let held = await store.current.held["c1"]
        XCTAssertNotNil(held)
        await store.receive(.object(["type": .string("calls.call.deleted"), "payload": .object(["callId": .string("c1"), "channelId": .string("ch1")])]))
        let now = await store.current
        XCTAssertNil(now.active)
        XCTAssertNil(now.held["c1"])
        XCTAssertTrue(now.gone.contains("c1"))
        XCTAssertTrue(media.lock.withLock { media.closed })
    }

    func testTheFlagIsReadFromTheConfigAnswer() {
        XCTAssertTrue(HappyCallWire.flagOn(config: .object(["config": .object(["featureFlags": .array([.string("voice_calls")])])])))
        XCTAssertTrue(HappyCallWire.flagOn(config: .object(["featureFlags": .array([.string("x"), .string("voice_calls")])])))
        XCTAssertFalse(HappyCallWire.flagOn(config: .object(["config": .object(["featureFlags": .array([.string("gen_ui_forms")])])])))
        XCTAssertFalse(HappyCallWire.flagOn(config: nil))
    }

    func testReadsTheWire() throws {
        let call = try XCTUnwrap(HappyCallWire.call(try JSONValue.decode(Data("""
        {"id":"c1","channelId":"ch1","status":"ended","endReason":"hangup","startedBy":"u1","startedAt":1765900000000,
         "answeredAt":"2025-12-16T16:00:01Z","endedAt":1765900060000,"declinedBy":[],"recording":true,
         "participants":[{"participantId":"0123456789abcdef0123456789abcdef","userId":"u1","broadcast":"calls/c1/0123456789abcdef0123456789abcdef",
                          "joinedAt":1765900000000,"leftAt":null,"connected":true},{"participantId":"x"}]}
        """.utf8))))
        XCTAssertEqual(call.status, .ended)
        XCTAssertEqual(call.endReason, .hangup)
        XCTAssertEqual(call.answeredAt, 1_765_900_801_000)
        XCTAssertEqual(call.participants.count, 1)
        XCTAssertEqual(call.participants[0].broadcast, "calls/c1/0123456789abcdef0123456789abcdef")
        let session = try XCTUnwrap(HappyCallWire.session(try JSONValue.decode(Data("""
        {"relay":{"url":"https://draft-18.cloudflare.mediaoverquic.com/tok","protocols":["moq-transport-18"],"expiresAt":1765900000000},
         "namespace":"calls/c1","publish":"calls/c1/p1","participantId":"p1","codecs":{"preferred":"mp4a.40.2","fallback":"opus"},
         "media":{"scheme":"happy-calls-frame-v1","key":"\(Data(repeating: 7, count: 32).base64EncodedString())"}}
        """.utf8))))
        XCTAssertNil(session.relay.token)
        XCTAssertEqual(session.relay.url, "https://draft-18.cloudflare.mediaoverquic.com/tok")
        XCTAssertFalse(session.description.contains("tok"))
        // Another scheme can't be joined.
        XCTAssertNil(HappyCallWire.session(try JSONValue.decode(Data("""
        {"relay":{"url":"u","protocols":["p"],"expiresAt":1},"namespace":"n","participantId":"p","codecs":{"preferred":"a","fallback":"b"},
         "media":{"scheme":"other","key":"\(Data(repeating: 7, count: 32).base64EncodedString())"}}
        """.utf8))))
    }
}
