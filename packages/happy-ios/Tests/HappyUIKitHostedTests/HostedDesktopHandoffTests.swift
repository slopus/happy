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
    enum Loss { case request, reply, stalled }
    private var loss: Loss?
    private var redeemed = false
    private var refusing = false
    private var binding = String(repeating: "a", count: 43)
    private var changesLogin = false
    private var teammates = false
    func offerTeam() { teammates = true }
    private(set) var attemptedBindings: [String] = []
    func replaceLoginOnWrite() { changesLogin = true }
    private let handoff = UUID().uuidString
    private(set) var cancellations = 0
    private(set) var reads = 0
    func redeem(losing loss: Loss? = nil) { redeemed = true; self.loss = loss }
    func refuseResult() { refusing = true }
    func setOffline(_ offline: Bool) { self.offline = offline }

    init(required: Bool, accept: ComputerSignIn.Intent) {
        self.required = required
        self.accept = accept
    }

    func update(_ state: String, required: Bool) {
        self.state = state
        self.required = required
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if method == "POST", path != "/v0/onboarding/desktop/cancel", let body {
            // Completion also says `chiefIntro: true`, a bool.
            attemptedBindings.append((try JSONSerialization.jsonObject(with: body) as? [String: Any])?["sessionBinding"] as? String ?? "")
            if changesLogin {
                changesLogin = false
                redeemed = false
                binding = String(repeating: "b", count: 43)
                required = true
                teammates = false
                return HTTP1Response(status: 409, body: Data(#"{"code":"onboarding_session_changed"}"#.utf8))
            }
        }
        switch path {
        case "/v0/onboarding":
            reads += 1
            guard !offline else { throw URLError(.notConnectedToInternet) }
            let done = !required && state != "none"
            let team = teammates ? #",{"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}"# : ""
            let answer = #"""
            {"finished":\#(done),"desktopHandoff":{"state":"\#(state)","required":\#(required),"pairRedeemed":\#(redeemed),"sessionBinding":"\#(binding)"},"gates":[
              {"id":"inference","scope":"member","requirement":"required","status":"\#(required ? "open" : "done")","blocking":\#(required),"canComplete":true,"data":{"connected":["provider"]}}\#(team)
            ]}
            """#
            return HTTP1Response(status: 200, body: Data(answer.utf8))
        case "/v0/onboarding/complete":
            completions += 1
            defer { loss = nil }
            if loss == .request { throw URLError(.networkConnectionLost) }
            state = "complete"
            redeemed = false
            if loss == .reply { throw URLError(.networkConnectionLost) }
            if loss == .stalled { try await Task.sleep(for: .seconds(30)) }
            return HTTP1Response(status: 200, body: Data("{}".utf8))
        case "/v0/onboarding/desktop/cancel":
            guard let body, try JSONDecoder().decode([String: String].self, from: body) == ["handoffId": handoff] else { throw URLError(.badServerResponse) }
            cancellations += 1
            state = "none"
            return HTTP1Response(status: 200, body: Data(#"{"cancelled":false}"#.utf8))
        default: throw URLError(.badURL)
        }
    }

    func send(_ request: HTTPRequest) throws -> HTTPResponse {
        switch request.url.path {
        case "/v1/device-grants":
            requested = request.headers["Happy-Onboarding"]
            required = accept == .inference
            state = required ? "pending" : "none"
            if required && !refusing { offline = true } // The first read after the grant may be lost.
            return HTTPResponse(status: 200, body: Data(#"{"sealed":"c2VhbGVk","onboarding":"\#(accept.rawValue)","handoffId":"\#(handoff)"}"#.utf8))
        case "/v2/auth/sign-in-request/result": return HTTPResponse(status: refusing ? 410 : 204, body: Data())
        default: throw URLError(.badURL)
        }
    }

    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

@MainActor
final class HostedDesktopHandoffTests: XCTestCase {
    override func setUp() async throws {
        try await super.setUp()
        // The walk reads this on every refresh. The host has no notification
        // registration, so asking the OS can stall the whole handoff.
        let readPermission = OnboardingDriver.notificationPermission
        OnboardingDriver.notificationPermission = { .denied }
        addTeardownBlock { @MainActor in OnboardingDriver.notificationPermission = readPermission }
    }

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

    func testRestoredRedemptionRetriesOnlyIfCompletionNeverArrived() async throws {
        for loss in [GrantServer.Loss.request, .reply] {
            let server = GrantServer(required: false, accept: .pair)
            await server.redeem(losing: loss)
            let phone = try await open(server)
            let deadline = ContinuousClock.now + .seconds(4)
            while phone.flow.onboarding?.desktopHandoff?.state != .complete && ContinuousClock.now < deadline {
                try await Task.sleep(for: .milliseconds(50))
                try await phone.read()
            }
            XCTAssertEqual(phone.flow.onboarding?.desktopHandoff?.state, .complete)
            XCTAssertEqual(phone.flow.screen, .away)
            for _ in 0..<4 { try await phone.read() }
            let restored = try await open(server)
            XCTAssertEqual(restored.flow.screen, .away)
            let count = await server.completions
            XCTAssertEqual(count, loss == .request ? 2 : 1)
        }
    }

    func testInterruptedOptionalApprovalOnlyResumesAfterRedemption() async throws {
        let server = GrantServer(required: false, accept: .pair)
        let phone = try await open(server)
        XCTAssertEqual(phone.flow.pinned, Onboarding.computerGate)
        let before = await server.completions
        XCTAssertEqual(before, 0)
        await server.redeem()
        try await phone.read()
        for _ in 0..<8 { try await phone.read() }
        XCTAssertEqual(phone.flow.screen, .away)
        let after = await server.completions
        XCTAssertEqual(after, 1)
    }

    func testStalledSubmitHasADeadlineAndRechecksWithoutASecondWrite() async throws {
        let timeout = OnboardingDriver.completionTimeout
        OnboardingDriver.completionTimeout = .milliseconds(100)
        defer { OnboardingDriver.completionTimeout = timeout }
        let server = GrantServer(required: false, accept: .pair)
        let phone = try await open(server)
        await server.redeem(losing: .stalled)
        phone.skipComputer()
        let deadline = ContinuousClock.now + .seconds(2)
        while phone.flow.onboarding?.desktopHandoff?.state != .complete && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(phone.flow.onboarding?.desktopHandoff?.state, .complete)
        XCTAssertEqual(phone.flow.screen, .away)
        let count = await server.completions
        XCTAssertEqual(count, 1)
    }

    func testExplicitRelayRefusalCancelsOnlyTheMatchingHandoffAndRechecks() async throws {
        let server = GrantServer(required: true, accept: .inference)
        await server.refuseResult()
        let phone = try await open(server)
        do { try await approve(phone, on: server); XCTFail("must not report success") }
        catch ComputerSignIn.Failure.expired {}
        let deadline = ContinuousClock.now + .seconds(2)
        while await server.reads < 3 && ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
        let cancellations = await server.cancellations, completions = await server.completions, reads = await server.reads
        XCTAssertEqual(cancellations, 1)
        XCTAssertGreaterThanOrEqual(reads, 3)
        XCTAssertEqual(completions, 0)
        XCTAssertEqual(phone.flow.pinned, Onboarding.computerGate)
    }

    func testSessionConflictRechecksWithoutRetryingTheOldWrite() async throws {
        for skipping in [false, true] {
            let server = GrantServer(required: false, accept: .pair)
            if skipping { await server.offerTeam() }
            let phone = try await open(server)
            await server.replaceLoginOnWrite()
            if skipping {
                let current = try XCTUnwrap(phone.flow.plan?.current)
                XCTAssertEqual(current.id, "teammates")
                do { try await phone.read(skipping: current); XCTFail("old session") }
                catch AgentClientError.status(409, code: "onboarding_session_changed", message: _) {}
            } else {
                phone.skipComputer()
            }
            let deadline = ContinuousClock.now + .seconds(2)
            while phone.flow.pinned != "inference" && ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
            XCTAssertEqual(phone.flow.pinned, "inference")
            XCTAssertTrue(phone.flow.passed.isEmpty)
            try await phone.read()
            let bindings = await server.attemptedBindings
            XCTAssertEqual(bindings, [String(repeating: "a", count: 43)])
            XCTAssertEqual(phone.flow.onboarding?.desktopHandoff?.sessionBinding, String(repeating: "b", count: 43))
        }
    }
}
#endif
