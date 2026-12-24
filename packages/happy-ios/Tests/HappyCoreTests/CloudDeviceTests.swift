import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class CloudDeviceTests: XCTestCase {
    private func fields(_ header: String?) throws -> [String: String] {
        let value = try XCTUnwrap(header)
        XCTAssertFalse(value.contains("="))
        return try JSONDecoder().decode([String: String].self, from: XCTUnwrap(CanonicalBase64URL.decode(value)))
    }

    func testDeviceMetadataIsBoundedTrimmedAndContainsOnlyPublicFields() throws {
        let tablet = CloudDevice(tablet: true, model: "  iPad13,1  ", osVersion: "  26.1 ", appVersion: " 2026.12.6\n", deviceId: "install-1_2")
        XCTAssertEqual(try fields(tablet.header), ["deviceKind": "tablet", "platform": "ios", "model": "iPad13,1", "osVersion": "26.1",
                                                  "appVersion": "2026.12.6", "deviceId": "install-1_2"])
        for bad in ["", "a@b", "a/b", "a\nb", "café", String(repeating: "a", count: 65)] {
            let device = CloudDevice(tablet: false, model: String(repeating: "a", count: 101), osVersion: "\n", appVersion: String(repeating: "b", count: 41), deviceId: bad)
            XCTAssertEqual(try fields(device.header), ["deviceKind": "phone", "platform": "ios", "model": "iPhone", "osVersion": "unknown", "appVersion": "unknown"])
        }
    }

    func testOnlyClusterTokensAndRedemptionReceiveDeviceMetadata() async throws {
        let http = FakeHTTP()
        let accountToken = jwt("session", aud: HappyCloud.api + "/")
        let serverToken = jwt("team", aud: HappyCloud.server(named: "acme") + "/")
        http.onRaw("POST /v1/session", #"{"access_token":"\#(accountToken)","refresh_token":"a1","expires_in":3600}"#)
        http.onRaw("POST /v1/servers/test/token", #"{"access_token":"\#(serverToken)","refresh_token":"s1","expires_in":3600}"#)
        http.onRaw("POST /token", #"{"access_token":"\#(serverToken)","token_type":"Bearer","refresh_token":"s2"}"#)
        let account = try await CloudAccount.start(identity: "identity", http: http, now: Date.init)
        let (_, grant) = try await account.serverToken(for: .init(id: "test", name: "acme", url: "", role: .member))
        _ = try await OAuthTokenClient(http: http).refresh(grant)
        let link = try XCTUnwrap(PhonePairingLink(PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 1, count: 32))))
        http.onRaw("POST /v1/phone-pairing/redeem", "{}", status: 202)
        _ = try await PhonePairing(link, http: http).redeem()
        XCTAssertEqual(http.requests.count, 4)
        for request in http.requests {
            XCTAssertEqual(try fields(request.headers["Happy-Device"])["platform"], "ios")
            XCTAssertNil(request.headers["Happy-Onboarding"])
        }
        var other = grant
        other.refreshUrl = "https://sso.example.com/token"
        _ = try await OAuthTokenClient(http: http).refresh(other)
        XCTAssertNil(http.requests.last?.headers["Happy-Device"])
        for url in [HappyCloud.accounts + "/token", HappyCloud.api + ".example.org/token", HappyCloud.api + ":8443/token",
                    HappyCloud.api + "/v1/phone-pairing/claim", HappyCloud.api + "/v1/servers", HappyCloud.api + "/revoke"] {
            let request = HTTPRequest(method: "POST", url: try XCTUnwrap(URL(string: url))).cloudCredentials(onboarding: .inference)
            XCTAssertTrue(request.headers.isEmpty, url)
        }
    }

    func testTheGrantCanChangeModesAndKeepsHeadersOffTheRelay() async throws {
        let requester = SignInRequester()
        for intent: ComputerSignIn.Intent? in [.inference, .pair, nil] {
            let http = FakeHTTP()
            let accepted: ComputerSignIn.Intent = intent == .inference ? .pair : .inference
            http.onRaw("POST /v2/auth/sign-in-request/claim", requester.claimed())
            http.on("POST /v1/device-grants") { request in
                if request.headers["Authorization"] == "Bearer old" { return (401, Data()) }
                return (200, Data(#"{"sealed":"c2VhbGVk","onboarding":"\#(accepted.rawValue)"}"#.utf8))
            }
            http.onRaw("POST /v2/auth/sign-in-request/result", "", status: 204)
            let signIn = ComputerSignIn(requester.link, http: http)
            let answer = try await signIn.approve(try await signIn.claim(), bearer: .init(current: { "old" }, renew: { _ in "new" }), onboarding: intent)
            XCTAssertEqual(answer, intent == nil ? nil : accepted)
            XCTAssertEqual(http.requests("POST /v1/device-grants").count, 2)
            for request in http.requests {
                if request.url.path == "/v1/device-grants" {
                    XCTAssertNotNil(request.headers["Happy-Device"])
                    XCTAssertEqual(request.headers["Happy-Onboarding"], intent?.rawValue)
                    XCTAssertEqual(Set(try request.jsonBody([String: String].self).keys), ["requestId", "publicKey", "document", "signature"])
                } else {
                    XCTAssertNil(request.headers["Happy-Device"])
                    XCTAssertNil(request.headers["Happy-Onboarding"])
                }
            }
        }
    }

    func testOnlyDefiniteRelayRefusalCancelsTheExactGrant() async throws {
        let requester = SignInRequester()
        let id = UUID().uuidString.lowercased()
        for lost in [false, true] {
            let server = ProvidersServer()
            let client = AgentClient(transport: server, token: "t")
            await server.answer("POST /v0/onboarding/desktop/cancel", 200, #"{"cancelled":false}"#)
            let http = FakeHTTP()
            http.onRaw("POST /v2/auth/sign-in-request/claim", requester.claimed())
            http.onRaw("POST /v1/device-grants", #"{"sealed":"c2VhbGVk","onboarding":"inference","handoffId":"\#(id)"}"#)
            http.on("POST /v2/auth/sign-in-request/result") { request in
                if lost, http.requests("POST /v2/auth/sign-in-request/result").count == 1 { throw URLError(.networkConnectionLost) }
                return (410, Data())
            }
            var signIn = ComputerSignIn(requester.link, http: http)
            signIn.pause = { _ in }
            do {
                try await signIn.approve(try await signIn.claim(), bearer: .init(current: { "t" }, renew: { _ in nil }), onboarding: .pair) { id in
                    try? await client.cancelDesktopHandoff(id)
                }
                XCTFail("the relay refused the result")
            } catch ComputerSignIn.Failure.expired {}
            let bodies = await server.bodies
            XCTAssertEqual(bodies, lost ? [] : [["handoffId": id]])
            await signIn.cancel()
            XCTAssertTrue(http.requests("POST /v2/auth/sign-in-request/cancel").isEmpty, "never erase a previously submitted result")
        }
    }

    func testTaskCancelledBeforeResultCleansOnlyAnIdentifiedInferenceGrant() async throws {
        let requester = SignInRequester()
        let id = UUID().uuidString
        for (intent, handoff) in [("inference", id), ("inference", "invalid"), ("pair", id)] {
            let http = FakeHTTP(), server = ProvidersServer()
            await server.answer("POST /v0/onboarding/desktop/cancel", 200, #"{"cancelled":true}"#)
            http.onRaw("POST /v2/auth/sign-in-request/claim", requester.claimed())
            http.on("POST /v1/device-grants") { _ in
                withUnsafeCurrentTask { $0?.cancel() }
                return (200, Data(#"{"sealed":"c2VhbGVk","onboarding":"\#(intent)","handoffId":"\#(handoff)"}"#.utf8))
            }
            let approval = ComputerSignIn(requester.link, http: http)
            let request = try await approval.claim()
            let task = Task {
                try await approval.approve(request, bearer: .init(current: { "original" }, renew: { _ in nil }), onboarding: .inference) { id in
                    XCTAssertFalse(Task.isCancelled)
                    try? await AgentClient(transport: server, token: "original").cancelDesktopHandoff(id)
                }
            }
            do { _ = try await task.value; XCTFail("the approval was interrupted") } catch is CancellationError {}
            let bodies = await server.bodies
            XCTAssertEqual(bodies, intent == "inference" && handoff == id ? [["handoffId": id]] : [])
            XCTAssertTrue(http.requests("POST /v2/auth/sign-in-request/result").isEmpty)
        }
    }

    func testSwitchAfterLostResultAckCannotCancelEitherRelayOrHandoff() async throws {
        let requester = SignInRequester(), http = FakeHTTP()
        http.onRaw("POST /v2/auth/sign-in-request/claim", requester.claimed())
        http.onRaw("POST /v1/device-grants", #"{"sealed":"c2VhbGVk","onboarding":"inference","handoffId":"\#(UUID().uuidString)"}"#)
        http.on("POST /v2/auth/sign-in-request/result") { _ in throw URLError(.networkConnectionLost) }
        var approval = ComputerSignIn(requester.link, http: http)
        approval.pause = { _ in }
        let bearer = ComputerSignIn.Bearer(current: { "original" }, renew: { _ in nil }, isCurrent: {
            http.requests("POST /v2/auth/sign-in-request/result").isEmpty
        })
        do {
            try await approval.approve(try await approval.claim(), bearer: bearer, onboarding: .inference) { _ in XCTFail("delivery may have succeeded") }
            XCTFail("switched away before retry")
        } catch ComputerSignIn.Failure.cancelled {}
        await approval.cancel()
        XCTAssertEqual(http.requests("POST /v2/auth/sign-in-request/result").count, 1)
        XCTAssertTrue(http.requests("POST /v2/auth/sign-in-request/cancel").isEmpty)
    }
}
