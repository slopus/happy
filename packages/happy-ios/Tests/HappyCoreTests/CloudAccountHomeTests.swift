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
