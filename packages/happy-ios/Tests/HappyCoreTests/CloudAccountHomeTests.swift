import Foundation
import XCTest
@testable import HappyCore

/// `GET /v1/servers` answers the servers, the waitlist setting and the
/// account in one response: the connect flow reads nothing else for them.
final class CloudAccountHomeTests: XCTestCase {
    private actor API: HTTPTransport {
        private(set) var requests: [String] = []

        func send(_ request: HTTPRequest) async throws -> HTTPResponse {
            requests.append("\(request.method) \(request.url.path)")
            let body = #"{"servers":[{"id":"s1","name":"acme","url":"https://acme.example/","role":"owner"}],"server_waitlist":true,"account":{"id":"a1","email":"alex@example.com"}}"#
            return HTTPResponse(status: 200, body: Data(body.utf8))
        }
    }

    private actor StarterAPI: HTTPTransport {
        var status = 201
        var requests: [HTTPRequest] = []
        func set(_ status: Int) { self.status = status }
        func send(_ request: HTTPRequest) async throws -> HTTPResponse {
            requests.append(request)
            let server = #"{"server":{"id":"s1","name":"generated","url":"https://generated.example/"}}"#
            let body = status == 409 ? #"{"code":"starter_unavailable"}"# : server
            return HTTPResponse(status: status, body: Data(body.utf8))
        }
    }

    func testOnlyAReserved201CreatesAStarter() async throws {
        let api = StarterAPI()
        let account = CloudAccount.preview(token: "account", http: api)
        let server = try await account.starter()
        XCTAssertEqual(server?.name, "generated")
        let requests = await api.requests
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.url.path, "/v1/servers")
        XCTAssertEqual(try JSONDecoder().decode([String: String].self, from: XCTUnwrap(request.body)), ["name": "@starter"])
        await api.set(409)
        let refused = try await account.starter()
        XCTAssertNil(refused)
        await api.set(200)
        do { _ = try await account.starter(); XCTFail("ambiguous reply must be recovered by read") }
        catch CloudAccountError.invalidResponse {}
    }

    func testTheListCarriesTheWaitlistSettingAndTheAccount() async throws {
        let api = API()
        let home = try await CloudAccount.preview(token: "account", http: api).home()
        XCTAssertEqual(home.servers.map(\.name), ["acme"])
        XCTAssertEqual(home.serverWaitlist, true)
        XCTAssertEqual(home.account?.email, "alex@example.com")
        let requests = await api.requests
        XCTAssertEqual(requests, ["GET /v1/servers"])
    }
}
