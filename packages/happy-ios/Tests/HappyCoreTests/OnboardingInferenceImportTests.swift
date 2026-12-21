import Foundation
import XCTest
@testable import HappyCore

final class OnboardingInferenceImportTests: XCTestCase {
    private let found = OnboardingGate.Found(computerId: "mac", computer: "Mac", itemId: "item", provider: "claude-code", service: "Claude", kind: .oauth)

    func testImportUsesTheFoundComputerAndPersonalScope() async throws {
        let server = DiscoveryServer()
        let result = await AgentClient(transport: server, token: "test").importFoundSignIn(found)
        XCTAssertEqual(result, .imported)
        let calls = await server.methods
        XCTAssertEqual(calls, ["GET", "POST", "GET"])
        let body = await server.body
        let json = try JSONDecoder().decode([String: [[String: String]]].self, from: XCTUnwrap(body))
        XCTAssertEqual(json, ["import": [["itemId": "item", "scope": "personal"]]])
    }

    func testFailedScopeReadDoesNotImportIntoTeam() async {
        let server = DiscoveryServer(fail: true)
        let result = await AgentClient(transport: server, token: "test").importFoundSignIn(found)
        XCTAssertEqual(result, .failed)
        let calls = await server.methods
        XCTAssertEqual(calls, ["GET"])
    }
}

private actor DiscoveryServer: AgentTransport {
    let fail: Bool
    var methods: [String] = []
    var body: Data?
    init(fail: Bool = false) { self.fail = fail }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        methods.append(method)
        guard path == "/v0/computers/mac/inference-discovery", !fail else { return .init(status: 403, body: Data("{}".utf8)) }
        if method == "POST" {
            self.body = body
            return .init(status: 202, body: Data(#"{"status":"running"}"#.utf8))
        }
        let result = self.body == nil ? "available" : "imported"
        return .init(status: 200, body: Data(#"{"scopes":{"team":false,"personal":true},"status":"done","items":[{"id":"item","result":{"kind":"\#(result)"}}]}"#.utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw URLError(.unsupportedURL) }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.unsupportedURL) }
    func close() {}
}
