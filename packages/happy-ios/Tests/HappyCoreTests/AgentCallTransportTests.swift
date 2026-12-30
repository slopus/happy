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
            case "/v0/config": return ok(flagged ? #"{"featureFlags":["voice_calls","agent_calls"]}"# : #"{"featureFlags":["voice_calls"]}"#)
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
        let (call, session) = try await client.callAgent(nil, sidebarSpaceId: "work")
        XCTAssertNil(call.channelId)
        XCTAssertEqual(call.participants.first?.role, .agent(id: "do this", title: "Trip"))
        XCTAssertEqual(call.others(than: session.participantId), ["q": "calls/c1/q"])
        XCTAssertFalse(call.recording)
        _ = try await client.callAgent("do this", sidebarSpaceId: nil)
        try await client.callFocus("c1", agentId: "current", sidebarSpaceId: "work")
        try await client.callFocus("c1", agentId: nil, sidebarSpaceId: nil)
        let posts = await server.posts
        XCTAssertEqual(posts.map(\.path), ["/v0/calls/agent", "/v0/agents/do%20this/call", "/v0/calls/c1/focus", "/v0/calls/c1/focus"])
        XCTAssertTrue(posts.allSatisfy { $0.clientId == "registered" })
        XCTAssertEqual(posts.first?.json?["sidebarSpaceId"], .string("work"))
        XCTAssertNotNil(posts.first?.json?["mutationId"]?.stringValue)
        XCTAssertEqual(posts.dropLast().last?.json, .object(["agentId": .string("current"), "sidebarSpaceId": .string("work")]))
        XCTAssertEqual(posts.last?.json, .object(["agentId": .null]))
    }

    func testHumanCallsStayEnabledWithoutAgentFlag() async throws {
        let server = Server(flagged: false, clientTools: false)
        let client = AgentClient(transport: server, token: "fixture", cluster: true, clientId: "registered")
        let features = try await client.callFeatures()
        XCTAssertEqual(features, HappyCallFeatures(messaging: true))
    }
}
