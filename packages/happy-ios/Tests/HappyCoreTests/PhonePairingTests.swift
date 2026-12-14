import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// Happy Cloud's phone pairing API as its contract (v1) says it answers:
/// every request kept, each answer scripted per action.
private final class PairingAPI: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [HTTPRequest] = []
    private var _answers: [String: [(Int, String)]] = [:]
    var requests: [HTTPRequest] { lock.withLock { _requests } }
    func answer(_ action: String, _ status: Int, _ body: String = "") { lock.withLock { _answers[action, default: []].append((status, body)) } }
    func bodies(_ action: String) -> [[String: String]] {
        requests.filter { $0.url.path.hasSuffix("/" + action) }.compactMap { $0.body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: String] } }
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let action = request.url.lastPathComponent
        let next: (Int, String)? = lock.withLock {
            _requests.append(request)
            guard var queue = _answers[action], !queue.isEmpty else { return nil }
            let first = queue.count > 1 ? queue.removeFirst() : queue[0]
            _answers[action] = queue
            return first
        }
        // -1: the request left and its answer was lost.
        guard let next, next.0 >= 0 else { throw URLError(.networkConnectionLost) }
        return HTTPResponse(status: next.0, body: Data(next.1.utf8))
    }
}

final class PhonePairingTests: XCTestCase {
    private let code = "q2X8yR0pLkV3m9TfWc1nZb7Ha4Ue6sJdGo5iBtNwPxE"
    private var link: PhonePairingLink { PhonePairingLink(PhonePairingLink.prefix + code)! }
    private let api = "https://api.example-cloud.test"

    func testTheSecretsHashIsLowercaseHexSHA256OfItsText() {
        XCTAssertEqual(PhonePairing.hash("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"), "0f007385b6f9d4b7eeb2748605afe1a984a0a3bfa3f014d09e2a784ce9e5cd1a")
    }

    /// Claim with the hash, poll with the secret, until the computer
    /// approves: the token set, bound to the server it names, under the
    /// app's own base. Nothing goes anywhere but the Cloud API.
    func testClaimThenRedeemGivesTheServersOwnGrant() async throws {
        let http = PairingAPI()
        http.answer("claim", 200, #"{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":4102444800000}"#)
        http.answer("redeem", 202, #"{"state":"claimed"}"#)
        http.answer("redeem", 200, #"{"access_token":"jwt","token_type":"Bearer","expires_in":3600,"refresh_token":"new","accountLabel":"Alex","serverId":"416287e3-c53f-4610-8172-861c7bd5f865","serverName":"acme"}"#)
        let pairing = PhonePairing(link, http: http, api: api)
        XCTAssertEqual("\(pairing)", "PhonePairing(redacted)")
        let claim = try await pairing.claim()
        XCTAssertEqual(claim.emoji, ["🐶", "🍕", "🚀", "🌵"], "shown as the server chose them")
        XCTAssertEqual(claim.expiresAt, Date(timeIntervalSince1970: 4_102_444_800))
        let redeemed = try await pairing.waitForApproval(until: claim.expiresAt, interval: .milliseconds(10))
        let server = HappyCloud.server(named: "acme")
        XCTAssertEqual(redeemed.server, server)
        XCTAssertEqual(redeemed.access.token, "jwt")
        XCTAssertEqual(redeemed.grant, OAuthGrant(refreshToken: "new", refreshUrl: HappyCloud.api + "/token", clientId: "happy", resource: server + "/", audience: server + "/"))
        XCTAssertEqual(redeemed.accountLabel, "Alex")

        let claimed = try XCTUnwrap(http.bodies("claim").first)
        XCTAssertEqual(Set(claimed.keys), ["code", "phoneSecretHash"])
        XCTAssertEqual(claimed["code"], code)
        let redeems = http.bodies("redeem")
        XCTAssertEqual(redeems.count, 2)
        let secret = try XCTUnwrap(redeems.first?["phoneSecret"])
        XCTAssertEqual(secret.count, 43)
        XCTAssertEqual(CanonicalBase64URL.decode(secret)?.count, 32)
        XCTAssertEqual(PhonePairing.hash(secret), claimed["phoneSecretHash"], "the secret goes only once the hash is claimed")
        XCTAssertTrue(redeems.allSatisfy { $0["phoneSecret"] == secret && $0["code"] == code })
        for request in http.requests {
            XCTAssertEqual(request.method, "POST")
            XCTAssertEqual(request.url.host, "api.example-cloud.test", "never the link's host or a server")
            XCTAssertNil(request.url.query)
            XCTAssertNil(request.headers["Authorization"])
            XCTAssertEqual(request.headers["Content-Type"], "application/json")
        }
    }

    func testEachFailureIsSaidAsTheContractNamesIt() async throws {
        let cases: [(Int, String, PhonePairing.Failure)] = [
            (410, #"{"code":"expired","error":"x"}"#, .expired),
            (410, #"{"code":"cancelled","error":"x"}"#, .cancelled),
            (404, #"{"code":"not_found","error":"x"}"#, .notFound),
            (403, #"{"code":"forbidden","error":"x"}"#, .forbidden),
            (400, #"{"code":"invalid","error":"x"}"#, .invalid),
        ]
        for (status, body, failure) in cases {
            let http = PairingAPI()
            http.answer("redeem", status, body)
            do {
                _ = try await PhonePairing(link, http: http, api: api).waitForApproval(until: .distantFuture, interval: .milliseconds(1))
                XCTFail("\(status) \(body)")
            } catch let thrown as PhonePairing.Failure {
                XCTAssertEqual(thrown, failure, body)
            }
        }
        let http = PairingAPI()
        http.answer("claim", 409, #"{"code":"conflict","error":"x"}"#)
        do { _ = try await PhonePairing(link, http: http, api: api).claim(); XCTFail() } catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .claimed) }
        // Unreadable emoji are refused rather than shown.
        let short = PairingAPI()
        short.answer("claim", 200, #"{"emoji":["🐶","🍕","🚀"],"expiresAt":4102444800000}"#)
        do { _ = try await PhonePairing(link, http: short, api: api).claim(); XCTFail() } catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .invalid) }
        // A server name that isn't one is never made an address.
        let bad = PairingAPI()
        bad.answer("redeem", 200, #"{"access_token":"jwt","token_type":"Bearer","expires_in":3600,"refresh_token":"new","serverName":"evil.example.com/"}"#)
        do { _ = try await PhonePairing(link, http: bad, api: api).redeem(); XCTFail() } catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .invalid) }
    }

    /// Past its expiry the wait ends, never polling on.
    func testTheWaitEndsWhenTheCodeExpires() async throws {
        let http = PairingAPI()
        http.answer("redeem", 202, #"{"state":"claimed"}"#)
        do {
            _ = try await PhonePairing(link, http: http, api: api).waitForApproval(until: Date().addingTimeInterval(0.2), interval: .milliseconds(20))
            XCTFail()
        } catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .expired) }
    }

    func testCancelSendsTheCodeAndSecretOnce() async {
        let http = PairingAPI()
        http.answer("cancel", 204)
        await PhonePairing(link, http: http, api: api).cancel()
        let bodies = http.bodies("cancel")
        XCTAssertEqual(bodies.count, 1)
        XCTAssertEqual(Set(bodies[0].keys), ["code", "phoneSecret"])
    }

    // MARK: The phone confirms (confirmation: "phone")

    private let claimedForPhone = #"{"emoji":["🦊","🌵","🚲","🍋"],"expiresAt":4102444800000,"confirmation":"phone"}"#
    private let redeemed = #"{"access_token":"jwt","token_type":"Bearer","expires_in":3600,"refresh_token":"new","serverName":"acme"}"#

    /// Opted in, the claim says the phone confirms; They match posts the
    /// code and the same secret to confirm, and only then is it redeemed.
    func testThePhoneConfirmsWithTheSameSecretBeforeRedeeming() async throws {
        let http = PairingAPI()
        http.answer("claim", 200, claimedForPhone)
        http.answer("confirm", 200, #"{"approved":true}"#)
        http.answer("redeem", 200, redeemed)
        let pairing = PhonePairing(link, http: http, api: api)
        let claim = try await pairing.claim()
        XCTAssertEqual(claim.confirmation, .phone)
        XCTAssertEqual(claim.emoji, ["🦊", "🌵", "🚲", "🍋"])
        XCTAssertTrue(http.bodies("confirm").isEmpty, "nothing is confirmed before the person says so")
        try await pairing.confirmRetrying(until: claim.expiresAt, interval: .milliseconds(5))
        _ = try await pairing.waitForApproval(until: claim.expiresAt, interval: .milliseconds(5))
        let confirms = http.bodies("confirm")
        XCTAssertEqual(confirms.count, 1)
        XCTAssertEqual(Set(confirms[0].keys), ["code", "phoneSecret"])
        XCTAssertEqual(confirms[0]["code"], code)
        XCTAssertEqual(PhonePairing.hash(confirms[0]["phoneSecret"] ?? ""), http.bodies("claim").first?["phoneSecretHash"])
        let order = http.requests.map(\.url.lastPathComponent)
        XCTAssertEqual(order, ["claim", "confirm", "redeem"])
    }

    /// No field is an older Happy Desktop's claim: the computer confirms.
    /// Any value this phone doesn't know fails closed.
    func testAMissingConfirmationIsTheComputersAndAnUnknownOneFailsClosed() async throws {
        let legacy = PairingAPI()
        legacy.answer("claim", 200, #"{"emoji":["🦊","🌵","🚲","🍋"],"expiresAt":4102444800000}"#)
        let claim = try await PhonePairing(link, http: legacy, api: api).claim()
        XCTAssertEqual(claim.confirmation, .desktop)
        for value in ["\"desktop\"", "\"both\"", "\"\"", "1", "true"] {
            let http = PairingAPI()
            http.answer("claim", 200, #"{"emoji":["🦊","🌵","🚲","🍋"],"expiresAt":4102444800000,"confirmation":"# + value + "}")
            do { _ = try await PhonePairing(link, http: http, api: api).claim(); XCTFail(value) } catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .invalid, value) }
        }
    }

    /// A claim whose answer was lost is asked again with the same hash and
    /// answers the same; a refusal is not asked again.
    func testALostClaimAnswerIsAskedAgainWithTheSameHash() async throws {
        let http = PairingAPI()
        http.answer("claim", -1)
        http.answer("claim", 503)
        http.answer("claim", 200, claimedForPhone)
        let claim = try await PhonePairing(link, http: http, api: api).claimRetrying(delay: .milliseconds(1))
        XCTAssertEqual(claim.confirmation, .phone)
        let hashes = http.bodies("claim").map { $0["phoneSecretHash"] }
        XCTAssertEqual(hashes.count, 3)
        XCTAssertEqual(Set(hashes).count, 1, "one secret per scan")

        let taken = PairingAPI()
        taken.answer("claim", 409, #"{"code":"claimed"}"#)
        do { _ = try await PhonePairing(link, http: taken, api: api).claimRetrying(delay: .milliseconds(1)); XCTFail() }
        catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .claimed) }
        XCTAssertEqual(taken.requests.count, 1)
    }

    /// A confirm whose answer was lost is sent again; the repeat answers
    /// the same. A cancelled code ends it.
    func testALostConfirmIsSentAgainAndACancelledCodeEndsIt() async throws {
        let http = PairingAPI()
        http.answer("confirm", -1)
        http.answer("confirm", 200, #"{"approved":true}"#)
        let pairing = PhonePairing(link, http: http, api: api)
        try await pairing.confirmRetrying(until: Date().addingTimeInterval(5), interval: .milliseconds(1))
        XCTAssertEqual(http.bodies("confirm").count, 2)
        XCTAssertEqual(Set(http.bodies("confirm").map { $0["phoneSecret"] }).count, 1)

        let cancelled = PairingAPI()
        cancelled.answer("confirm", 410, #"{"code":"cancelled"}"#)
        do { try await PhonePairing(link, http: cancelled, api: api).confirmRetrying(until: Date().addingTimeInterval(5)); XCTFail() }
        catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .cancelled) }
        let refused = PairingAPI()
        refused.answer("confirm", 200, #"{"approved":false}"#)
        do { try await PhonePairing(link, http: refused, api: api).confirm(); XCTFail() }
        catch let thrown as PhonePairing.Failure { XCTAssertEqual(thrown, .invalid) }
    }
}
