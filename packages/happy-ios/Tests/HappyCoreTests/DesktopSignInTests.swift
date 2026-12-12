import Foundation
import HappyWire
import XCTest
@testable import HappyCore

@MainActor
final class DesktopSignInTests: XCTestCase {
    private let http = FakeHTTP()
    private let origin = HappyCloud.server(named: "acme")
    private let preview = "POST /v0/desktop-signin/preview"
    private let approve = "POST /v0/desktop-signin/approve"
    private let id = String(repeating: "A", count: 43)
    private let secret = CanonicalBase64URL.encode(Data(repeating: 255, count: 32))
    private var link: DesktopSignInLink { DesktopSignInLink(DesktopSignInLink.prefix + id + "." + secret)! }
    private let valid = #"{"computerName":"Mac Studio","accountLabel":"Alex","serverName":"acme","serverId":"7c35b18e-6c34-4554-bcc6-51c019407d4a","expiresAt":4102444800000}"#

    private func token(_ server: String) -> String {
        "a." + CanonicalBase64URL.encode(Data(#"{"aud":"\#(server)/"}"#.utf8)) + ".b"
    }

    private func session(_ server: String? = nil, audience: String? = nil, expired: Bool = false, waitlisted: Bool = false,
                         foreign: Bool = false) async throws -> (AgentConnections, String) {
        let server = server ?? origin
        let connections = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil)
        await connections.setForeground(false)
        connections.tokens = OAuthTokenClient(http: http)
        let method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: foreign ? "https://other.example/token" : method.refreshUrl,
                               clientId: method.clientId, resource: method.resource, audience: server + "/")
        let signIn = ServerSignInRecord(method: method, grant: grant, userId: "alex")
        let access = OAuthAccess(token: token(audience ?? server), expiresAt: expired ? .distantPast : .distantFuture)
        let account = try await connections.addServer(AgentOrigin(server), signIn: signIn, access: access, name: "Acme", waitlisted: waitlisted)
        return (connections, account.id)
    }

    func testAuthenticatedPreviewThenApprovalAndRefresh() async throws {
        let (connections, account) = try await session(expired: true)
        http.onRaw("POST /token", #"{"token_type":"Bearer","access_token":"\#(token(origin))","expires_in":3600}"#)
        http.onRaw(preview, valid)
        http.onRaw(approve, #"{"approved":true}"#)
        let result = try await connections.previewDesktopSignIn(link, on: account)
        XCTAssertEqual(result.computerName, "Mac Studio")
        XCTAssertEqual(result.accountLabel, "Alex")
        XCTAssertEqual(result.serverName, "acme")
        XCTAssertEqual(http.requests.map(\.url.absoluteString), [HappyCloud.api + "/token", origin + "/v0/desktop-signin/preview"])
        XCTAssertFalse(String(decoding: try XCTUnwrap(http.requests.first?.body), as: UTF8.self).contains(secret))
        try await connections.approveDesktopSignIn(result)
        XCTAssertEqual(http.requests.count, 3)
        XCTAssertEqual(http.requests.last?.url.absoluteString, origin + "/v0/desktop-signin/approve")
        for request in http.requests.dropFirst() {
            XCTAssertEqual(request.headers["Authorization"], "Bearer " + token(origin))
            XCTAssertEqual(try request.jsonBody([String: String].self), ["requestId": id, "qrSecret": secret])
        }
    }

    func testOnlyAnEligibleTenantBearerCanSendProof() async throws {
        for (connections, account) in [try await session("https://other.example"), try await session(foreign: true),
                                       try await session(waitlisted: true), try await session(audience: "https://other.example")] {
            do { _ = try await connections.previewDesktopSignIn(link, on: account); XCTFail() }
            catch { XCTAssertEqual(error as? DesktopSignIn.Failure, .signInRequired) }
        }
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testRejectsExpiredSpoofedOrRefusedRequests() async throws {
        let (connections, account) = try await session()
        let cases: [(Int, String, DesktopSignIn.Failure)] = [
            (200, valid.replacingOccurrences(of: "4102444800000", with: "1000"), .expired),
            (200, valid.replacingOccurrences(of: "acme", with: "different"), .invalid),
            (200, valid.replacingOccurrences(of: "Mac Studio", with: "Mac\\nAccount: Other"), .invalid),
            (200, "{}", .invalid), (307, valid, .unavailable), (400, "", .invalid), (403, "", .forbidden),
            (404, "", .expired), (429, "", .rateLimited), (503, "", .unavailable)
        ]
        for (status, body, reason) in cases {
            http.onRaw(preview, body, status: status)
            do { _ = try await connections.previewDesktopSignIn(link, on: account); XCTFail() }
            catch { XCTAssertEqual(error as? DesktopSignIn.Failure, reason) }
        }
        XCTAssertEqual(http.requests.count, cases.count)
        XCTAssertTrue(http.requests(approve).isEmpty)
    }

    func testApprovalIsBoundToOriginalSessionAndRequiresPositiveResponse() async throws {
        let (connections, account) = try await session()
        http.onRaw(preview, valid)
        let result = try await connections.previewDesktopSignIn(link, on: account)
        let (other, _) = try await session()
        do { try await other.approveDesktopSignIn(result); XCTFail() }
        catch { XCTAssertEqual(error as? DesktopSignIn.Failure, .signInRequired) }
        XCTAssertTrue(http.requests(approve).isEmpty)
        http.onRaw(approve, #"{"approved":false}"#)
        do { try await connections.approveDesktopSignIn(result); XCTFail() }
        catch { XCTAssertEqual(error as? DesktopSignIn.Failure, .invalid) }
    }
}
