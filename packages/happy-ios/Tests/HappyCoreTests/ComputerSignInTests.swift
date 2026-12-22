import Foundation
import HappyCrypto
@testable import HappyCore
import HappyWire
import XCTest

/// The relay and the cluster as the contract says they answer: every
/// request kept, each answer scripted per path.
private final class SignInAPI: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [HTTPRequest] = []
    private var _answers: [String: [(Int, String, [String: String])]] = [:]
    var requests: [HTTPRequest] { lock.withLock { _requests } }
    func answer(_ path: String, _ status: Int, _ body: String = "", headers: [String: String] = [:]) {
        lock.withLock { _answers[path, default: []].append((status, body, headers)) }
    }
    func bodies(_ path: String) -> [[String: String]] {
        requests.filter { $0.url.path == path }.compactMap { $0.body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: String] } }
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let next: (Int, String, [String: String])? = lock.withLock {
            _requests.append(request)
            guard var queue = _answers[request.url.path], !queue.isEmpty else { return nil }
            let first = queue.count > 1 ? queue.removeFirst() : queue[0]
            _answers[request.url.path] = queue
            return first
        }
        guard let next else { throw URLError(.notConnectedToInternet) }
        return HTTPResponse(status: next.0, body: Data(next.1.utf8), headers: next.2)
    }
}

/// A computer's request, as Happy Desktop makes it.
struct SignInRequester {
    let keys = try! SigningKeyPair(seed: Data(repeating: 7, count: 32))
    var name = "Alex’s MacBook"
    var platform = "macos"
    var document: Data {
        Data(#"{"v":1,"encryptionKey":"\#(CanonicalBase64URL.encode(Data(repeating: 5, count: 32)))","name":"\#(name)","platform":"\#(platform)","appVersion":"2026.12.4"}"#.utf8)
    }
    var link: SignInRequestLink { SignInRequestLink(SignInRequestLink.prefix + CanonicalBase64URL.encode(keys.publicKey))! }
    var id: String { CanonicalBase64URL.encode(Hashing.sha256(keys.publicKey)) }

    /// The relay's claim answer; each part can be swapped for a forgery.
    func claimed(id: String? = nil, publicKey: Data? = nil, document: Data? = nil, signature: Data? = nil, signedDocument: Data? = nil) -> String {
        let signed = signedDocument ?? document ?? self.document
        let signature = signature ?? (try! keys.sign(Data("happy-sign-in-request:v1\n".utf8) + signed))
        let body: [String: Any] = [
            "id": id ?? self.id, "publicKey": CanonicalBase64URL.encode(publicKey ?? keys.publicKey),
            "document": CanonicalBase64URL.encode(document ?? self.document), "signature": CanonicalBase64URL.encode(signature),
            "expiresAt": 4_102_444_800_000.0,
        ]
        return String(decoding: try! JSONSerialization.data(withJSONObject: body), as: UTF8.self)
    }
}

final class ComputerSignInTests: XCTestCase {
    private let relay = "https://relay.example.test"
    private let api = "https://api.example.test"
    private let requester = SignInRequester()

    private func signIn(_ http: SignInAPI) -> ComputerSignIn {
        var signIn = ComputerSignIn(requester.link, http: http, relay: relay, api: api)
        signIn.pause = { _ in }
        return signIn
    }

    private func bearer(_ tokens: [String], renewed: [String?] = []) -> (ComputerSignIn.Bearer, @Sendable () -> [String]) {
        final class Box: @unchecked Sendable { var renewals: [String] = []; var next: [String?]; init(_ next: [String?]) { self.next = next } }
        let box = Box(renewed)
        let bearer = ComputerSignIn.Bearer(current: { tokens[0] }, renew: { refused in
            box.renewals.append(refused)
            return box.next.isEmpty ? nil : box.next.removeFirst()
        })
        return (bearer, { box.renewals })
    }

    // MARK: The link

    func testTheLinkIsExactlyFortyThreeCanonicalCharactersOfAThirtyTwoByteKey() {
        let key = CanonicalBase64URL.encode(Data(repeating: 9, count: 32))
        let text = SignInRequestLink.prefix + key
        XCTAssertEqual(SignInRequestLink(text)?.publicKey, Data(repeating: 9, count: 32))
        XCTAssertEqual("\(SignInRequestLink(text)!)", "SignInRequestLink(redacted)", "never logged")
        for broken in [text + "=", text + "A", String(text.dropLast()), SignInRequestLink.prefix + String(repeating: "+", count: 43),
                       // Not canonical: the last character carries bits past the 32nd byte.
                       SignInRequestLink.prefix + String(key.dropLast()) + "R",
                       "https://link.happy.page/#1/sign-in?" + key + "&x", "http://link.happy.page/#1/sign-in?" + key,
                       "https://LINK.happy.page/#1/sign-in?" + key, "https://evil.example/#1/sign-in?" + key] {
            XCTAssertNil(SignInRequestLink(broken), broken)
        }
    }

    // MARK: Emoji

    func testTheEmojiTableIsTheContractsSixtyFour() {
        let table = ComputerSignIn.emojiTable
        XCTAssertEqual(table.count, 64)
        XCTAssertEqual(Set(table).count, 64)
        XCTAssertTrue(table.allSatisfy { $0.count == 1 && !$0.unicodeScalars.contains("\u{FE0F}") })
        XCTAssertEqual(table[0], "🐶")
        XCTAssertEqual(table[42].unicodeScalars.map(\.value), [0x2744], "❄ with no variation selector")
        XCTAssertEqual(table[63], "📚")
    }

    /// Vectors computed apart from this code (Python's hashlib over the same bytes).
    func testTheEmojiAreTheDigestsFirstFourBytesModSixtyFour() {
        let document = Data(#"{"v":1,"encryptionKey":"CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk","name":"Alex's MacBook","platform":"macos","appVersion":"2026.12.4"}"#.utf8)
        XCTAssertEqual(ComputerSignIn.emoji(publicKey: Data(repeating: 9, count: 32), document: document), ["⭐", "🐢", "🍿", "🐷"])
        XCTAssertEqual(ComputerSignIn.emoji(publicKey: Data(0..<32), document: document), ["🚀", "🌻", "\u{2744}", "🍕"])
    }

    // MARK: The whole approval

    func testClaimVerifyGrantAndResultSendExactlyTheContractsBodies() async throws {
        let http = SignInAPI()
        http.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
        http.answer("/v1/device-grants", 200, #"{"sealed":"c2VhbGVk","expiresAt":4102444800000}"#)
        http.answer("/v2/auth/sign-in-request/result", 204)
        let signIn = signIn(http)
        XCTAssertEqual("\(signIn)", "ComputerSignIn(redacted)")

        let request = try await signIn.claim()
        XCTAssertEqual("\(request)", "ComputerSignIn.Request(redacted)")
        XCTAssertEqual(request.id, requester.id)
        XCTAssertEqual(request.computer, .init(name: "Alex’s MacBook", platform: .macos, appVersion: "2026.12.4"))
        XCTAssertEqual(request.emoji, ComputerSignIn.emoji(publicKey: requester.keys.publicKey, document: requester.document))
        XCTAssertEqual(request.expiresAt, Date(timeIntervalSince1970: 4_102_444_800))
        let (bearer, _) = bearer(["access"])
        try await signIn.approve(request, bearer: bearer)

        let claim = try XCTUnwrap(http.bodies("/v2/auth/sign-in-request/claim").first)
        XCTAssertEqual(Set(claim.keys), ["publicKey", "claimHash"])
        XCTAssertEqual(claim["publicKey"], CanonicalBase64URL.encode(requester.keys.publicKey))
        let grant = try XCTUnwrap(http.bodies("/v1/device-grants").first)
        XCTAssertEqual(grant, ["requestId": requester.id, "publicKey": CanonicalBase64URL.encode(requester.keys.publicKey),
                               "document": CanonicalBase64URL.encode(requester.document), "signature": try XCTUnwrap(grant["signature"])])
        XCTAssertEqual(CanonicalBase64URL.decode(grant["signature"]!)?.count, 64)
        let result = try XCTUnwrap(http.bodies("/v2/auth/sign-in-request/result").first)
        XCTAssertEqual(Set(result.keys), ["id", "claimSecret", "result"])
        XCTAssertEqual(result["id"], requester.id)
        XCTAssertEqual(result["result"], "c2VhbGVk", "passed on unchanged")
        let secret = try XCTUnwrap(result["claimSecret"])
        XCTAssertEqual(secret.count, 43)
        XCTAssertEqual(CanonicalBase64URL.decode(secret)?.count, 32)
        XCTAssertEqual(PhonePairing.hash(secret), claim["claimHash"], "the secret goes only once its hash is claimed")

        for request in http.requests {
            XCTAssertEqual(request.method, "POST")
            XCTAssertNil(request.url.query)
            XCTAssertEqual(request.headers["Content-Type"], "application/json")
            if request.url.path == "/v1/device-grants" {
                XCTAssertEqual(request.url.host, "api.example.test")
                XCTAssertEqual(request.headers["Authorization"], "Bearer access")
            } else {
                XCTAssertEqual(request.url.host, "relay.example.test", "never the link's host")
                XCTAssertNil(request.headers["Authorization"], "no credential of this phone's goes to the relay")
            }
        }
    }

    func testTheyDontMatchCancelsWithTheIdAndSecret() async throws {
        let http = SignInAPI()
        http.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
        http.answer("/v2/auth/sign-in-request/cancel", 204)
        let signIn = signIn(http)
        let request = try await signIn.claim()
        await signIn.reject(request)
        let cancel = try XCTUnwrap(http.bodies("/v2/auth/sign-in-request/cancel").first)
        XCTAssertEqual(Set(cancel.keys), ["id", "claimSecret"])
        XCTAssertEqual(cancel["id"], requester.id)
        XCTAssertEqual(PhonePairing.hash(cancel["claimSecret"]!), http.bodies("/v2/auth/sign-in-request/claim").first?["claimHash"])
        XCTAssertTrue(http.bodies("/v1/device-grants").isEmpty)
    }

    // MARK: Verification

    func testARequestThatIsntTheScannedKeysIsCancelledAndNeverShown() async throws {
        let other = try SigningKeyPair(seed: Data(repeating: 8, count: 32))
        var windows = requester
        windows.platform = "beos"
        var unnamed = requester
        unnamed.name = ""
        let forgeries: [(String, String)] = [
            ("another key", requester.claimed(publicKey: other.publicKey)),
            ("another id", requester.claimed(id: CanonicalBase64URL.encode(Hashing.sha256(other.publicKey)))),
            ("signed by another key", requester.claimed(signature: try other.sign(Data("happy-sign-in-request:v1\n".utf8) + requester.document))),
            ("another document than signed", requester.claimed(document: Data(#"{"v":1}"#.utf8), signedDocument: requester.document)),
            ("signed without the prefix", requester.claimed(signature: try requester.keys.sign(requester.document))),
            ("v 2", requester.claimed(document: Data(String(decoding: requester.document, as: UTF8.self).replacingOccurrences(of: #""v":1"#, with: #""v":2"#).utf8))),
            ("an unknown platform", windows.claimed()),
            ("no name", unnamed.claimed()),
            ("unreadable", #"{"id":1}"#),
        ]
        for (what, body) in forgeries {
            let http = SignInAPI()
            http.answer("/v2/auth/sign-in-request/claim", 200, body)
            http.answer("/v2/auth/sign-in-request/cancel", 204)
            do {
                _ = try await signIn(http).claim()
                XCTFail(what)
            } catch let failure as ComputerSignIn.Failure {
                XCTAssertEqual(failure, .unverified, what)
            }
            XCTAssertEqual(http.bodies("/v2/auth/sign-in-request/cancel").first?["id"], requester.id, "cancelled by the scanned key's id: \(what)")
        }
    }

    // MARK: Failures

    func testEachRelayRefusalIsSaidAsTheContractNamesIt() async throws {
        let cases: [(Int, String, ComputerSignIn.Failure)] = [
            (409, #"{"code":"conflict","error":"x"}"#, .claimed),
            (410, #"{"code":"expired","error":"x"}"#, .expired),
            (410, #"{"code":"cancelled","error":"x"}"#, .cancelled),
            (404, #"{"code":"not_found","error":"x"}"#, .notFound),
            (400, #"{"code":"invalid","error":"x"}"#, .invalid),
            (429, #"{"code":"rate_limited","error":"x"}"#, .busy),
            (503, #"{"code":"unavailable","error":"x"}"#, .busy),
        ]
        for (status, body, expected) in cases {
            let http = SignInAPI()
            http.answer("/v2/auth/sign-in-request/claim", status, body)
            do { _ = try await signIn(http).claim(); XCTFail(body) } catch let failure as ComputerSignIn.Failure { XCTAssertEqual(failure, expected, body) }
            XCTAssertTrue(http.bodies("/v2/auth/sign-in-request/cancel").isEmpty, "nothing was claimed")
        }
        let offline = SignInAPI()
        do { _ = try await signIn(offline).claim(); XCTFail() } catch let failure as ComputerSignIn.Failure { XCTAssertEqual(failure, .offline) }
    }

    /// Busy is asked again after the time it says, then a growing pause,
    /// and given up after three more tries.
    func testBusyIsAskedAgainAfterRetryAfterThenBackedOff() async throws {
        final class Pauses: @unchecked Sendable { var all: [Duration] = [] }
        let http = SignInAPI()
        http.answer("/v2/auth/sign-in-request/claim", 429, #"{"code":"rate_limited","error":"x"}"#, headers: ["retry-after": "7"])
        http.answer("/v2/auth/sign-in-request/claim", 503, #"{"code":"unavailable","error":"x"}"#)
        http.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
        let pauses = Pauses()
        var signIn = ComputerSignIn(requester.link, http: http, relay: relay, api: api)
        signIn.pause = { pauses.all.append($0) }
        _ = try await signIn.claim()
        XCTAssertEqual(pauses.all, [.seconds(7), .seconds(2)])

        let busy = SignInAPI()
        busy.answer("/v2/auth/sign-in-request/claim", 503, "")
        var gives = ComputerSignIn(requester.link, http: busy, relay: relay, api: api)
        let given = Pauses()
        gives.pause = { given.all.append($0) }
        do { _ = try await gives.claim(); XCTFail() } catch let failure as ComputerSignIn.Failure { XCTAssertEqual(failure, .busy) }
        XCTAssertEqual(given.all, [.seconds(1), .seconds(2), .seconds(4)])
        XCTAssertEqual(busy.requests.count, 4)
    }

    func testA401IsRenewedOnceThenRefused() async throws {
        let http = SignInAPI()
        http.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
        http.answer("/v1/device-grants", 401, #"{"code":"unauthorized","error":"x"}"#)
        http.answer("/v1/device-grants", 200, #"{"sealed":"c2VhbGVk","expiresAt":4102444800000}"#)
        http.answer("/v2/auth/sign-in-request/result", 204)
        let signIn = signIn(http)
        let request = try await signIn.claim()
        let (bearer, renewals) = bearer(["old"], renewed: ["new"])
        try await signIn.approve(request, bearer: bearer)
        XCTAssertEqual(renewals(), ["old"])
        XCTAssertEqual(http.requests.filter { $0.url.path == "/v1/device-grants" }.map { $0.headers["Authorization"] }, ["Bearer old", "Bearer new"])

        let twice = SignInAPI()
        twice.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
        twice.answer("/v1/device-grants", 401, #"{"code":"unauthorized","error":"x"}"#)
        let again = self.signIn(twice)
        let (renewing, renewedTwice) = self.bearer(["old"], renewed: ["new", "newer"])
        do { try await again.approve(try await again.claim(), bearer: renewing); XCTFail() } catch let failure as ComputerSignIn.Failure { XCTAssertEqual(failure, .unauthorized) }
        XCTAssertEqual(renewedTwice(), ["old"], "refreshed once only")
        XCTAssertTrue(twice.bodies("/v2/auth/sign-in-request/result").isEmpty)
    }

    func testEachGrantRefusalIsSaidAsTheContractNamesIt() async throws {
        let cases: [(Int, String, ComputerSignIn.Failure)] = [
            (403, #"{"code":"ineligible","error":"x"}"#, .ineligible),
            (403, #"{"code":"forbidden","error":"x"}"#, .forbidden),
            (400, #"{"code":"invalid","error":"x"}"#, .invalid),
            (400, #"{"code":"invalid","error":"Sign-in request already approved"}"#, .alreadyApproved),
            (429, #"{"code":"rate_limited","error":"x"}"#, .busy),
            (503, #"{"code":"unavailable","error":"x"}"#, .busy),
            (200, #"{"sealed":""}"#, .invalid),
        ]
        for (status, body, expected) in cases {
            let http = SignInAPI()
            http.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
            http.answer("/v1/device-grants", status, body)
            let signIn = signIn(http)
            let (bearer, _) = bearer(["access"])
            do { try await signIn.approve(try await signIn.claim(), bearer: bearer); XCTFail(body) }
            catch let failure as ComputerSignIn.Failure { XCTAssertEqual(failure, expected, body) }
            XCTAssertTrue(http.bodies("/v2/auth/sign-in-request/result").isEmpty, body)
        }
    }

    /// A result whose answer was lost is sent again: the same one is 204 too.
    func testTheResultIsSentAgainAfterNoAnswer() async throws {
        final class Flaky: HTTPTransport, @unchecked Sendable {
            let api: SignInAPI
            var dropped = false
            init(_ api: SignInAPI) { self.api = api }
            func send(_ request: HTTPRequest) async throws -> HTTPResponse {
                if request.url.path.hasSuffix("/result"), !dropped { dropped = true; _ = try? await api.send(request); throw URLError(.networkConnectionLost) }
                return try await api.send(request)
            }
        }
        let http = SignInAPI()
        http.answer("/v2/auth/sign-in-request/claim", 200, requester.claimed())
        http.answer("/v1/device-grants", 200, #"{"sealed":"c2VhbGVk","expiresAt":4102444800000}"#)
        http.answer("/v2/auth/sign-in-request/result", 204)
        var signIn = ComputerSignIn(requester.link, http: Flaky(http), relay: relay, api: api)
        signIn.pause = { _ in }
        let (bearer, _) = bearer(["access"])
        try await signIn.approve(try await signIn.claim(), bearer: bearer)
        let results = http.bodies("/v2/auth/sign-in-request/result")
        XCTAssertEqual(results.count, 2)
        XCTAssertEqual(results[0], results[1])
    }
}
