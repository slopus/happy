import Foundation
import XCTest
@testable import HappyCore

final class OnboardingInferenceSearchTests: XCTestCase {
    private func gates(online: Bool = true, may: Bool = true, denied: Bool = false) throws -> Onboarding {
        let denial = denied ? #""discoveryAccess":{"outcome":"denied"}"# : ""
        return try JSONDecoder().decode(Onboarding.self, from: Data(#"""
        {"finished":false,"gates":[
          {"id":"computer","scope":"member","requirement":"optional","status":"done","data":{"own":true,"computers":[
            {"id":"shared","access":"shared","status":"online","runsWork":true},
            {"id":"unsupported","access":"private","status":"online","runsWork":false},
            {"id":"mac","access":"private","status":"\#(online ? "online" : "offline")","runsWork":true}]}},
          {"id":"inference","scope":"member","requirement":"optional","status":"open","canComplete":\#(may),"data":{\#(denial)}}]}
        """#.utf8))
    }

    func testAutomaticCollisionReadsAgainAndManualRetryIsExplicit() async throws {
        for code in [200, 409] {
            for automatic in [true, false] {
                let server = SearchServer("done", postStatus: code)
                let result = try await AgentClient(transport: server, token: "test").searchInference(computer: "mac", automatic: automatic)
                XCTAssertEqual(result.status, .done)
                let calls = await server.calls
                let path = "/v0/computers/mac/inference-discovery"
                let query = automatic ? "?onboarding=true&automatic=true" : "?onboarding=true"
                XCTAssertEqual(calls, ["POST " + path + query + " {}", "GET " + path])
            }
        }
    }

    @MainActor func testExplicitRetryOnlySearchesTheCurrentFailedComputer() async throws {
        let server = SearchServer("failed")
        let search = OnboardingInferenceSearch(client: AgentClient(transport: server, token: "test"))
        let denied = try gates(denied: true)
        let computer = try XCTUnwrap(OnboardingInferenceSearch.retryComputer(denied))
        XCTAssertNil(OnboardingInferenceSearch.retryComputer(try gates(online: false, denied: true)))
        search.update(item: "card", onboarding: denied)
        await search.retry(computer: computer, card: "old")
        await search.retry(computer: computer, card: "card")
        let calls = await server.calls
        XCTAssertEqual(calls, ["GET /v0/computers/mac/inference-discovery", "GET /v0/onboarding/chat",
                               "POST /v0/computers/mac/inference-discovery?onboarding=true {}"])
    }

    @MainActor func testLateJoinOnlySearchesOnceAndNeverImports() async throws {
        let server = SearchServer()
        let search = OnboardingInferenceSearch(client: AgentClient(transport: server, token: "test"))
        search.update(item: nil, onboarding: try gates())
        search.update(item: "card", onboarding: try gates(online: false))
        search.update(item: "card", onboarding: try gates(may: false))
        search.update(item: "card", onboarding: try gates(denied: true))
        try await Task.sleep(for: .milliseconds(30))
        let before = await server.calls
        XCTAssertTrue(before.isEmpty)
        let joined = try gates()
        for _ in 0..<10 { search.update(item: "card", onboarding: joined) }
        for _ in 0..<100 {
            if await server.calls.count == 3 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        search.update(item: nil, onboarding: joined)
        search.update(item: "card", onboarding: joined)
        try await Task.sleep(for: .milliseconds(30))
        let calls = await server.calls
        XCTAssertEqual(calls, ["GET /v0/computers/mac/inference-discovery", "GET /v0/onboarding/chat",
                               "POST /v0/computers/mac/inference-discovery?onboarding=true&automatic=true {}"])
    }

    @MainActor func testNeverOverridesExistingOrUncertainResults() async throws {
        for status in ["failed", "waiting", "running", "done", "unknown", "forbidden", "noScope", "stale"] {
            let server = SearchServer(status)
            let search = OnboardingInferenceSearch(client: AgentClient(transport: server, token: "test"))
            search.update(item: "card", onboarding: try gates())
            try await Task.sleep(for: .milliseconds(50))
            let calls = await server.calls
            XCTAssertEqual(calls.count, status == "stale" ? 2 : 1, status)
            XCTAssertTrue(calls.allSatisfy { $0.hasPrefix("GET ") }, status)
            search.update(item: nil, onboarding: nil)
        }
    }

    @MainActor func testLeavingWhileCheckingCardCancelsSearch() async throws {
        let server = SearchServer("delay")
        let search = OnboardingInferenceSearch(client: AgentClient(transport: server, token: "test"))
        search.update(item: "card", onboarding: try gates())
        for _ in 0..<100 {
            if await server.calls.count == 2 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        search.update(item: nil, onboarding: nil)
        try await Task.sleep(for: .milliseconds(50))
        let calls = await server.calls
        XCTAssertEqual(calls.count, 2)
        XCTAssertTrue(calls.allSatisfy { $0.hasPrefix("GET ") })
    }
}

private actor SearchServer: AgentTransport {
    var calls: [String] = []
    let status: String
    let postStatus: Int
    init(_ status: String = "none", postStatus: Int = 202) { self.status = status; self.postStatus = postStatus }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        calls.append(method + " " + path + (body.map { " " + String(decoding: $0, as: UTF8.self) } ?? ""))
        if path == "/v0/onboarding/chat" {
            if status == "delay" { try? await Task.sleep(for: .seconds(2)) }
            let awaited = status == "stale" ? "new" : "card"
            return .init(status: 200, body: Data(#"{"status":"waiting","awaiting":"\#(awaited)","input":{"kind":"step","step":"inference"}}"#.utf8))
        }
        if method == "POST" { return .init(status: postStatus, body: Data("{}".utf8)) }
        let value = ["delay", "stale", "noScope"].contains(status) ? "none" : status
        return .init(status: status == "forbidden" ? 404 : 200, body: Data(#"{"status":"\#(value)","scopes":{"team":false,"personal":\#(status != "noScope")},"items":[]}"#.utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw URLError(.unsupportedURL) }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.unsupportedURL) }
    func close() {}
}
