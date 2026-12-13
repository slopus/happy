import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A computer as a pairing finds it: ready, named, and answering
/// `GET /v0/onboarding` with `setup` (nil: no such route, as an older one).
private actor SetupComputer: AgentTransport {
    var setup: String?
    var status = 200
    var down = false
    var revoked = false
    var asked: [String] = []
    init(_ setup: String?) { self.setup = setup }
    func say(_ setup: String?, status: Int = 200) { self.setup = setup; self.status = status }
    func go(down: Bool) { self.down = down }
    func revoke() { revoked = true }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        if down { throw PairingError.unavailable }
        if revoked { return HTTP1Response(status: 401) }
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true,"version":{"protocol":27}}"#.utf8))
        case "/v0/config": return HTTP1Response(status: 200, body: Data(#"{"config":{"node":{"name":"Mac","avatar":null}}}"#.utf8))
        case "/v0/onboarding":
            guard let setup else { return HTTP1Response(status: 404, body: Data(#"{"code":"not_found","error":"Not found."}"#.utf8)) }
            return HTTP1Response(status: status, body: Data(setup.utf8))
        default: throw PairingError.invalidResponse
        }
    }
    func close() {}
    func setupRequests() -> [String] { asked.filter { $0.hasSuffix("/v0/onboarding") } }
}

/// A pairing made a moment ago waits only on its computer's explicit
/// `completed: false`, and never for good.
@MainActor
final class SetupWaitTests: XCTestCase {
    private func value() -> AgentConnectionCredentials {
        AgentConnectionCredentials(address: "tcAddress", port: 24781, deviceID: "device", deviceToken: CanonicalBase64URL.encode(Data(repeating: 7, count: 32)))
    }

    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func answer(_ status: Int, _ body: String) -> SetupWait.Answer { SetupWait.Answer(status: status, body: Data(body.utf8)) }

    func testOnlyAnExplicitFalseSaysSetupIsUnderWay() {
        XCTAssertEqual(answer(200, #"{"completed":false}"#), .incomplete)
        XCTAssertEqual(answer(200, #"{"completed":false,"blocking":["x"],"gates":[]}"#), .incomplete)
        XCTAssertEqual(answer(200, #"{"completed":true}"#), .complete)
        // Nothing to go by: an older computer, or one that says it another way.
        for body in ["{}", #"{"finished":false}"#, #"{"completed":null}"#, #"{"completed":0}"#, #"{"completed":"false"}"#, "[]", "", "not json"] {
            XCTAssertEqual(answer(200, body), .unsaid, body)
        }
        for status in [204, 301, 400, 401, 403, 404, 405, 410] {
            XCTAssertEqual(answer(status, #"{"completed":false}"#), .unsaid, "\(status)")
        }
        for status in [408, 425, 429, 500, 502, 503, 504] {
            XCTAssertEqual(answer(status, #"{"completed":true}"#), .unreachable, "\(status)")
        }
    }

    func testTheMarkMovesOnlyAsTheComputerSays() {
        for wait in [SetupWait.checking, .waiting] {
            XCTAssertEqual(wait.heard(.incomplete), .waiting)
            XCTAssertNil(wait.heard(.complete))
            XCTAssertNil(wait.heard(.unsaid), "an older computer never holds the phone")
            XCTAssertEqual(wait.heard(.unreachable), wait, "no answer changes nothing")
        }
    }

    /// Onboarding's own flow walks the wait: one step the person may leave,
    /// gone when the computer says so, and nothing is ever completed from
    /// the phone.
    func testTheWaitIsOneStepOfOnboardingsFlowThatIsNeverCompletedFromHere() throws {
        XCTAssertNil(Onboarding.setup(.checking), "not said yet: nothing to walk")
        let waiting = try XCTUnwrap(Onboarding.setup(.waiting))
        let over = try XCTUnwrap(Onboarding.setup(nil))
        XCTAssertTrue(over.finished)
        XCTAssertTrue(over.gates.isEmpty)
        let plan = OnboardingPlan(waiting)
        XCTAssertEqual(plan.current?.kind, .setup)
        XCTAssertEqual(plan.stance, .act)
        XCTAssertFalse(plan.blocked, "leaving it opens home; it never leaves the computer")
        XCTAssertNil(plan.previous)
        XCTAssertEqual(plan.sequence, [Onboarding.setupGate])

        // Opened from a restart with the mark kept: covered from the first frame, then the step.
        var flow = OnboardingFlow(onboarding: waiting)
        XCTAssertNil(flow.step(.opened()))
        XCTAssertTrue(flow.covered)
        XCTAssertNil(flow.step(.shown(.home)))
        XCTAssertEqual(flow.screen, .walking)
        XCTAssertEqual(flow.pinned, Onboarding.setupGate)
        // Asked again, still under way: it stays.
        XCTAssertNil(flow.step(.read(waiting)))
        XCTAssertEqual(flow.screen, .walking)
        // The computer says setup is complete: home, by itself.
        XCTAssertNil(flow.step(.read(over)))
        XCTAssertEqual(flow.screen, .away)
        XCTAssertNil(flow.pinned)
        XCTAssertFalse(flow.covered)

        // Open anyway: home, and the computer is not left.
        flow = OnboardingFlow(onboarding: waiting)
        flow.step(.opened()); flow.step(.shown(.home))
        XCTAssertNil(flow.step(.exit))
        XCTAssertEqual(flow.screen, .away)
        XCTAssertFalse(flow.covered)
        // Still under way when asked later in the same session: not shown again.
        XCTAssertNil(flow.step(.read(waiting)))
        XCTAssertEqual(flow.screen, .away)

        // Home was open first (not said in time), then the computer says it is under way.
        flow = OnboardingFlow()
        flow.step(.opened()); flow.step(.shown(.home))
        XCTAssertFalse(flow.covered)
        XCTAssertEqual(flow.screen, .away)
        XCTAssertNil(flow.step(.read(waiting)))
        XCTAssertEqual(flow.screen, .walking)
        // Elsewhere in the app, nothing comes up over it.
        flow = OnboardingFlow()
        flow.step(.opened()); flow.step(.shown(.other))
        XCTAssertNil(flow.step(.read(waiting)))
        XCTAssertEqual(flow.screen, .away)
    }

    func testAFreshPairingOpensOnWhatItsComputerSays() async throws {
        let store = KeychainAgentConnectionCredentialStore(backend: AccountsKeychain())
        for (said, expected) in [(#"{"completed":false}"#, SetupWait.waiting), (#"{"completed":true}"#, nil), (nil, nil), ("{}", nil)] as [(String?, SetupWait?)] {
            let computer = SetupComputer(said)
            let directory = try directory()
            let manager = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in computer })
            await manager.setForeground(false)
            let account = try await manager.add(value(), name: "Mac", awaitsSetup: true)
            XCTAssertEqual(account.setup, expected, said ?? "no route")
            XCTAssertEqual(manager.accounts.first?.setup, expected)
            let asked = await computer.setupRequests()
            XCTAssertEqual(asked, ["GET /v0/onboarding"], "asked once, and nothing is completed from the phone")
            // Kept through a restart.
            let restored = AgentConnections(credentials: store, directory: directory)
            await restored.setForeground(false); try await restored.restore()
            XCTAssertEqual(restored.accounts.first?.setup, expected)
            try await restored.remove(account.id)
        }
    }

    func testAComputerThatDoesNotAnswerInTimeOpensAndIsAskedLater() async throws {
        let computer = SetupComputer(#"{"completed":false}"#)
        await computer.go(down: true)
        let store = KeychainAgentConnectionCredentialStore(backend: AccountsKeychain())
        let directory = try directory()
        let manager = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in computer })
        await manager.setForeground(false)
        let account = try await manager.add(value(), name: "Mac", awaitsSetup: true)
        XCTAssertEqual(account.setup, .checking)
        // Still no answer: as it was.
        XCTAssertEqual(manager.heardSetup(.unreachable, for: account.id), .checking)
        XCTAssertEqual(manager.heardSetup(.incomplete, for: account.id), .waiting)
        XCTAssertEqual(manager.heardSetup(.unreachable, for: account.id), .waiting)
        try await Task.sleep(for: .milliseconds(50))
        var restored = AgentConnections(credentials: store, directory: directory)
        await restored.setForeground(false); try await restored.restore()
        XCTAssertEqual(restored.accounts.first?.setup, .waiting)
        // Complete: cleared for good, and a later "not complete" never holds it again.
        XCTAssertNil(manager.heardSetup(.complete, for: account.id))
        XCTAssertNil(manager.heardSetup(.incomplete, for: account.id))
        XCTAssertNil(manager.accounts.first?.setup)
        try await Task.sleep(for: .milliseconds(50))
        restored = AgentConnections(credentials: store, directory: directory)
        await restored.setForeground(false); try await restored.restore()
        XCTAssertNil(restored.accounts.first?.setup)
    }

    func testOpenAnywayEndsTheWaitForGood() async throws {
        let computer = SetupComputer(#"{"completed":false}"#)
        let store = KeychainAgentConnectionCredentialStore(backend: AccountsKeychain())
        let directory = try directory()
        let manager = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in computer })
        await manager.setForeground(false)
        let account = try await manager.add(value(), name: "Mac", awaitsSetup: true)
        XCTAssertEqual(account.setup, .waiting)
        manager.endSetupWait(account.id)
        XCTAssertNil(manager.accounts.first?.setup)
        XCTAssertNil(manager.heardSetup(.incomplete, for: account.id))
        try await Task.sleep(for: .milliseconds(50))
        let restored = AgentConnections(credentials: store, directory: directory)
        await restored.setForeground(false); try await restored.restore()
        XCTAssertNil(restored.accounts.first?.setup)
    }

    /// A connection that was there before, or added any other way, is
    /// never asked and never waits.
    func testOnlyAFreshPairingIsAskedOrHeld() async throws {
        let computer = SetupComputer(#"{"completed":false}"#)
        let manager = AgentConnections(credentials: KeychainAgentConnectionCredentialStore(backend: AccountsKeychain()), directory: try directory(), makeTransport: { _ in computer })
        await manager.setForeground(false)
        let account = try await manager.add(value(), name: "Mac")
        XCTAssertNil(account.setup)
        let asked = await computer.setupRequests()
        XCTAssertEqual(asked, [])
        XCTAssertNil(manager.heardSetup(.incomplete, for: account.id), "unmarked, it is never held")
        XCTAssertNil(manager.accounts.first?.setup)
        // What an earlier build saved reads as unmarked.
        let old = try JSONDecoder().decode(AgentConnection.self, from: Data(#"{"id":"direct-1","name":"Mac","revoked":false,"status":"paused","addedAt":0}"#.utf8))
        XCTAssertNil(old.setup)
    }

    /// A Happy Cloud server whose sign-in on Happy Desktop was approved
    /// here says it in its onboarding's `finished`; one from before gates
    /// doesn't say. Asking is a GET and nothing else.
    func testAServerSaysItInItsOnboardingAndIsOnlyRead() async throws {
        let open = #"{"finished":false,"completed":true,"blocking":[],"gates":[{"id":"mobileApp","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"registered":false}}]}"#
        let server = SetupComputer(open)
        let client = AgentClient(transport: server, token: "token")
        var said = await client.serverSetup()
        XCTAssertEqual(said.answer, .incomplete, "optional steps still open: unfinished, whatever `completed` says")
        XCTAssertEqual(said.onboarding?.gates.map(\.id), ["mobileApp"], "kept for the phone's own walk")
        XCTAssertEqual(said.body, Data(open.utf8))
        await server.say(#"{"finished":true,"blocking":[],"gates":[]}"#)
        said = await client.serverSetup()
        XCTAssertEqual(said.answer, .complete)
        // Before gates, and anything unreadable: nothing to hold the phone by.
        for body in ["{}", #"{"steps":{"profile":{"done":false}}}"#, "not json"] {
            await server.say(body)
            said = await client.serverSetup()
            XCTAssertEqual(said.answer, .unsaid, body)
        }
        await server.say(nil)
        said = await client.serverSetup()
        XCTAssertEqual(said.answer, .unsaid, "no such route")
        await server.say("{}", status: 503)
        said = await client.serverSetup()
        XCTAssertEqual(said.answer, .unreachable)
        XCTAssertNil(said.onboarding)
        await server.revoke()
        said = await client.serverSetup()
        XCTAssertEqual(said.answer, .unsaid, "signed out, it is not held; its own notice shows")
        await server.go(down: true)
        said = await client.serverSetup()
        XCTAssertEqual(said.answer, .unreachable)
        let asked = await server.asked
        XCTAssertEqual(Set(asked), ["GET /v0/onboarding"])
    }

    /// The first answer wins, and a slow one is never waited for past the limit.
    func testAnAnswerIsNeverWaitedForPastItsLimit() async throws {
        let clock = ContinuousClock()
        var started = clock.now
        let quick = await SetupWait.first(within: .seconds(5), else: "late") { "said" }
        XCTAssertEqual(quick, "said")
        XCTAssertLessThan(clock.now - started, .seconds(1), "no fixed wait: as long as the answer takes")
        started = clock.now
        let slow = await SetupWait.first(within: .milliseconds(100), else: "late") {
            try? await Task.sleep(for: .seconds(5))
            return "said"
        }
        XCTAssertEqual(slow, "late")
        XCTAssertLessThan(clock.now - started, .seconds(2))
    }

    func testTheClientAsksWithAGetAndNothingElse() async throws {
        let computer = SetupComputer(#"{"completed":false}"#)
        let client = AgentClient(transport: computer, token: "token")
        var said = await client.setupAnswer()
        XCTAssertEqual(said, .incomplete)
        await computer.say(#"{"completed":true}"#)
        said = await client.setupAnswer()
        XCTAssertEqual(said, .complete)
        await computer.say(nil)
        said = await client.setupAnswer()
        XCTAssertEqual(said, .unsaid)
        await computer.revoke()
        said = await client.setupAnswer()
        XCTAssertEqual(said, .unsaid, "an unpaired phone is not held; its own notice shows")
        await computer.go(down: true)
        said = await client.setupAnswer()
        XCTAssertEqual(said, .unreachable)
        let asked = await computer.asked
        XCTAssertEqual(Set(asked), ["GET /v0/onboarding"])
    }
}
