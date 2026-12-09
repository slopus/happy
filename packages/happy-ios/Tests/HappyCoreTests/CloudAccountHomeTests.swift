import Foundation
import XCTest
@testable import HappyCore

/// The accounts API's side of the connect flow's contract
/// (`packages/happy-cloud-flow/README.md`, "Of the server"):
/// `GET /v1/servers` answers the servers, the waitlist setting and the
/// account in one response, and `POST /v1/servers` is safe to repeat.
final class CloudAccountHomeTests: XCTestCase {
    /// The API in a dictionary, each request written down.
    private actor API: HTTPTransport {
        private var answers: [String: (Int, String)] = [:]
        private(set) var requests: [String] = []

        func answer(_ route: String, _ status: Int, _ body: String) { answers[route] = (status, body) }

        func send(_ request: HTTPRequest) async throws -> HTTPResponse {
            let route = "\(request.method) \(request.url.path)"
            requests.append(route)
            let (status, body) = answers[route] ?? (404, "{}")
            return HTTPResponse(status: status, body: Data(body.utf8))
        }
    }

    private static let acme = #"{"id":"s1","name":"acme","url":"https://acme.example/","role":"owner"}"#

    func testTheListCarriesTheWaitlistSettingAndTheAccount() async throws {
        let api = API()
        await api.answer("GET /v1/servers", 200, #"{"servers":[\#(Self.acme)],"server_waitlist":true,"account":{"id":"a1","name":"Alex","email":"alex@example.com"}}"#)
        let home = try await CloudAccount.preview(token: "account", http: api).home()
        XCTAssertEqual(home.servers.map(\.name), ["acme"])
        XCTAssertTrue(home.serverWaitlist)
        XCTAssertEqual(home.account, CloudMe(id: "a1", name: "Alex", email: "alex@example.com"))
        let requests = await api.requests
        XCTAssertEqual(requests, ["GET /v1/servers"], "the flag and the email are the list's own: nothing else is read for them")
    }

    /// An older API says neither: no waitlist, and an email nobody knows.
    func testAMissingSettingIsOffAndAMissingAccountIsUnknown() async throws {
        let api = API()
        await api.answer("GET /v1/servers", 200, #"{"servers":[]}"#)
        var home = try await CloudAccount.preview(token: "account", http: api).home()
        XCTAssertEqual(home, CloudHome(servers: [], serverWaitlist: false, account: nil))

        await api.answer("GET /v1/servers", 200, #"{"servers":[],"server_waitlist":false,"account":{"id":"a1"}}"#)
        home = try await CloudAccount.preview(token: "account", http: api).home()
        XCTAssertFalse(home.serverWaitlist)
        XCTAssertEqual(home.account, CloudMe(id: "a1"))
        XCTAssertNil(home.account?.email)

        // An account it can't read doesn't lose the list.
        await api.answer("GET /v1/servers", 200, #"{"servers":[\#(Self.acme)],"server_waitlist":true,"account":"alex"}"#)
        home = try await CloudAccount.preview(token: "account", http: api).home()
        XCTAssertEqual(home.servers.count, 1)
        XCTAssertTrue(home.serverWaitlist)
        XCTAssertNil(home.account)
    }

    /// A first create is `201`; the same name sent again answers the
    /// server already made, `200`. Both are the server.
    func testCreatingAgainAnswersTheSameServer() async throws {
        let api = API()
        let account = CloudAccount.preview(token: "account", http: api)
        await api.answer("POST /v1/servers", 201, #"{"server":\#(Self.acme)}"#)
        let made = try await account.create("acme")
        await api.answer("POST /v1/servers", 200, #"{"server":\#(Self.acme)}"#)
        let again = try await account.create("acme")
        XCTAssertEqual(made, again)
        XCTAssertEqual(made.id, "s1")
    }

    /// A waitlisted server is kept without asking it anything: its record
    /// from the token alone, the member unknown.
    func testAWaitlistedServerIsKeptWithoutAskingIt() throws {
        let origin = HappyCloud.server(named: "acme")
        func token(_ audience: String) -> String {
            func encode(_ object: [String: Any]) -> String {
                (try! JSONSerialization.data(withJSONObject: object)).base64EncodedString()
                    .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
            }
            return "\(encode(["alg": "none"])).\(encode(["aud": audience, "exp": Date().timeIntervalSince1970 + 3600])).x"
        }
        let api = API()
        let flow = try ServerSignInFlow.cloud(origin, http: api)
        let grant = OAuthGrant(refreshUrl: HappyCloud.api + "/token", clientId: "happy", resource: origin + "/", audience: origin + "/")
        let kept = try flow.keptWaitlisted(access: OAuthAccess(token: token(origin + "/"), expiresAt: nil), grant: grant)
        XCTAssertEqual(kept.origin.value, origin)
        XCTAssertNil(kept.record.userId)
        XCTAssertThrowsError(try flow.keptWaitlisted(access: OAuthAccess(token: token("https://elsewhere.example/"), expiresAt: nil), grant: grant),
                             "a token for another server was kept")
    }
}
