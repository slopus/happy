import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// The registration used for the first request must also reach every
/// foreground change. Channel names and human chat IDs have no place here.
final class AgentCallTransportTests: XCTestCase {
    private actor Server: AgentTransport {
        struct Sent: Sendable {
            let path: String
            let clientId: String?
            let json: JSONValue?
        }
        let flagged: Bool
        let clientTools: Bool
        private(set) var posts = [Sent]()
        init(flagged: Bool = true, clientTools: Bool = true) { self.flagged = flagged; self.clientTools = clientTools }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
            if method == "POST" {
                posts.append(Sent(path: path, clientId: headers["X-Happy-Client-Id"], json: body.flatMap { try? JSONValue.decode($0) }))
            }
            switch path {
            case "/v0/health": return ok(#"{"ready":true,"capabilities":{"calls":true,"agentCalls":true,"clientTools":\#(clientTools)}}"#)
            case "/v0/config": return ok(flagged ? #"{"featureFlags":["voice_calls","agent_calls"],"agentVoice":{"pluginId":"elevenlabs_voice","name":"ElevenLabs Voice","provider":"ElevenLabs","enabled":true,"pricePerMinuteMicros":120000}}"# : #"{"featureFlags":["voice_calls"]}"#)
            case "/v0/calls/agent", "/v0/agents/do%20this/call":
                return ok(#"""
                {"call":{"id":"c1","kind":"agent","channelId":null,"agentId":"do this","agentTitle":"Trip","status":"active",
                         "startedBy":"u1","startedAt":1800000000000,"answeredAt":1800000000000,"recording":false,"participants":[
                           {"participantId":"q","role":"agent","agentId":"do this","agentTitle":"Trip","broadcast":"calls/c1/q","userId":null,"joinedAt":1800000000000,"connected":false},
                           {"participantId":"p","role":"user","userId":"u1","broadcast":"calls/c1/p","joinedAt":1800000000000,"connected":true}]},
                 "session":{"relay":{"url":"https://relay.invalid/","protocols":["moq-transport-18"],"expiresAt":1800003600000},
                           "namespace":"calls/c1","publish":"calls/c1/p","participantId":"p","codecs":{"preferred":"mp4a.40.2","fallback":"opus"},
                           "media":{"scheme":"happy-calls-frame-v1","key":"\#(Data(repeating: 7, count: 32).base64EncodedString())"}}}
                """#)
            case "/v0/calls/c1/focus": return HTTP1Response(status: 204, body: Data())
            default: throw AgentClientError.invalidResponse
            }
        }
        func close() {}
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    }

    func testHomeChatAndClearFocusKeepRegisteredClient() async throws {
        let server = Server()
        let client = AgentClient(transport: server, token: "fixture", cluster: true, clientId: "registered")
        let features = try await client.callFeatures()
        XCTAssertTrue(features.agent)
        let quote = try XCTUnwrap(features.offer)
        let (call, session) = try await client.callAgent(nil, sidebarSpaceId: "work", quote: quote)
        XCTAssertNil(call.channelId)
        XCTAssertEqual(call.participants.first?.role, .agent(id: "do this", title: "Trip"))
        XCTAssertEqual(call.others(than: session.participantId), ["q": "calls/c1/q"])
        XCTAssertFalse(call.recording)
        _ = try await client.callAgent("do this", sidebarSpaceId: nil, quote: quote)
        try await client.callFocus("c1", agentId: "current", sidebarSpaceId: "work")
        try await client.callFocus("c1", agentId: nil, sidebarSpaceId: nil)
        let posts = await server.posts
        XCTAssertEqual(posts.map(\.path), ["/v0/calls/agent", "/v0/agents/do%20this/call", "/v0/calls/c1/focus", "/v0/calls/c1/focus"])
        XCTAssertTrue(posts.allSatisfy { $0.clientId == "registered" })
        for sent in posts.prefix(2) {
            XCTAssertEqual(sent.json?["pricePerMinuteMicros"], .number(120000))
            XCTAssertEqual(sent.json?["pluginId"], .string("elevenlabs_voice"))
        }
        XCTAssertEqual(posts.first?.json?["sidebarSpaceId"], .string("work"))
        XCTAssertNotNil(posts.first?.json?["mutationId"]?.stringValue)
        XCTAssertEqual(posts.dropLast().last?.json, .object(["agentId": .string("current"), "sidebarSpaceId": .string("work")]))
        XCTAssertEqual(posts.last?.json, .object(["agentId": .null]))
    }

    func testOnlyAStrictPositiveEnabledMemberOfferIsChargeable() throws {
        let capabilities: JSONValue = .object(["calls": .bool(true), "agentCalls": .bool(true)])
        let entry: [String: JSONValue] = ["pluginId": .string("elevenlabs_voice"), "name": .string("ElevenLabs Voice"), "provider": .string("ElevenLabs"),
                                              "enabled": .bool(true), "pricePerMinuteMicros": .number(120000)]
        let flags: JSONValue = .array([.string("voice_calls"), .string("agent_calls")])
        func read(_ selected: JSONValue?, _ flags: JSONValue, _ health: JSONValue) -> HappyCallFeatures {
            var config: [String: JSONValue] = ["featureFlags": flags, "voicePlugins": .array([.object(entry)])]
            config["agentVoice"] = selected
            return HappyCallFeatures(capabilities: health, config: .object(config))
        }
        let active = read(.object(entry), flags, capabilities)
        let quote = try XCTUnwrap(active.offer)
        XCTAssertEqual(quote.formattedUSD(locale: Locale(identifier: "en_US")), "$0.12")
        XCTAssertEqual(active.voicePlugins, [quote])
        for absent in [nil, JSONValue.null] { XCTAssertNil(read(absent, flags, capabilities).offer) }
        for price in [JSONValue.null, .string("120000"), .number(0), .number(-1), .number(1.5), .bool(true), .number(1e20)] {
            var bad = entry; bad["pricePerMinuteMicros"] = price
            XCTAssertNil(read(.object(bad), flags, capabilities).offer)
        }
        for field in ["pluginId", "name", "provider", "enabled"] {
            var bad = entry; bad[field] = nil
            XCTAssertNil(read(.object(bad), flags, capabilities).offer)
        }
        var disabled = entry; disabled["enabled"] = .bool(false)
        XCTAssertNil(read(.object(disabled), flags, capabilities).offer)
        XCTAssertNil(read(.object(entry), .array([.string("voice_calls")]), capabilities).offer)
        XCTAssertNil(read(.object(entry), .array([.string("agent_calls")]), capabilities).offer)
        XCTAssertNil(read(.object(entry), flags, .object(["calls": .bool(true)])).offer)
        var fractional = entry; fractional["pricePerMinuteMicros"] = .number(123456)
        XCTAssertEqual(read(.object(fractional), flags, capabilities).offer?.formattedUSD(locale: Locale(identifier: "en_US")), "$0.123456")
    }

    func testLegacyOptInIsPersistentAndScopedToTheMemberAndServer() throws {
        let suite = "voice.tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        func preference(_ server: String, _ user: String) throws -> AgentVoicePreference {
            try XCTUnwrap(AgentVoicePreference(server: server, userId: user, defaults: defaults))
        }
        let mine = try preference("one", "me")
        XCTAssertFalse(mine.legacy)
        mine.legacy = true
        XCTAssertTrue(try preference("one", "me").legacy)
        XCTAssertFalse(try preference("two", "me").legacy)
        XCTAssertFalse(try preference("one", "someone").legacy)
        XCTAssertNil(AgentVoicePreference(server: "one", userId: nil, defaults: defaults))
        mine.legacy = false
        XCTAssertFalse(try preference("one", "me").legacy)
    }

    func testHumanCallsStayEnabledWithoutAgentFlag() async throws {
        let server = Server(flagged: false, clientTools: false)
        let client = AgentClient(transport: server, token: "fixture", cluster: true, clientId: "registered")
        let features = try await client.callFeatures()
        XCTAssertEqual(features, HappyCallFeatures(messaging: true))
    }
}
