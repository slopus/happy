import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class PrismPrefixTests: XCTestCase {
    private let route = "POST /v2/auth/sign-in-request/prism"
    // Independent SHA-256 vector for the domain, one LF and bytes 0…31.
    private let prefix = PrismPrefix("kVg7gfuAWy")!
    private let key = CanonicalBase64URL.encode(Data(0..<32))

    func testOnlyTenBase64URLCharactersAreEligible() {
        for bad in ["", "123456789", "12345678901", "123456789=", "123456789+", "123456789/", "123456789\n", "12345678é"] {
            XCTAssertNil(PrismPrefix(bad))
        }
        XCTAssertNotNil(PrismPrefix("Aa_012345-"))
        XCTAssertEqual("\(prefix)", "PrismPrefix(redacted)")
    }

    func testWakeOnlyPostsABoundedIntegerAndIgnoresTheAnswer() async throws {
        XCTAssertNil(PrismFace(-1))
        XCTAssertNil(PrismFace(524288))
        for number in [0, 524287] {
            let face = try XCTUnwrap(PrismFace(number))
            XCTAssertEqual("\(face)", "PrismFace(redacted)")
            let http = FakeHTTP()
            http.on(route + "/wake", json: ["publicKey": key])
            await face.wake(http: http)
            XCTAssertEqual(http.requests.count, 1)
            let request = try XCTUnwrap(http.requests.first)
            XCTAssertEqual(request.method, "POST")
            XCTAssertEqual(request.url.absoluteString, HappyCloud.accounts + "/v2/auth/sign-in-request/prism/wake")
            XCTAssertTrue(try request.jsonBody([String: Int].self) == ["face": number])
            XCTAssertEqual(request.headers, ["Content-Type": "application/json", "Accept": "application/json", "Cache-Control": "no-store"])
        }
    }

    func testChecksDomainSeparatedPrefixThenHandsOffOnlyTheQRKey() async throws {
        let http = FakeHTTP()
        http.on(route, json: ["publicKey": key])
        let resolved = await prefix.resolve(http: http)
        let link = try XCTUnwrap(resolved)
        XCTAssertEqual(link, SignInRequestLink(SignInRequestLink.prefix + key))
        XCTAssertEqual(ScanRoute.route(.signInRequest(link), intent: .connect, hasAccount: true), .approveSignIn(link))
        XCTAssertEqual(http.requests.count, 1)
        let request = try XCTUnwrap(http.requests.first)
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.url.absoluteString, HappyCloud.accounts + "/v2/auth/sign-in-request/prism")
        XCTAssertEqual(request.headers, ["Content-Type": "application/json", "Accept": "application/json", "Cache-Control": "no-store"])
        XCTAssertTrue(try request.jsonBody([String: String].self) == ["prefix": "kVg7gfuAWy"])
    }

    func testRefusesOtherKeysNoncanonicalKeysAndUnusableAnswers() async throws {
        let http = FakeHTTP()
        for status in [201, 302, 307, 308, 400, 404, 409, 410, 429, 503] {
            http.on(route, json: ["publicKey": key], status: status)
            let result = await prefix.resolve(http: http)
            XCTAssertNil(result)
        }
        for bad in [key + "=", String(key.dropLast()), String(key.dropLast()) + "9", CanonicalBase64URL.encode(Data(repeating: 1, count: 32)),
                    SignInRequestLink.prefix + key] {
            http.on(route, json: ["publicKey": bad])
            let result = await prefix.resolve(http: http)
            XCTAssertNil(result)
        }
        for bad in ["", "{}", "[]", #"{"publicKey":null}"#, #"{"publicKey":"\#(key)","url":"https://example.org"}"#] {
            http.onRaw(route, bad)
            let result = await prefix.resolve(http: http)
            XCTAssertNil(result)
        }
        http.on(route) { _ in throw URLError(.notConnectedToInternet) }
        let offline = await prefix.resolve(http: http)
        XCTAssertNil(offline)
    }

    func testCancelledLookupDiscardsEvenAValidLateAnswer() async {
        let http = FakeHTTP()
        http.on(route, json: ["publicKey": key])
        let held = HeldRouteHTTP(http, route: route, requested: Gate(), release: Gate())
        let lookup = Task { [prefix] in await prefix.resolve(http: held) }
        await held.requested.wait()
        lookup.cancel()
        await held.release.open()
        let result = await lookup.value
        XCTAssertNil(result)
    }
}
