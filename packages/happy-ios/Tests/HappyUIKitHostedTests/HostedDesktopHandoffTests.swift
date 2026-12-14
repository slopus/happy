#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import XCTest

/// A grant can change modes between reading onboarding and approval. Both
/// transports see the same session, as the cluster and server would.
private actor GrantServer: AgentTransport, HTTPTransport {
    private var state = "none"
    private var required: Bool
    private let accept: ComputerSignIn.Intent
    private(set) var requested: String?
    private(set) var completions = 0
    private var offline = false
    func setOffline(_ offline: Bool) { self.offline = offline }

    init(required: Bool, accept: ComputerSignIn.Intent) {
        self.required = required
        self.accept = accept
    }

    func update(_ state: String, required: Bool) {
        self.state = state
        self.required = required
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        switch path {
        case "/v0/onboarding":
            guard !offline else { throw URLError(.notConnectedToInternet) }
            let done = !required && state != "none"
            let answer = #"""
            {"finished":\#(done),"desktopHandoff":{"state":"\#(state)","required":\#(required)},"gates":[
              {"id":"inference","scope":"member","requirement":"required","status":"\#(required ? "open" : "done")","blocking":\#(required),"canComplete":true,"data":{"connected":["provider"]}}
            ]}
            """#
            return HTTP1Response(status: 200, body: Data(answer.utf8))
        case "/v0/onboarding/complete":
            completions += 1
            state = "complete"
            return HTTP1Response(status: 200, body: Data("{}".utf8))
        default: throw URLError(.badURL)
        }
    }

    func send(_ request: HTTPRequest) throws -> HTTPResponse {
        switch request.url.path {
        case "/v1/device-grants":
            requested = request.headers["Happy-Onboarding"]
            required = accept == .inference
            state = required ? "pending" : "none"
            if required { offline = true } // The first read after the grant may be lost.
            return HTTPResponse(status: 200, body: Data(#"{"sealed":"c2VhbGVk","onboarding":"\#(accept.rawValue)"}"#.utf8))
        case "/v2/auth/sign-in-request/result": return HTTPResponse(status: 204, body: Data())
        default: throw URLError(.badURL)
        }
    }

    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

@MainActor
final class HostedDesktopHandoffTests: XCTestCase {
    private func open(_ server: GrantServer) async throws -> OnboardingDriver {
        let driver = OnboardingDriver(client: AgentClient(transport: server, token: "member"), id: UUID().uuidString, server: HappyCloud.server(named: "acme"))
        driver.send(.opened())
        driver.send(.shown(.home))
        try await driver.read()
        return driver
    }

    private func approve(_ driver: OnboardingDriver, on server: GrantServer) async throws {
        if driver.flow.pinned == "inference" { driver.send(.leave("inference")) }
        XCTAssertEqual(driver.flow.pinned, Onboarding.computerGate)
        let key = CanonicalBase64URL.encode(Data(repeating: 1, count: 32))
        let link = try XCTUnwrap(SignInRequestLink(SignInRequestLink.prefix + key))
        let request = ComputerSignIn.Request(id: "id", publicKey: key, document: "doc", signature: "signature", expiresAt: .distantFuture,
                                             computer: .init(name: "Desktop", platform: .macos, appVersion: "1"), emoji: [])
        try await driver.approve(ComputerSignIn(link, http: server), request: request, bearer: .init(current: { "member" }, renew: { _ in nil }))
        let deadline = ContinuousClock.now + .seconds(2)
        while driver.flow.pinned == Onboarding.computerGate && ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
    }

    func testAcceptedInferenceHoldsUntilDesktopFinishesEvenIfRequestedAsOptional() async throws {
        for required in [true, false] {
            let server = GrantServer(required: required, accept: .inference)
            let phone = try await open(server)
            try await approve(phone, on: server)
            let requested = await server.requested
            XCTAssertEqual(requested, required ? "inference" : "pair")
            XCTAssertEqual(phone.flow.pinned, Onboarding.setupGate)
            await server.setOffline(false)
            await server.update("waiting", required: false)
            try await phone.read()
            XCTAssertEqual(phone.flow.pinned, Onboarding.setupGate)
            phone.stop()
            let restored = try await open(server)
            XCTAssertEqual(restored.flow.pinned, Onboarding.setupGate)
            await server.update("complete", required: false)
            try await restored.read()
            try await restored.read()
            XCTAssertEqual(restored.flow.screen, .away)
            let count = await server.completions
            XCTAssertEqual(count, 0)
        }
    }

    func testAcceptedPairFinishesOnThePhoneEvenIfRequestedAsRequired() async throws {
        for required in [true, false] {
            let server = GrantServer(required: required, accept: .pair)
            let phone = try await open(server)
            try await approve(phone, on: server)
            let requested = await server.requested
            XCTAssertEqual(requested, required ? "inference" : "pair")
            XCTAssertEqual(phone.flow.screen, .away)
            try await phone.read()
            let reopened = try await open(server)
            XCTAssertEqual(reopened.flow.screen, .away)
            let count = await server.completions
            XCTAssertEqual(count, 1)
        }
    }
}
#endif
