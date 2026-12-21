import Foundation
import XCTest
import HappyWire
@testable import HappyCore

/// `POST /v1/servers` carries the create's `idempotency_key` on every
/// create: named and onboarding chat.
final class CloudAccountCreateTests: XCTestCase {
    private actor API: HTTPTransport {
        private(set) var bodies: [[String: JSONValue]] = []

        func send(_ request: HTTPRequest) async throws -> HTTPResponse {
            if request.method == "POST", request.url.path == "/v1/servers", let body = request.body,
               case .object(let fields) = try JSONValue.decode(body) {
                bodies.append(fields)
            }
            let body = #"{"server":{"id":"s1","name":"acme","url":"https://acme.example/","role":"owner"}}"#
            return HTTPResponse(status: 201, body: Data(body.utf8))
        }
    }

    func testTheKeyIsAFreshLowercaseUUID() {
        let key = CloudAccount.idempotencyKey()
        XCTAssertEqual(key.count, 36)
        XCTAssertEqual(key, key.lowercased())
        XCTAssertNotNil(UUID(uuidString: key))
        XCTAssertNotEqual(key, CloudAccount.idempotencyKey())
    }

    func testANamedCreateSendsItsKey() async throws {
        let api = API()
        let account = CloudAccount.preview(token: "account", http: api)
        let key = CloudAccount.idempotencyKey()
        let server = try await account.create("acme", idempotencyKey: key)
        XCTAssertEqual(server.id, "s1")
        // A retry of the same create sends the same key.
        _ = try await account.create("acme", idempotencyKey: key)
        let bodies = await api.bodies
        XCTAssertEqual(bodies, Array(repeating: ["name": .string("acme"), "idempotency_key": .string(key)], count: 2))
    }

    func testAnOnboardingChatCreateSendsItsKey() async throws {
        let api = API()
        let key = CloudAccount.idempotencyKey()
        let server = try await CloudAccount.preview(token: "account", http: api).createOnboardingChat(idempotencyKey: key)
        XCTAssertEqual(server.id, "s1")
        let bodies = await api.bodies
        XCTAssertEqual(bodies, [["onboarding_chat": .bool(true), "idempotency_key": .string(key)]])
    }
}
